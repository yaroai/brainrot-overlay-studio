// Batch render: a jobs.jsonl file (one job per line) -> N mp4s, rendered with
// bounded concurrency. This is what you point at 300 accounts' worth of jobs.
//
//   node src/cli/batch.js jobs/today.jsonl --concurrency 4
//
// Failed jobs are written to jobs/<file>.failed.jsonl so you can re-run only
// the failures (deterministic variation means a re-run reproduces the variant).

import fs from "node:fs/promises";
import path from "node:path";
import { renderJob } from "./render.js";

function parseArgs(argv) {
  const args = { concurrency: 3, file: null };
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === "--concurrency") args.concurrency = parseInt(argv[++i], 10);
    else if (!args.file) args.file = argv[i];
  }
  return args;
}

async function runPool(items, worker, concurrency) {
  const results = [];
  let idx = 0;
  const runners = Array.from({ length: concurrency }, async () => {
    while (idx < items.length) {
      const my = idx++;
      try {
        results[my] = { ok: true, value: await worker(items[my]) };
      } catch (e) {
        results[my] = { ok: false, error: e.message, item: items[my] };
      }
    }
  });
  await Promise.all(runners);
  return results;
}

async function main() {
  const { file, concurrency } = parseArgs(process.argv);
  if (!file) {
    console.error("usage: node src/cli/batch.js <jobs.jsonl> [--concurrency N]");
    process.exit(1);
  }
  const raw = await fs.readFile(file, "utf8");
  const jobs = raw.split("\n").map((l) => l.trim()).filter(Boolean).map((l) => JSON.parse(l));
  console.log(`[batch] ${jobs.length} jobs @ concurrency ${concurrency}`);

  const start = Date.now();
  const results = await runPool(jobs, renderJob, concurrency);

  const failed = results.filter((r) => !r.ok);
  const ok = results.length - failed.length;
  console.log(`[batch] done: ${ok} ok, ${failed.length} failed in ${((Date.now() - start) / 1000).toFixed(1)}s`);

  if (failed.length) {
    const failPath = file.replace(/\.jsonl$/, "") + ".failed.jsonl";
    await fs.writeFile(failPath, failed.map((f) => JSON.stringify(f.item)).join("\n"));
    console.log(`[batch] failures -> ${failPath}`);
    for (const f of failed) console.log(`   x ${f.item.jobId}: ${f.error}`);
  }
}

main();
