// Single-video render: script JSON -> voice -> captions -> mp4.
//
//   node src/cli/render.js path/to/job.json
//
// A job.json looks like:
// {
//   "jobId": "acct042-vid001",
//   "lines": [
//     { "speaker": "a", "text": "Peter how are you up 20 grand?" },
//     { "speaker": "b", "text": "I let OpenSwarm run the whole thing." }
//   ]
// }
//
// The variation skin is derived from jobId, so the same job always renders
// the same variant (re-render on failure = byte-identical recovery).

import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildVariation, BACKGROUND_POOL } from "../pipeline/variation.js";
import { synthVoice } from "../pipeline/voice.js";
import { processVoice, DEFAULT_FX } from "../pipeline/audioFx.js";
import { generateCaptions } from "../pipeline/caption.js";
import { getBackgroundDurationSec } from "../pipeline/videoDuration.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "../..");
const CACHE = path.join(ROOT, "assets", "cache");
const OUT = path.join(ROOT, "out");

async function fileExists(p) {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

// Global voice FX (speed + silence trimming) from config/render.json, memoized.
// A job can override per-render via its own `fx` field.
let _fxDefaults;
async function loadFxDefaults() {
  if (_fxDefaults) return _fxDefaults;
  try {
    const cfg = JSON.parse(await fs.readFile(path.join(ROOT, "config", "render.json"), "utf8"));
    _fxDefaults = { ...DEFAULT_FX, ...(cfg.fx || {}) };
  } catch {
    _fxDefaults = DEFAULT_FX; // config missing -> built-in defaults
  }
  return _fxDefaults;
}

async function loadVoiceMap(characterPair) {
  // config/voices.json maps character art -> ElevenLabs voice id.
  let map = {};
  try {
    map = JSON.parse(await fs.readFile(path.join(ROOT, "config", "voices.json"), "utf8"));
  } catch {
    console.warn("[render] config/voices.json missing; voices will be placeholders");
  }
  return {
    a: map[characterPair.a] || null,
    b: map[characterPair.b] || null,
  };
}

// Measure every background's real length once so the start offset can scatter
// across the whole file. Cached on disk, so a 300-job batch probes each file once.
function measureBackgrounds() {
  const durations = {};
  for (const file of BACKGROUND_POOL) {
    const secs = getBackgroundDurationSec(path.join(ROOT, "assets", file), CACHE);
    if (secs != null) durations[file] = secs;
  }
  return durations;
}

export async function renderJob(job, backgroundDurations) {
  const { jobId, lines } = job;
  const durations = backgroundDurations || measureBackgrounds();
  const variation = buildVariation(jobId, {
    ...(job.overrides || {}),
    backgroundDurations: { ...durations, ...(job.overrides?.backgroundDurations || {}) },
  });
  console.log(`[render] ${jobId} :: bg=${variation.background}@${variation.backgroundStartOffsetSec}s chars=${variation.characters.tag} font=${variation.caption.font}`);

  // 1. voice
  const voiceMap = await loadVoiceMap(variation.characters);
  const seed = Array.from(jobId).reduce((a, c) => a + c.charCodeAt(0), 0);
  const { wavPath, placeholder } = await synthVoice({ jobId, lines, voiceMap, cacheDir: CACHE, seed });

  // 1b. voice FX: cut dead air + speed up. Done BEFORE captions so word timings,
  //     duration, and speaker switching all derive from the final audio. The
  //     configured speed is nudged by this render's per-seed speed jitter so 300
  //     clips don't all share an identical 1.2x tempo fingerprint.
  const fx = { ...(await loadFxDefaults()), ...(job.fx || {}) };
  if (fx.speed && fx.speed !== 1) fx.speed = +(fx.speed * variation.speed).toFixed(4);
  await processVoice({ wavPath, fx, placeholder });

  // 2. captions
  const scriptText = lines.map((l) => l.text).join(" ");
  const { outPath: wordsPath, words, backend } = await generateCaptions({ jobId, wavPath, scriptText, cacheDir: CACHE });
  console.log(`[render] captions via ${backend}: ${words.length} words`);

  // 3. duration from voice length (last word end + 0.6s tail)
  const lastEnd = words.length ? words[words.length - 1].end : 30;
  const durationInFrames = Math.ceil((lastEnd + 0.6) * 30);

  // 3b. The background start offset was scattered assuming a short clip. For a
  //     long script the clip can outrun the footage from that offset, freezing
  //     on the last frame. Pull the offset back so offset+clip fits the source.
  const clipSec = durationInFrames / 30;
  const bgDuration = durations[variation.background];
  if (bgDuration && variation.backgroundStartOffsetSec + clipSec > bgDuration) {
    const safe = Math.max(0, +(bgDuration - clipSec - 1).toFixed(2));
    if (safe !== variation.backgroundStartOffsetSec) {
      console.warn(`[render] clip ${clipSec.toFixed(1)}s would overrun bg @${variation.backgroundStartOffsetSec}s; offset -> ${safe}s`);
      variation.backgroundStartOffsetSec = safe;
    }
  }

  // 4. assemble props for Remotion. Copy voice into assets so staticFile sees it.
  const relVoice = path.relative(path.join(ROOT, "assets"), wavPath).replace(/\\/g, "/");
  // Only reference a music track if it actually exists on disk — otherwise the
  // browser-side <Audio> 404s during render. assets/music/ is empty by default.
  let musicSrc = null;
  if (variation.music !== "none") {
    const musicFile = path.join(ROOT, "assets", "music", variation.music);
    if (await fileExists(musicFile)) musicSrc = `assets/music/${variation.music}`;
    else console.warn(`[render] music "${variation.music}" not found on disk; rendering without music`);
  }
  const props = {
    words,
    lines,
    variation,
    voiceSrc: `assets/${relVoice}`,
    musicSrc,
  };

  await fs.mkdir(OUT, { recursive: true });
  const propsPath = path.join(CACHE, `${jobId}.props.json`);
  await fs.writeFile(propsPath, JSON.stringify(props, null, 2));

  // 5. render with Remotion programmatically (lazy import so the rest of the
  //    pipeline runs even before deps are installed).
  let bundle, renderMedia, selectComposition;
  try {
    ({ bundle } = await import("@remotion/bundler"));
    ({ renderMedia, selectComposition } = await import("@remotion/renderer"));
  } catch (e) {
    console.error("\n[render] Remotion not installed yet. Run `npm install` first.");
    console.error(`[render] Props written to ${propsPath} — voice + captions are ready.`);
    return { jobId, propsPath, rendered: false, placeholder };
  }

  // publicDir = project root so staticFile("assets/...") resolves to our real
  // assets/ folder (Remotion defaults to a ./public dir we don't use).
  const serveUrl = await bundle({
    entryPoint: path.join(ROOT, "src/remotion/index.js"),
    publicDir: ROOT,
  });
  const comp = await selectComposition({ serveUrl, id: "Brainrot", inputProps: props });
  const outFile = path.join(OUT, `${jobId}.mp4`);
  await renderMedia({
    // NOTE: Remotion 4.0.0 silently drops `inputProps` in the Node render APIs —
    // the component renders with the Composition's defaultProps instead (proven:
    // a #FF0000 inputProp rendered as the #00FF00 default). That made voiceSrc
    // fall back to null, so no <Audio> mounted and the mux was silent. Baking the
    // real props onto `composition.props` is what actually reaches the component.
    composition: { ...comp, durationInFrames, props },
    serveUrl,
    codec: "h264",
    outputLocation: outFile,
    inputProps: props,
    enforceAudioTrack: true,
  });

  console.log(`[render] DONE -> ${outFile}`);
  return { jobId, outFile, rendered: true, placeholder };
}

if (process.argv[1] && process.argv[1].endsWith("render.js")) {
  const jobPath = process.argv[2];
  if (!jobPath) {
    console.error("usage: node src/cli/render.js <job.json>");
    process.exit(1);
  }
  const job = JSON.parse(await fs.readFile(jobPath, "utf8"));
  await renderJob(job);
}
