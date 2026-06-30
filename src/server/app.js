// Local web app for the overlay tool.
//
//   npm run ui   ->   http://localhost:7777
//
// Drop in a Peter Griffin video + its SRT (or paste the script), and the server
// runs the shared overlay engine: keyword per line -> pinned image or web search
// -> ffmpeg composite. Also manages the pinned image library (assets/overlays).

import express from "express";
import multer from "multer";
import fs from "node:fs/promises";
import fssync from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { composeOverlays, listLibrary, pickQuery, PINNED, ROOT } from "../pipeline/overlayCompose.js";
import { parseSrt, scriptToSegments } from "../pipeline/srt.js";
import { getBackgroundDurationSec } from "../pipeline/videoDuration.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(__dirname, "public");
const WORK = path.join(ROOT, "assets", "cache", "ui"); // uploads + outputs
fssync.mkdirSync(WORK, { recursive: true });
fssync.mkdirSync(PINNED, { recursive: true });

const app = express();
app.use(express.json());
app.use(express.static(PUBLIC));
app.use("/out", express.static(WORK)); // serve finished videos
app.use("/library", express.static(PINNED)); // serve pinned thumbnails

const upload = multer({ dest: WORK, limits: { fileSize: 500 * 1024 * 1024 } });

// in-memory job log so the UI can poll progress
const jobs = new Map(); // id -> { log:[], done, error, result }
let counter = 0;

// --- pinned image library --------------------------------------------------
app.get("/api/library", (_req, res) => res.json(listLibrary()));

const libUpload = multer({ dest: WORK });
app.post("/api/library", libUpload.single("image"), async (req, res) => {
  try {
    const keyword = (req.body.keyword || "").toLowerCase().replace(/[^a-z0-9]+/g, "");
    if (!keyword) throw new Error("a keyword is required");
    const ext = (path.extname(req.file.originalname) || ".png").toLowerCase();
    await fs.rename(req.file.path, path.join(PINNED, keyword + ext));
    res.json({ ok: true, library: listLibrary() });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

app.delete("/api/library/:file", async (req, res) => {
  try {
    const f = path.basename(req.params.file); // no traversal
    await fs.rm(path.join(PINNED, f), { force: true });
    res.json({ ok: true, library: listLibrary() });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

// --- preview the plan (keywords per line) before committing to a render ----
app.post("/api/plan", upload.fields([{ name: "srt" }]), async (req, res) => {
  try {
    const segments = await buildSegments(req, null);
    const plan = segments.map((s, i) => ({
      i, start: s.start, end: s.end, text: s.text,
      query: s.query !== undefined ? s.query : pickQuery(s.text) || "",
    }));
    res.json({ plan });
  } catch (e) {
    res.status(400).json({ error: e.message });
  } finally {
    cleanup(req);
  }
});

// --- generate overlaid video -----------------------------------------------
app.post("/api/generate", upload.fields([{ name: "video" }, { name: "srt" }]), async (req, res) => {
  const videoFile = req.files?.video?.[0];
  if (!videoFile) return res.status(400).json({ error: "no video uploaded" });

  const id = `job${++counter}`;
  const job = { log: [], done: false, error: null, result: null };
  jobs.set(id, job);
  res.json({ id }); // return immediately; UI polls /api/job/:id

  try {
    const segments = await buildSegments(req, videoFile.path);
    if (!segments.length) throw new Error("no transcript: upload an SRT or paste the script");

    const stamp = Date.now();
    const outName = `overlay-${stamp}.mp4`;
    const outFile = path.join(WORK, outName);
    await composeOverlays({
      video: videoFile.path,
      segments,
      outFile,
      imgDir: path.join(WORK, `imgs-${stamp}`),
      onLog: (m) => job.log.push(m),
    });
    job.result = { url: `/out/${outName}` };
  } catch (e) {
    job.error = e.stderr ? e.stderr.toString().split("\n").slice(-4).join(" ") : e.message;
    job.log.push("ERROR: " + job.error);
  } finally {
    job.done = true;
    if (videoFile) fs.rm(videoFile.path, { force: true }).catch(() => {});
    const srt = req.files?.srt?.[0];
    if (srt) fs.rm(srt.path, { force: true }).catch(() => {});
  }
});

app.get("/api/job/:id", (req, res) => {
  const job = jobs.get(req.params.id);
  if (!job) return res.status(404).json({ error: "unknown job" });
  res.json({ log: job.log, done: job.done, error: job.error, result: job.result });
});

// Build timed segments from whatever the request carries: an SRT file wins;
// otherwise a pasted script spread across the video's duration.
async function buildSegments(req, videoPath) {
  const srtFile = req.files?.srt?.[0];
  if (srtFile) {
    const text = await fs.readFile(srtFile.path, "utf8");
    return parseSrt(text);
  }
  const script = (req.body.script || "").trim();
  if (script) {
    let dur = 30;
    if (videoPath) dur = getBackgroundDurationSec(videoPath, WORK) || 30;
    return scriptToSegments(script, dur);
  }
  return [];
}

function cleanup(req) {
  for (const arr of Object.values(req.files || {})) {
    for (const f of arr) fs.rm(f.path, { force: true }).catch(() => {});
  }
}

const PORT = process.env.PORT || 7777;
app.listen(PORT, () => console.log(`[ui] overlay studio on http://localhost:${PORT}`));
