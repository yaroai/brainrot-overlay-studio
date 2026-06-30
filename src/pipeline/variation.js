// Variation engine.
//
// The single most important file in this repo for survival at scale.
// TikTok/IG/YT fingerprint video frames + audio. If 300 accounts post
// perceptually-identical clips you get mass shadowbans on the same day.
//
// Every render pulls a unique "skin" from here so no two outputs collide:
// different background, music, character pairing, caption styling, crop,
// speed, zoom, and a few invisible pixel-level nudges. Seeded by jobId so a
// render is reproducible (re-render the exact same variant if a post fails).

import crypto from "node:crypto";

// --- seeded RNG (mulberry32) so a jobId always yields the same variant ---
function seedFromString(str) {
  const h = crypto.createHash("sha256").update(str).digest();
  return h.readUInt32LE(0);
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pick = (rng, arr) => arr[Math.floor(rng() * arr.length)];
const range = (rng, min, max) => min + rng() * (max - min);
const intRange = (rng, min, max) => Math.floor(range(rng, min, max + 1));

// --- pools. Drop your own assets into /assets and list filenames here. ---
const POOLS = {
  backgrounds: [
    "minecraft-parkour-1.mp4",
    "minecraft-parkour-2.mp4",
    "subway-surfers-1.mp4",
    "gta-ramps-1.mp4",
    "satisfying-soap-1.mp4",
  ],
  music: [
    "phonk-1.mp3",
    "phonk-2.mp3",
    "lofi-trap-1.mp3",
    "none", // some clips post better with raw voice only
  ],
  captionFonts: [
    "TheBoldFont",
    "Montserrat-ExtraBold",
    "Inter-Black",
    "Anton",
  ],
  captionColors: ["#FFFFFF", "#FFF200", "#39FF14", "#00E5FF"],
  captionPositions: ["center", "lower-third", "upper-third"],
  // Character art pairs. Mix licensed-lookalikes with ORIGINAL chars so a
  // copyright wave can't nuke the whole farm at once. role keys map to the
  // two speakers in a script.
  characterPairs: [
    { a: "peter.png", b: "stewie.png", tag: "fg" },
    { a: "rick.png", b: "morty.png", tag: "rm" },
    { a: "hoodie-guy.png", b: "suit-guy.png", tag: "original" },
    { a: "gigachad.png", b: "wojak.png", tag: "original" },
  ],
};

// Exposed so the render CLI can measure each background's real duration.
export const BACKGROUND_POOL = POOLS.backgrounds;

// How long a rendered clip can run, in seconds. The background start offset is
// scattered across the whole source file MINUS this, so a clip never runs off
// the end of the footage. Generous (covers our longest scripts).
const MAX_CLIP_SEC = 45;

export function buildVariation(jobId, overrides = {}) {
  const rng = mulberry32(seedFromString(jobId));

  // Only pick a background that actually exists on disk. The render CLI probes
  // every pool file and passes durations for the ones it found; its keys are
  // our "available" set. (Standalone — no durations — falls back to the full
  // pool so the CLI/tests still produce a complete skin before assets land.)
  const available =
    overrides.backgroundDurations && Object.keys(overrides.backgroundDurations).length
      ? POOLS.backgrounds.filter((b) => b in overrides.backgroundDurations)
      : POOLS.backgrounds;
  const background = pick(rng, available.length ? available : POOLS.backgrounds);

  // Scatter the background start across the ENTIRE source file. The render CLI
  // measures each background's real duration and passes it in via
  // overrides.backgroundDurations[filename]. Without it (e.g. variation tested
  // standalone before assets exist) we fall back to a small safe window.
  const bgDuration =
    overrides.backgroundDurations && overrides.backgroundDurations[background];
  const maxOffset =
    bgDuration && bgDuration > MAX_CLIP_SEC + 1 ? bgDuration - MAX_CLIP_SEC : 20;

  const v = {
    seed: jobId,
    background,
    music: pick(rng, POOLS.music),
    musicGain: +range(rng, 0.08, 0.18).toFixed(3), // keep voice on top

    caption: {
      font: pick(rng, POOLS.captionFonts),
      color: pick(rng, POOLS.captionColors),
      position: pick(rng, POOLS.captionPositions),
      // small style jitter so caption layout never byte-matches
      fontSize: intRange(rng, 78, 96),
      strokeWidth: intRange(rng, 8, 14),
      uppercase: rng() > 0.4,
    },

    characters: pick(rng, POOLS.characterPairs),

    // playback / framing jitter — perceptually invisible, kills dup-hashing
    speed: +range(rng, 0.97, 1.03).toFixed(3),
    zoom: +range(rng, 1.0, 1.06).toFixed(3),
    cropShiftX: intRange(rng, -12, 12), // px pan on the background
    backgroundStartOffsetSec: +range(rng, 0, maxOffset).toFixed(2), // random point across the whole file

    // invisible pixel nudge: 1px border tint + tiny brightness shift.
    // breaks naive perceptual hashes without a human noticing.
    pixelNudge: {
      brightness: +range(rng, 0.97, 1.03).toFixed(3),
      hueShiftDeg: intRange(rng, -4, 4),
      borderTint: `rgba(${intRange(rng, 0, 255)},${intRange(rng, 0, 255)},${intRange(rng, 0, 255)},0.02)`,
    },

    // metadata variance for upload (strip + re-tag so EXIF/atoms differ)
    upload: {
      // pick a posting-time bucket; the scheduler resolves this to a real time
      timeBucket: pick(rng, ["morning", "midday", "evening", "latenight"]),
    },
  };

  // backgroundDurations is an input hint, not part of the rendered skin — drop it.
  const { backgroundDurations, ...cleanOverrides } = overrides;
  return { ...v, ...cleanOverrides, caption: { ...v.caption, ...(cleanOverrides.caption || {}) } };
}

// Quick CLI: node src/pipeline/variation.js <jobId>
if (process.argv[1] && process.argv[1].endsWith("variation.js")) {
  const id = process.argv[2] || "demo-job-001";
  console.log(JSON.stringify(buildVariation(id), null, 2));
}
