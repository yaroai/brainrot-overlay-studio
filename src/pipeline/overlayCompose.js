// Shared overlay engine: given a video and a list of timed text segments, pick a
// search query per segment, resolve it to an image (pinned local asset first,
// then a keyless web search), and composite each image onto the video for its
// time window. Used by both the CLI (src/cli/overlay.js) and the web server.
//
// A segment: { start: number, end: number, text: string, query?: string }
//   query "" or null  -> explicitly no overlay for that segment
//   query undefined    -> auto-pick from text

import fs from "node:fs/promises";
import fssync from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { fetchImage } from "./imageSearch.js";

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(__dirname, "../..");
export const PINNED = path.join(ROOT, "assets", "overlays");
const IMG_EXTS = [".png", ".jpg", ".jpeg", ".webp", ".gif"];

// --- locate the full ffmpeg (winget Gyan.FFmpeg); NOT the stripped Remotion one
export function resolveFfmpeg() {
  const cands = [];
  if (process.env.FFMPEG_PATH) cands.push(process.env.FFMPEG_PATH);
  const la = process.env.LOCALAPPDATA;
  if (la) {
    cands.push(path.join(la, "Microsoft", "WinGet", "Links", "ffmpeg.exe"));
    try {
      const base = path.join(la, "Microsoft", "WinGet", "Packages");
      for (const d of fssync.readdirSync(base)) {
        if (!d.startsWith("Gyan.FFmpeg")) continue;
        for (const b of fssync.readdirSync(path.join(base, d))) {
          if (b.includes("full_build")) cands.push(path.join(base, d, b, "bin", "ffmpeg.exe"));
        }
      }
    } catch {}
  }
  cands.push("ffmpeg");
  for (const c of cands) {
    if (c === "ffmpeg") return c;
    try { if (fssync.existsSync(c)) return c; } catch {}
  }
  return "ffmpeg";
}

const STOP = new Set(
  ("a an the is are was were be been being am i you he she it we they me my your his her our their " +
    "this that these those of to in on at for with and or but so now how what why when who which while " +
    "as if then than just like get getting got run runs let do does did youre its there here have has " +
    "had will would can could should").split(/\s+/)
);

// Pull a search query out of a line of dialogue, or null if nothing worth showing.
export function pickQuery(text) {
  const tokens = String(text).replace(/[^\w$'\s]/g, " ").split(/\s+/).filter(Boolean);
  // 1) money -> a cash image reads better than the literal number
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    const next = (tokens[i + 1] || "").toLowerCase();
    if (/^\$\d/.test(t)) return "stack of cash money";
    if (/^\d[\d,\.]*$/.test(t) && /(grand|thousand|k|million|figures|bucks|dollars)$/.test(next))
      return "stack of cash money";
  }
  // 2) a brand / proper noun (camelCase like OpenSwarm, or a capitalized non-first word)
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (/[A-Z].*[A-Z]/.test(t)) return t;
    if (i > 0 && /^[A-Z][a-z]{2,}/.test(t)) return t;
  }
  // 3) otherwise the longest content word
  const content = tokens.map((w) => w.toLowerCase()).filter((w) => !STOP.has(w) && w.length >= 4);
  if (!content.length) return null;
  content.sort((a, b) => b.length - a.length);
  return content[0];
}

// Resolve a query to a local image (explicit path, or pinned assets/overlays/<slug>).
// Returns { path, pixel } or null. pixel=true => crisp nearest-neighbour scaling.
export function resolveLocalImage(query) {
  if (!query) return null;
  const asPath = path.isAbsolute(query) ? query : path.join(ROOT, query);
  if (IMG_EXTS.includes(path.extname(query).toLowerCase()) && fssync.existsSync(asPath)) {
    return { path: asPath, pixel: true };
  }
  const slug = query.toLowerCase().replace(/[^a-z0-9]+/g, "");
  if (!slug) return null;
  for (const ext of IMG_EXTS) {
    const p = path.join(PINNED, slug + ext);
    if (fssync.existsSync(p)) return { path: p, pixel: true };
  }
  return null;
}

// List the pinned image library (filename + slug keyword each maps to).
export function listLibrary() {
  try {
    return fssync
      .readdirSync(PINNED)
      .filter((f) => IMG_EXTS.includes(path.extname(f).toLowerCase()))
      .map((f) => ({ file: f, keyword: path.basename(f, path.extname(f)) }));
  } catch {
    return [];
  }
}

// Core: resolve images for each segment, then composite with ffmpeg overlay.
// onLog(msg) streams progress lines. Returns { outFile, plan }.
export async function composeOverlays({ video, segments, outFile, imgDir, onLog = () => {} }) {
  await fs.mkdir(imgDir, { recursive: true });

  const overlays = [];
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    const query = seg.query !== undefined ? seg.query : pickQuery(seg.text);
    if (!query || !(seg.end > seg.start)) {
      onLog(`seg ${i}: (no overlay) "${(seg.text || "").slice(0, 40)}"`);
      continue;
    }
    const win = `[${seg.start.toFixed(2)}–${seg.end.toFixed(2)}s]`;
    const local = resolveLocalImage(query);
    if (local) {
      onLog(`seg ${i}: "${query}" -> pinned ${path.basename(local.path)} ${win}`);
      overlays.push({ index: i, start: seg.start, end: seg.end, query, image: local.path, pixel: local.pixel, source: "pinned" });
      continue;
    }
    onLog(`seg ${i}: "${query}" -> searching ${win}`);
    const got = await fetchImage(query, path.join(imgDir, `seg${i}`));
    if (got) overlays.push({ index: i, start: seg.start, end: seg.end, query, image: got.path, pixel: false, source: "web" });
    else onLog(`seg ${i}: no image for "${query}"`);
  }

  if (!overlays.length) throw new Error("no images resolved; nothing to composite");

  const ff = resolveFfmpeg();
  const inputs = ["-i", video];
  for (const o of overlays) inputs.push("-i", o.image);

  const parts = [];
  let prev = "[0:v]";
  overlays.forEach((o, k) => {
    const inIdx = k + 1; // input 0 is the base video
    const tag = `ov${k}`;
    const node = o.pixel
      ? `scale=440:440:force_original_aspect_ratio=decrease:flags=neighbor`
      : `scale=760:640:force_original_aspect_ratio=decrease:flags=lanczos,pad=iw+12:ih+12:6:6:color=white`;
    parts.push(`[${inIdx}:v]${node}[${tag}]`);
    const out = k === overlays.length - 1 ? "[vout]" : `[v${k}]`;
    parts.push(`${prev}[${tag}]overlay=x=(W-w)/2:y=170:enable='between(t,${o.start.toFixed(3)},${o.end.toFixed(3)})'${out}`);
    prev = `[v${k}]`;
  });

  const args = [
    "-y", ...inputs,
    "-filter_complex", parts.join(";"),
    "-map", "[vout]", "-map", "0:a?",
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p",
    "-c:a", "copy",
    outFile,
  ];

  onLog(`compositing ${overlays.length} overlays...`);
  await execFileAsync(ff, args, { maxBuffer: 1 << 26 });
  return { outFile, plan: overlays };
}
