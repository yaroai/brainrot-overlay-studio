// One-shot: a plain-text dialogue script -> a finished MP4.
//
//   node src/cli/make.js path/to/script.txt
//   node src/cli/make.js script.txt --id my-clip --speed 1.3 --no-silence
//
// Script format — one line of dialogue per line, "Speaker: text":
//
//   Peter: How are you up 20 grand this month?
//   Stewie: I let OpenSwarm run the whole operation.
//   Peter: A machine runs your business while you eat?
//   Stewie: Now you're getting it.
//
// The FIRST distinct speaker name becomes the left character ("a"), the second
// becomes the right ("b") — exactly two speakers. Bare lines with no "Name:"
// just alternate, starting with the left character. Blank lines and lines
// starting with # are ignored.
//
// The output's visual skin is seeded by the job id (default: <filename>-<date>),
// so re-running the same script reproduces the same look; pass --id to mint a
// fresh variant.

import fs from "node:fs/promises";
import path from "node:path";
import { renderJob } from "./render.js";

function parseArgs(argv) {
  const a = { file: null, id: null, fx: {} };
  for (let i = 2; i < argv.length; i++) {
    const v = argv[i];
    if (v === "--id") a.id = argv[++i];
    else if (v === "--speed") a.fx.speed = parseFloat(argv[++i]);
    else if (v === "--no-silence") a.fx.silence = { enabled: false };
    else if (v === "--no-speed") a.fx.speed = 1;
    else if (!a.file) a.file = v;
  }
  return a;
}

// "Peter: hello" -> { name: "Peter", text: "hello" }; bare line -> { text }.
function parseScript(raw) {
  const lines = [];
  const order = []; // distinct speaker names in first-seen order
  let alt = 0; // for bare lines: alternate a/b
  for (const rawLine of raw.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;

    const m = line.match(/^([^:]{1,40}):\s*(.+)$/);
    let speaker, text;
    if (m) {
      const name = m[1].trim();
      text = m[2].trim();
      let idx = order.findIndex((n) => n.toLowerCase() === name.toLowerCase());
      if (idx === -1) {
        if (order.length >= 2) {
          throw new Error(
            `script has a 3rd speaker "${name}" — only two are supported (${order.join(", ")})`
          );
        }
        order.push(name);
        idx = order.length - 1;
      }
      speaker = idx === 0 ? "a" : "b";
    } else {
      // no "Name:" prefix — alternate, left character first
      speaker = alt % 2 === 0 ? "a" : "b";
      alt++;
      text = line;
    }
    lines.push({ speaker, text });
  }
  if (!lines.length) throw new Error("script has no dialogue lines");
  return { lines, names: order };
}

const slug = (s) =>
  s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "clip";

async function main() {
  const { file, id, fx } = parseArgs(process.argv);
  if (!file) {
    console.error("usage: node src/cli/make.js <script.txt> [--id NAME] [--speed N] [--no-silence] [--no-speed]");
    process.exit(1);
  }

  const raw = await fs.readFile(file, "utf8");
  const { lines, names } = parseScript(raw);

  const date = new Date().toISOString().slice(0, 10);
  const jobId = id ? slug(id) : `${slug(path.basename(file, path.extname(file)))}-${date}`;

  console.log(`[make] ${jobId}: ${lines.length} lines` + (names.length ? ` (${names.join(" / ")})` : ""));
  const job = { jobId, lines };
  if (Object.keys(fx).length) job.fx = fx; // CLI overrides config/render.json

  const result = await renderJob(job);
  if (result.rendered) console.log(`\n[make] video ready -> ${result.outFile}`);
  else console.log(`\n[make] props written but render skipped (Remotion not installed?)`);
  return result;
}

main().catch((e) => {
  console.error(`[make] ${e.message}`);
  process.exit(1);
});
