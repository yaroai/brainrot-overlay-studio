// Background knockout: turn a character image with a baked-in checkerboard (or
// any flat/near-uniform) background into a clean transparent PNG cutout.
//
//   node src/cli/knockout.js <in> <out>
//   npm run knockout -- assets/_peter_src.png assets/peter.png
//
// Why flood-fill from the edges (not "remove all grey/white pixels"):
// Peter's shirt is white and Stewie has white eyes — a global color match would
// punch holes THROUGH the character. The checkerboard only touches the image
// border, and the character is sealed inside a dark outline, so a flood-fill
// seeded from the edges erases the background and physically cannot leak past
// the outline into the character's interior.

import sharp from "sharp";

// A pixel counts as "background" if it's greyish (low saturation) and light —
// the transparency checkerboard is greys + white. Dark outline pixels fail this
// test and act as the flood-fill wall.
function isBackground(r, g, b) {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const sat = max - min; // 0 = perfectly grey
  return sat <= 28 && min >= 150; // low-saturation AND light
}

export async function knockout(inPath, outPath, { feather = true } = {}) {
  const img = sharp(inPath).ensureAlpha();
  const { data, info } = await img.raw().toBuffer({ resolveWithObject: true });
  const { width, height, channels } = info; // channels = 4 (RGBA)
  const idx = (x, y) => (y * width + x) * channels;

  // BFS flood-fill from every border pixel that looks like background.
  const visited = new Uint8Array(width * height);
  const stack = [];
  const pushIfBg = (x, y) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const p = y * width + x;
    if (visited[p]) return;
    const o = idx(x, y);
    if (isBackground(data[o], data[o + 1], data[o + 2])) {
      visited[p] = 1;
      stack.push(x, y);
    }
  };

  for (let x = 0; x < width; x++) {
    pushIfBg(x, 0);
    pushIfBg(x, height - 1);
  }
  for (let y = 0; y < height; y++) {
    pushIfBg(0, y);
    pushIfBg(width - 1, y);
  }

  let cleared = 0;
  while (stack.length) {
    const y = stack.pop();
    const x = stack.pop();
    data[idx(x, y) + 3] = 0; // make transparent
    cleared++;
    pushIfBg(x + 1, y);
    pushIfBg(x - 1, y);
    pushIfBg(x, y + 1);
    pushIfBg(x, y - 1);
  }

  // Feather: any opaque pixel touching a now-transparent one gets a partial
  // alpha, so the cutout edge isn't a hard jaggy line against the gameplay.
  if (feather) {
    const alphaSnapshot = new Uint8Array(width * height);
    for (let i = 0; i < width * height; i++) alphaSnapshot[i] = data[i * channels + 3];
    const isClear = (x, y) =>
      x >= 0 && y >= 0 && x < width && y < height && alphaSnapshot[y * width + x] === 0;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const p = y * width + x;
        if (alphaSnapshot[p] === 0) continue;
        if (isClear(x + 1, y) || isClear(x - 1, y) || isClear(x, y + 1) || isClear(x, y - 1)) {
          data[idx(x, y) + 3] = 140; // soft edge
        }
      }
    }
  }

  await sharp(data, { raw: { width, height, channels } })
    .trim() // crop away the now-transparent margins so the character fills the frame
    .png()
    .toFile(outPath);

  const pct = ((cleared / (width * height)) * 100).toFixed(1);
  console.log(`[knockout] ${inPath} -> ${outPath}  (cleared ${pct}% as background)`);
  return { cleared, width, height };
}

if (process.argv[1] && process.argv[1].endsWith("knockout.js")) {
  const [, , inPath, outPath] = process.argv;
  if (!inPath || !outPath) {
    console.error("usage: node src/cli/knockout.js <in.png> <out.png>");
    process.exit(1);
  }
  knockout(inPath, outPath).catch((e) => {
    console.error("[knockout] failed:", e.message);
    process.exit(1);
  });
}
