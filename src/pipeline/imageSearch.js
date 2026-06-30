// Keyless image lookup: scrape Bing Images for the first usable result for a
// query and download it. No API key, no cost. Bing's results page embeds the
// full-size media URL of each result in a `murl` field inside HTML-escaped JSON;
// we pull those out and download the first one that's a real, decently-sized
// raster image.

import fs from "node:fs/promises";

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Safari/537.36";

function decodeEntities(s) {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

// Candidate full-size image URLs for a query, best-first (Bing's own ranking).
async function bingImageUrls(query) {
  const url = `https://www.bing.com/images/search?q=${encodeURIComponent(query)}&form=HDRSC2&first=1`;
  const res = await fetch(url, {
    headers: { "user-agent": UA, "accept-language": "en-US,en;q=0.9" },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`bing search ${res.status}`);
  const html = await res.text();

  const urls = [];
  // murl appears HTML-escaped inside each result's m="{...}" attribute
  for (const re of [/murl&quot;:&quot;(.*?)&quot;/g, /"murl":"(.*?)"/g]) {
    let m;
    while ((m = re.exec(html))) urls.push(decodeEntities(m[1]));
    if (urls.length) break;
  }
  return [...new Set(urls)];
}

// Download the first candidate that is a real image (jpg/png/webp, non-trivial
// size). Writes to `${destNoExt}.<ext>` and returns { path, url, query } or null.
export async function fetchImage(query, destNoExt) {
  let candidates = [];
  try {
    candidates = await bingImageUrls(query);
  } catch (e) {
    console.warn(`[img] search failed for "${query}": ${e.message}`);
    return null;
  }

  for (const u of candidates.slice(0, 10)) {
    try {
      const r = await fetch(u, { headers: { "user-agent": UA }, signal: AbortSignal.timeout(12000) });
      if (!r.ok) continue;
      const ct = (r.headers.get("content-type") || "").toLowerCase();
      const ext = ct.includes("png") ? "png" : ct.includes("webp") ? "webp" : ct.includes("jpeg") || ct.includes("jpg") ? "jpg" : null;
      if (!ext) continue;
      const buf = Buffer.from(await r.arrayBuffer());
      if (buf.length < 5000) continue; // skip spacers / tracking pixels
      const dest = `${destNoExt}.${ext}`;
      await fs.writeFile(dest, buf);
      return { path: dest, url: u, query };
    } catch {
      continue; // dead link / timeout -> try next candidate
    }
  }
  console.warn(`[img] no downloadable image for "${query}"`);
  return null;
}
