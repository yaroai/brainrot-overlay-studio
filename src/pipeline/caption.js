// Caption timing.
//
// Takes the final mixed voice track and produces word-level timestamps that
// the Remotion <Captions> component renders as karaoke (one word pops at a
// time, the brainrot standard).
//
// Two backends:
//   1. whisper.cpp / faster-whisper if installed (best timing, free, local)
//   2. a fallback "estimator" that spreads words evenly across the known
//      audio duration so the pipeline still runs end-to-end with no Whisper.
//
// Output: assets/cache/<jobId>.words.json -> [{ text, start, end }]

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import path from "node:path";

const execFileAsync = promisify(execFile);

// crude wav duration read (PCM 16-bit). Good enough for the fallback timer.
async function wavDurationSec(wavPath) {
  const buf = await fs.readFile(wavPath);
  const byteRate = buf.readUInt32LE(28); // bytes/sec from fmt chunk
  const dataIdx = buf.indexOf(Buffer.from("data"));
  const dataSize = buf.readUInt32LE(dataIdx + 4);
  return dataSize / byteRate;
}

async function hasWhisper() {
  for (const bin of ["whisper-cli", "whisper", "main"]) {
    try {
      await execFileAsync(bin, ["--help"]);
      return bin;
    } catch {}
  }
  return null;
}

// Real path: ask whisper.cpp for word timestamps (JSON output).
async function whisperWords(bin, wavPath) {
  // whisper.cpp: -oj writes <input>.json ; -ml 1 forces per-word segments
  const out = wavPath.replace(/\.wav$/, "");
  await execFileAsync(bin, [
    "-m", process.env.WHISPER_MODEL || "models/ggml-base.en.bin",
    "-f", wavPath,
    "-oj",
    "-ml", "1",
    "-of", out,
  ]);
  const json = JSON.parse(await fs.readFile(`${out}.json`, "utf8"));
  const words = [];
  for (const seg of json.transcription || []) {
    words.push({
      text: seg.text.trim(),
      start: seg.offsets.from / 1000,
      end: seg.offsets.to / 1000,
    });
  }
  return words.filter((w) => w.text.length);
}

// Fallback: evenly distribute the script's words across the audio length,
// weighted by word length so long words get more screen time.
async function estimateWords(scriptText, wavPath) {
  const dur = await wavDurationSec(wavPath);
  const tokens = scriptText
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
  const weights = tokens.map((t) => Math.max(2, t.length));
  const total = weights.reduce((a, b) => a + b, 0);
  let t = 0;
  return tokens.map((tok, i) => {
    const slice = (weights[i] / total) * dur;
    const w = { text: tok, start: +t.toFixed(3), end: +(t + slice).toFixed(3) };
    t += slice;
    return w;
  });
}

export async function generateCaptions({ jobId, wavPath, scriptText, cacheDir }) {
  await fs.mkdir(cacheDir, { recursive: true });
  const outPath = path.join(cacheDir, `${jobId}.words.json`);

  let words;
  const bin = await hasWhisper();
  if (bin) {
    try {
      words = await whisperWords(bin, wavPath);
    } catch (e) {
      console.warn(`[caption] whisper failed (${e.message}); using estimator`);
    }
  }
  if (!words || !words.length) {
    words = await estimateWords(scriptText, wavPath);
  }

  await fs.writeFile(outPath, JSON.stringify(words, null, 2));
  return { outPath, words, backend: bin && words ? "whisper" : "estimator" };
}

if (process.argv[1] && process.argv[1].endsWith("caption.js")) {
  const [, , jobId, wavPath, scriptText] = process.argv;
  generateCaptions({
    jobId: jobId || "demo",
    wavPath,
    scriptText: scriptText || "test caption line one two three",
    cacheDir: "assets/cache",
  }).then((r) => console.log(`[caption] ${r.backend} -> ${r.outPath} (${r.words.length} words)`));
}
