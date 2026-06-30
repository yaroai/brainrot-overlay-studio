// Parse SRT / WebVTT caption text into timed segments [{ start, end, text }].
// MemeNome (and most caption tools) export this; it gives exact overlay timing.

function toSeconds(ts) {
  // 00:00:01,234  or  00:00:01.234  or  00:01.234
  const m = ts.trim().match(/(?:(\d+):)?(\d{1,2}):(\d{1,2})[.,](\d{1,3})/);
  if (!m) return null;
  const [, h, mm, ss, ms] = m;
  return (h ? +h * 3600 : 0) + +mm * 60 + +ss + +ms / 1000;
}

// Group consecutive cues into spoken "lines": karaoke SRTs often emit one cue
// per word, which would flicker a new image every word. We merge cues that run
// together (gap < mergeGapSec) up to maxLineSec so each overlay covers a phrase.
export function parseSrt(text, { mergeGapSec = 0.6, maxLineSec = 4 } = {}) {
  const blocks = text.replace(/\r/g, "").split(/\n\n+/);
  const cues = [];
  for (const b of blocks) {
    const line = b.split("\n").find((l) => l.includes("-->"));
    if (!line) continue;
    const [a, c] = line.split("-->");
    const start = toSeconds(a);
    const end = toSeconds(c);
    if (start == null || end == null) continue;
    const txt = b
      .split("\n")
      .filter((l) => !l.includes("-->") && !/^\d+$/.test(l.trim()) && l.trim() && !/^WEBVTT/i.test(l))
      .join(" ")
      .trim();
    if (txt) cues.push({ start, end, text: txt });
  }
  cues.sort((x, y) => x.start - y.start);

  // Merge only SHORT cues (word-level karaoke: ≤3 words) into phrases. Cues that
  // are already full sentences are left as their own segment, so we don't glue
  // two distinct lines together (which would blur the keyword pick).
  const wordCount = (c) => c.text.split(/\s+/).filter(Boolean).length;
  const merged = [];
  for (const cue of cues) {
    const last = merged[merged.length - 1];
    const canMerge =
      last &&
      wordCount(last) <= 3 &&
      wordCount(cue) <= 3 &&
      cue.start - last.end <= mergeGapSec &&
      cue.end - last.start <= maxLineSec;
    if (canMerge) {
      last.end = cue.end;
      last.text += " " + cue.text;
    } else {
      merged.push({ ...cue });
    }
  }
  return merged;
}

// Plain dialogue with no timestamps -> spread evenly across the video duration.
// Rough, but lets the tool run when only a script (not an SRT) is available.
export function scriptToSegments(script, durationSec) {
  const lines = script
    .split(/\n+/)
    .map((l) => l.replace(/^[^:]{1,40}:\s*/, "").trim()) // strip "Peter:" labels
    .filter(Boolean);
  if (!lines.length) return [];
  const weights = lines.map((l) => Math.max(1, l.split(/\s+/).length));
  const total = weights.reduce((a, b) => a + b, 0);
  let t = 0;
  return lines.map((text, i) => {
    const dur = (weights[i] / total) * durationSec;
    const seg = { start: +t.toFixed(3), end: +(t + dur).toFixed(3), text };
    t += dur;
    return seg;
  });
}
