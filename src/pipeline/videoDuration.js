// Reads an MP4's real duration straight from its container header (the moov/mvhd
// atom) in pure Node — no ffmpeg/ffprobe needed, works before deps are installed.
//
// Why this matters: variation.js scatters each render's background start offset
// across the *whole* source file. To do that it needs the file's true length.
// A 16-minute gameplay file gives ~30 non-overlapping 30s windows; without the
// real duration we'd fall back to a tiny fixed range and every account would
// pull from the same opening seconds (a fingerprint farms get banned for).
//
// Result is memoized in-process and cached to assets/cache/durations.json so a
// 300-job batch reads each background header exactly once.

import fs from "node:fs";
import path from "node:path";

const memo = new Map();

function readBoxHeader(fd, off) {
  const b = Buffer.alloc(8);
  fs.readSync(fd, b, 0, 8, off);
  let size = b.readUInt32BE(0);
  const type = b.toString("latin1", 4, 8);
  let hdr = 8;
  if (size === 1) {
    const big = Buffer.alloc(8);
    fs.readSync(fd, big, 0, 8, off + 8);
    size = Number(big.readBigUInt64BE(0));
    hdr = 16;
  }
  return { type, size, hdr };
}

// Parse the mvhd box to get movie duration in seconds. Returns null if not found.
function probeDurationSec(filePath) {
  const fd = fs.openSync(filePath, "r");
  try {
    const total = fs.fstatSync(fd).size;

    // 1) find top-level moov box
    let off = 0;
    let moov = null;
    while (off < total) {
      const box = readBoxHeader(fd, off);
      if (box.size <= 0) break;
      if (box.type === "moov") {
        moov = { off, ...box };
        break;
      }
      off += box.size;
    }
    if (!moov) return null;

    // 2) find mvhd inside moov
    let p = moov.off + moov.hdr;
    const end = moov.off + moov.size;
    while (p < end) {
      const box = readBoxHeader(fd, p);
      if (box.size <= 0) break;
      if (box.type === "mvhd") {
        const buf = Buffer.alloc(Math.min(box.size, 120));
        fs.readSync(fd, buf, 0, buf.length, p);
        const version = buf[box.hdr];
        let timescale, duration;
        if (version === 1) {
          timescale = buf.readUInt32BE(box.hdr + 20);
          duration = Number(buf.readBigUInt64BE(box.hdr + 24));
        } else {
          timescale = buf.readUInt32BE(box.hdr + 12);
          duration = buf.readUInt32BE(box.hdr + 16);
        }
        if (!timescale) return null;
        return duration / timescale;
      }
      p += box.size;
    }
    return null;
  } finally {
    fs.closeSync(fd);
  }
}

function loadDiskCache(cacheDir) {
  try {
    const raw = fs.readFileSync(path.join(cacheDir, "durations.json"), "utf8");
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

function saveDiskCache(cacheDir, data) {
  try {
    fs.mkdirSync(cacheDir, { recursive: true });
    fs.writeFileSync(path.join(cacheDir, "durations.json"), JSON.stringify(data, null, 2));
  } catch {
    // cache is an optimization; a write failure must not break a render
  }
}

// Returns the duration in seconds for an asset, or null if the file is missing
// or unreadable (caller falls back to a safe default range). Keyed on mtime so
// swapping in a new file under the same name re-probes.
export function getBackgroundDurationSec(assetPath, cacheDir = "assets/cache") {
  let stat;
  try {
    stat = fs.statSync(assetPath);
  } catch {
    return null;
  }
  const key = `${path.basename(assetPath)}:${stat.size}:${Math.round(stat.mtimeMs)}`;
  if (memo.has(key)) return memo.get(key);

  const disk = loadDiskCache(cacheDir);
  if (disk[key] != null) {
    memo.set(key, disk[key]);
    return disk[key];
  }

  let secs = null;
  try {
    secs = probeDurationSec(assetPath);
  } catch {
    secs = null;
  }

  if (secs != null) {
    memo.set(key, secs);
    disk[key] = secs;
    saveDiskCache(cacheDir, disk);
  }
  return secs;
}

// CLI: node src/pipeline/videoDuration.js assets/minecraft-parkour-1.mp4
if (process.argv[1] && process.argv[1].endsWith("videoDuration.js")) {
  const f = process.argv[2];
  if (!f) {
    console.error("usage: node src/pipeline/videoDuration.js <file.mp4>");
    process.exit(1);
  }
  const s = getBackgroundDurationSec(f);
  if (s == null) console.log(`[videoDuration] could not read duration of ${f}`);
  else
    console.log(
      `[videoDuration] ${f} = ${s.toFixed(1)}s (${Math.floor(s / 60)}m${Math.floor(s % 60)}s)`
    );
}
