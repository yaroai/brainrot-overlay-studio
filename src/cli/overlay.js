// Add timed image overlays to a finished video (CLI).
//
//   node src/cli/overlay.js out/acct003-2026-06-26-01.mp4
//
// Pulls timing from the matching assets/cache/<name>.props.json the render
// pipeline wrote (words[] + lines[]). For arbitrary videos (e.g. MemeNome) use
// the web UI (npm run ui) which also accepts an SRT. The overlay engine itself
// lives in ../pipeline/overlayCompose.js and is shared with the server.
//
// To hand-tune which image each line gets, edit the assets/cache/<name>.overlays.json
// the tool writes on its first run, then re-run.

import fs from "node:fs/promises";
import fssync from "node:fs";
import path from "node:path";
import { composeOverlays, pickQuery, ROOT } from "../pipeline/overlayCompose.js";

const CACHE = path.join(ROOT, "assets", "cache");

// Map each dialogue line to its [start,end] window by consuming words in order.
function lineWindows(lines, words) {
  const out = [];
  let idx = 0;
  for (const line of lines) {
    const n = line.text.trim() ? line.text.trim().split(/\s+/).length : 0;
    const slice = words.slice(idx, idx + n);
    idx += n;
    out.push(slice.length ? { start: slice[0].start, end: slice[slice.length - 1].end } : null);
  }
  return out;
}

async function main() {
  const videoArg = process.argv[2];
  if (!videoArg) {
    console.error("usage: node src/cli/overlay.js <video.mp4>");
    process.exit(1);
  }
  const video = path.isAbsolute(videoArg) ? videoArg : path.join(ROOT, videoArg);
  const base = path.basename(video, path.extname(video));
  const propsPath = path.join(CACHE, `${base}.props.json`);
  if (!fssync.existsSync(propsPath)) {
    console.error(`[overlay] no timings at ${propsPath}. For non-pipeline videos use the web UI (npm run ui).`);
    process.exit(1);
  }

  const { lines, words } = JSON.parse(await fs.readFile(propsPath, "utf8"));
  const windows = lineWindows(lines, words);

  // queries: auto-picked, overridable via <base>.overlays.json
  const overridePath = path.join(CACHE, `${base}.overlays.json`);
  let overrides = {};
  if (fssync.existsSync(overridePath)) {
    overrides = JSON.parse(await fs.readFile(overridePath, "utf8"));
    console.log(`[overlay] using query overrides from ${path.basename(overridePath)}`);
  } else {
    const seed = {};
    lines.forEach((l, i) => (seed[i] = pickQuery(l.text) || ""));
    await fs.writeFile(overridePath, JSON.stringify(seed, null, 2));
    console.log(`[overlay] wrote query plan -> ${path.basename(overridePath)} (edit + re-run to tune)`);
  }

  const segments = lines.map((l, i) => ({
    text: l.text,
    start: windows[i]?.start ?? 0,
    end: windows[i]?.end ?? 0,
    query: overrides[i] !== undefined ? overrides[i] : undefined,
  }));

  const outFile = path.join(ROOT, "out", `${base}-overlay.mp4`);
  const { plan } = await composeOverlays({
    video,
    segments,
    outFile,
    imgDir: path.join(CACHE, "overlays", base),
    onLog: (m) => console.log(`[overlay] ${m}`),
  });
  console.log(`[overlay] DONE (${plan.length} overlays) -> ${outFile}`);
}

main().catch((e) => {
  console.error(`[overlay] ${e.stderr ? e.stderr.toString().split("\n").slice(-5).join("\n") : e.message}`);
  process.exit(1);
});
