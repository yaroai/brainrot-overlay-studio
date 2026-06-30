// Tiny wrapper around the ffmpeg binary that Remotion already ships in
// node_modules (so we don't ask the user to install ffmpeg separately).
//
// Two gotchas this file hides from callers:
//   1. The binary lives under a platform-specific @remotion/compositor-* package.
//   2. On Windows it's a thin .exe that loads avcodec/swscale DLLs from a sibling
//      ../lib dir — so that dir must be on PATH or it fails with
//      "error while loading shared libraries". We inject both dirs into the
//      child's PATH for every call.
//
// NOTE: this is a *stripped* ffmpeg (≈34 filters). `atempo` and the
// pcm_s16le/aac/libx264 encoders are present; `silenceremove` is NOT — which is
// why silence trimming is done in pure Node (see audioFx.js), not here.

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "../..");

let cached; // { bin, libDir } | null, resolved once per process

// Locate node_modules/@remotion/compositor-<platform>/ffmpeg/remotion/{bin,lib}.
function locate() {
  if (cached !== undefined) return cached;
  const remotionDir = path.join(ROOT, "node_modules", "@remotion");
  let dirs = [];
  try {
    dirs = fs.readdirSync(remotionDir).filter((d) => d.startsWith("compositor-"));
  } catch {
    cached = null;
    return cached;
  }
  for (const d of dirs) {
    const base = path.join(remotionDir, d, "ffmpeg", "remotion");
    for (const exe of ["ffmpeg.exe", "ffmpeg"]) {
      const bin = path.join(base, "bin", exe);
      if (fs.existsSync(bin)) {
        cached = { bin, libDir: path.join(base, "lib") };
        return cached;
      }
    }
  }
  cached = null;
  return cached;
}

export function ffmpegAvailable() {
  return locate() != null;
}

// Run ffmpeg with the given args. Resolves on exit 0, rejects with stderr tail
// otherwise. Throws a clear error if no bundled binary was found.
export async function runFFmpeg(args) {
  const loc = locate();
  if (!loc) throw new Error("bundled ffmpeg not found (run `npm install` for @remotion/renderer)");
  const sep = process.platform === "win32" ? ";" : ":";
  const env = {
    ...process.env,
    PATH: `${path.dirname(loc.bin)}${sep}${loc.libDir}${sep}${process.env.PATH || ""}`,
  };
  try {
    await execFileAsync(loc.bin, ["-hide_banner", "-loglevel", "error", ...args], {
      env,
      maxBuffer: 1 << 24,
    });
  } catch (e) {
    const tail = (e.stderr || e.message || "").toString().trim().split("\n").slice(-3).join(" ");
    throw new Error(`ffmpeg failed: ${tail}`);
  }
}
