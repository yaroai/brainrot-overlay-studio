// Job generator: produces a jobs.jsonl for N accounts, each a unique combo of
// (template x niche x money), with a jobId that seeds a unique visual variant.
//
//   node src/cli/make-jobs.js --accounts 300 --out jobs/today.jsonl
//
// One line per video. jobId = <account>-<date>-<n>. Because variation is
// seeded by jobId, no two accounts get the same skin even on the same script.

import fs from "node:fs/promises";
import path from "node:path";
import { TEMPLATES, NICHES, MONEY } from "../content/scripts.js";

function parseArgs(argv) {
  const a = { accounts: 50, perAccount: 1, out: "jobs/today.jsonl" };
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === "--accounts") a.accounts = parseInt(argv[++i], 10);
    else if (argv[i] === "--per-account") a.perAccount = parseInt(argv[++i], 10);
    else if (argv[i] === "--out") a.out = argv[++i];
  }
  return a;
}

const pickFrom = (arr, n) => arr[n % arr.length];

async function main() {
  const { accounts, perAccount, out } = parseArgs(process.argv);
  const date = new Date().toISOString().slice(0, 10);
  const jobs = [];
  let counter = 0;

  for (let acct = 1; acct <= accounts; acct++) {
    const acctId = `acct${String(acct).padStart(3, "0")}`;
    for (let k = 0; k < perAccount; k++) {
      // rotate through the combinatorial space so adjacent accounts differ
      const tmpl = pickFrom(TEMPLATES, counter);
      const niche = pickFrom(NICHES, counter * 7 + acct);
      const money = pickFrom(MONEY, counter * 3 + acct * 5);
      const lines = tmpl(niche, money);
      jobs.push({
        jobId: `${acctId}-${date}-${String(k + 1).padStart(2, "0")}`,
        account: acctId,
        niche,
        lines,
      });
      counter++;
    }
  }

  await fs.mkdir(path.dirname(out), { recursive: true });
  await fs.writeFile(out, jobs.map((j) => JSON.stringify(j)).join("\n"));
  console.log(`[make-jobs] wrote ${jobs.length} jobs for ${accounts} accounts -> ${out}`);
  console.log(`[make-jobs] preview:`);
  console.log(JSON.stringify(jobs[0], null, 2));
}

main();
