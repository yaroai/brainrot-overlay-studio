// Voice post-processing: cut dead air, then speed the track up — applied to the
// synthesized voice WAV *before* captions are timed, so word timings, video
// duration, and speaker switching all derive from the final audio and stay in
// perfect sync (no video re-encode, no timing math downstream).
//
//   raw voice WAV ──▶ trim silences (pure Node) ──▶ atempo speed (ffmpeg) ──▶ WAV
//
// Silence trimming is done in Node on the raw s16le PCM because the bundled
// ffmpeg is stripped of the `silenceremove` filter. Speed uses ffmpeg `atempo`,
// which preserves pitch (a naive resample would chipmunk the voice).

import fs from "node:fs/promises";
import path from "node:path";
import { runFFmpeg, ffmpegAvailable } from "./ffmpeg.js";

export const DEFAULT_FX = {
  speed: 1.2,
  silence: {
    enabled: true,
    thresholdDb: -35, // frames quieter than this count as silence
    minSilenceSec: 0.22, // only gaps longer than this get collapsed
    keepSec: 0.07, // ...and they're collapsed down to this much (a breath)
    frameMs: 20, // analysis window
  },
};

// --- minimal WAV (PCM s16le) read/write -------------------------------------

function readWav(buf) {
  if (buf.toString("ascii", 0, 4) !== "RIFF" || buf.toString("ascii", 8, 12) !== "WAVE") {
    throw new Error("not a RIFF/WAVE file");
  }
  let o = 12;
  let sampleRate = 24000;
  let channels = 1;
  while (o + 8 <= buf.length) {
    const id = buf.toString("ascii", o, o + 4);
    const size = buf.readUInt32LE(o + 4);
    if (id === "fmt ") {
      channels = buf.readUInt16LE(o + 10);
      sampleRate = buf.readUInt32LE(o + 12);
    } else if (id === "data") {
      return { sampleRate, channels, pcm: buf.subarray(o + 8, o + 8 + size) };
    }
    o += 8 + size + (size & 1);
  }
  throw new Error("no data chunk");
}

function writeWav(pcm, sampleRate, channels = 1) {
  const header = Buffer.alloc(44);
  const byteRate = sampleRate * channels * 2;
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(channels * 2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

// --- pure-Node silence removal ----------------------------------------------

// Collapse every silent gap longer than minSilenceSec down to keepSec. Operates
// on interleaved s16le; silence is judged on the loudest channel in each frame.
function trimSilence(pcm, sampleRate, channels, cfg) {
  const samples = new Int16Array(pcm.buffer, pcm.byteOffset, pcm.length >> 1);
  const frame = Math.max(1, Math.round((sampleRate * cfg.frameMs) / 1000)) * channels;
  const threshold = 32768 * Math.pow(10, cfg.thresholdDb / 20);
  const minSilent = Math.round((cfg.minSilenceSec * 1000) / cfg.frameMs); // in frames
  const keepFrames = Math.max(1, Math.round((cfg.keepSec * 1000) / cfg.frameMs));

  // 1) classify each frame as silent/voiced by peak amplitude
  const nFrames = Math.ceil(samples.length / frame);
  const silent = new Uint8Array(nFrames);
  for (let f = 0; f < nFrames; f++) {
    let peak = 0;
    const start = f * frame;
    const end = Math.min(start + frame, samples.length);
    for (let i = start; i < end; i++) {
      const a = Math.abs(samples[i]);
      if (a > peak) peak = a;
    }
    silent[f] = peak < threshold ? 1 : 0;
  }

  // 2) walk runs; copy voiced runs whole, collapse long silent runs to keepFrames
  const keepRanges = []; // [startFrame, endFrame) to keep
  let f = 0;
  while (f < nFrames) {
    const s = silent[f];
    let g = f;
    while (g < nFrames && silent[g] === s) g++;
    if (s === 0 || g - f <= minSilent) {
      keepRanges.push([f, g]); // voiced, or a short pause we leave alone
    } else {
      keepRanges.push([f, f + keepFrames]); // long gap -> keep a breath
    }
    f = g;
  }

  // 3) splice the kept sample ranges back together
  const parts = [];
  for (const [a, b] of keepRanges) {
    const start = a * frame;
    const end = Math.min(b * frame, samples.length);
    if (end > start) parts.push(pcm.subarray(start * 2, end * 2));
  }
  return Buffer.concat(parts);
}

// atempo only accepts 0.5–2.0 per stage; chain stages for anything outside that.
function atempoChain(speed) {
  const stages = [];
  let r = speed;
  while (r > 2.0) {
    stages.push(2.0);
    r /= 2.0;
  }
  while (r < 0.5) {
    stages.push(0.5);
    r /= 0.5;
  }
  stages.push(r);
  return stages.map((s) => `atempo=${s.toFixed(6)}`).join(",");
}

// Process the voice WAV in place. Safe to call unconditionally — it no-ops (and
// says so) when there's nothing to do or the track is a silent placeholder.
export async function processVoice({ wavPath, fx, placeholder }) {
  const cfg = { ...DEFAULT_FX, ...fx, silence: { ...DEFAULT_FX.silence, ...(fx?.silence || {}) } };
  const speed = cfg.speed || 1;
  const doSilence = cfg.silence.enabled;

  if (placeholder) {
    console.log("[fx] silent placeholder voice; skipping silence/speed");
    return { wavPath, applied: false };
  }
  if (!doSilence && speed === 1) {
    return { wavPath, applied: false };
  }

  const { sampleRate, channels, pcm } = readWav(await fs.readFile(wavPath));
  const origSec = pcm.length / (sampleRate * channels * 2);

  // 1) silence trim (pure Node)
  let trimmed = pcm;
  if (doSilence) {
    const cut = trimSilence(pcm, sampleRate, channels, cfg.silence);
    const cutSec = cut.length / (sampleRate * channels * 2);
    // guard against an over-aggressive cut nuking the whole track
    if (cutSec >= Math.min(0.4, origSec * 0.4)) {
      trimmed = cut;
      console.log(`[fx] silence: ${origSec.toFixed(2)}s -> ${cutSec.toFixed(2)}s`);
    } else {
      console.warn(`[fx] silence trim looked too aggressive (${cutSec.toFixed(2)}s); keeping original`);
    }
  }

  // 2) speed via ffmpeg atempo (pitch-preserving)
  if (speed !== 1 && ffmpegAvailable()) {
    const tmpIn = wavPath.replace(/\.wav$/, ".fxin.wav");
    await fs.writeFile(tmpIn, writeWav(trimmed, sampleRate, channels));
    try {
      await runFFmpeg(["-y", "-i", tmpIn, "-af", atempoChain(speed), "-c:a", "pcm_s16le", wavPath]);
      const after = readWav(await fs.readFile(wavPath));
      console.log(`[fx] speed ${speed}x -> ${(after.pcm.length / (after.sampleRate * after.channels * 2)).toFixed(2)}s`);
    } finally {
      await fs.rm(tmpIn, { force: true });
    }
  } else {
    if (speed !== 1) console.warn("[fx] ffmpeg unavailable; skipping speed change");
    await fs.writeFile(wavPath, writeWav(trimmed, sampleRate, channels));
  }

  return { wavPath, applied: true };
}
