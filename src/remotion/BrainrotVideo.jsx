import React from "react";
import {
  AbsoluteFill,
  Audio,
  Video,
  useCurrentFrame,
  useVideoConfig,
  staticFile,
  spring,
} from "remotion";
import { z } from "zod";

export const brainrotSchema = z.object({
  words: z.array(z.object({ text: z.string(), start: z.number(), end: z.number() })),
  lines: z.array(z.object({ speaker: z.string(), text: z.string() })),
  variation: z.any(),
  voiceSrc: z.string().nullable(),
  musicSrc: z.string().nullable(),
});

const asset = (name) => (name ? staticFile(`assets/${name}`) : null);

// background clip: zoomed, panned, brightness-nudged, started at a random
// offset. Every knob here is set by the variation engine -> unique per render.
function Background({ v }) {
  const src = asset(v.background);
  if (!src) return <AbsoluteFill style={{ background: "#101014" }} />;
  return (
    <AbsoluteFill
      style={{
        transform: `scale(${v.zoom}) translateX(${v.cropShiftX}px)`,
        filter: `brightness(${v.pixelNudge.brightness}) hue-rotate(${v.pixelNudge.hueShiftDeg}deg)`,
      }}
    >
      {/* Use <Video> (Chromium-decoded), NOT <OffthreadVideo>: the Remotion 4.0.0
          Rust compositor mangles this 1080x1920/60fps H.264 into diagonal stride
          streaks. <Video> decodes the same file cleanly. */}
      <Video
        src={src}
        startFrom={Math.round(v.backgroundStartOffsetSec * 30)}
        muted
        style={{ width: "100%", height: "100%", objectFit: "cover" }}
      />
    </AbsoluteFill>
  );
}

// Character PNG that bobs while its speaker is talking. Left = speaker "a",
// right = speaker "b". Active speaker pops bigger; idle one shrinks back.
function Character({ src, side, active }) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  // only the speaking character is on screen; the idle one is hidden entirely.
  if (!active) return null;
  const bob = Math.sin(frame / 3) * 10;
  const pop = spring({ frame, fps, config: { damping: 14 }, from: 0.9, to: 1.08 });
  const isLeft = side === "left";
  return (
    <img
      src={asset(src)}
      style={{
        position: "absolute",
        // anchor near the bottom of the 1920px-tall frame; sit just above the
        // safe zone so platform UI (caption, profile) doesn't cover them.
        bottom: 120 + bob,
        [isLeft ? "left" : "right"]: 30,
        // size by HEIGHT so characters read at a consistent scale regardless of
        // their source aspect ratio (Peter is square-ish, Stewie is tall/narrow).
        height: 720,
        width: "auto",
        transform: `scale(${pop}) ${isLeft ? "" : "scaleX(-1)"}`,
      }}
      alt=""
    />
  );
}

// Karaoke captions: one word at a time, big, stroked, color from variation.
function Captions({ words, v }) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / fps;
  const current = words.find((w) => t >= w.start && t < w.end);
  if (!current) return null;

  const text = v.caption.uppercase ? current.text.toUpperCase() : current.text;
  const enter = spring({ frame: frame - Math.round(current.start * fps), fps, config: { damping: 12 }, from: 0.6, to: 1 });

  const posStyle =
    v.caption.position === "lower-third"
      ? { bottom: 360 }
      : v.caption.position === "upper-third"
      ? { top: 360 }
      : { top: "50%", transform: "translateY(-50%)" };

  return (
    <AbsoluteFill style={{ alignItems: "center", justifyContent: "flex-start" }}>
      <div
        style={{
          position: "absolute",
          ...posStyle,
          width: "90%",
          textAlign: "center",
          fontFamily: `${v.caption.font}, Impact, sans-serif`,
          fontSize: v.caption.fontSize,
          fontWeight: 900,
          color: v.caption.color,
          WebkitTextStroke: `${v.caption.strokeWidth}px #000`,
          // stroke BEHIND fill — without this the thick stroke paints over the
          // letters and the bright fill disappears into a black blob.
          paintOrder: "stroke fill",
          textShadow: "0 4px 10px rgba(0,0,0,0.65)",
          transform: `scale(${enter}) ${v.caption.position === "center" ? "translateY(-50%)" : ""}`,
          letterSpacing: 1,
        }}
      >
        {text}
      </div>
    </AbsoluteFill>
  );
}

// 1px border tint overlay — invisible to humans, breaks naive frame hashing.
function PixelNudge({ v }) {
  return (
    <AbsoluteFill
      style={{
        boxShadow: `inset 0 0 0 1px ${v.pixelNudge.borderTint}`,
        pointerEvents: "none",
      }}
    />
  );
}

export const BrainrotVideo = ({ words, lines, variation, voiceSrc, musicSrc }) => {
  const v = variation;
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / fps;

  // Active-speaker detection by ACTUAL per-line word counts (the old code divided
  // words equally across lines, so each line's last word leaked into the next
  // speaker — the character switched ~a word early). We hold the last-started word
  // through inter-line silence gaps so the speaker doesn't flicker back during them.
  const lineWordCounts = lines.map((l) => (l.text.trim() ? l.text.trim().split(/\s+/).length : 1));
  const totalLineWords = lineWordCounts.reduce((a, b) => a + b, 0) || 1;
  // cumulative upper-bound fraction of the script covered by each line
  let runningWords = 0;
  const lineBounds = lineWordCounts.map((c) => (runningWords += c) / totalLineWords);
  // index of the last caption word that has started by now (holds through gaps)
  let startedIdx = -1;
  for (let i = 0; i < words.length; i++) {
    if (t >= words[i].start) startedIdx = i;
    else break;
  }
  const spokenFrac = words.length ? (startedIdx + 1) / words.length : 0;
  let activeSpeaker = lines[lines.length - 1]?.speaker ?? "a";
  for (let i = 0; i < lines.length; i++) {
    if (spokenFrac <= lineBounds[i] + 1e-9) {
      activeSpeaker = lines[i].speaker;
      break;
    }
  }

  return (
    <AbsoluteFill style={{ background: "#000" }}>
      <Background v={v} />

      <Character src={v.characters.a} side="left" active={activeSpeaker === "a"} />
      <Character src={v.characters.b} side="right" active={activeSpeaker === "b"} />

      <Captions words={words} v={v} />
      <PixelNudge v={v} />

      {voiceSrc && <Audio src={staticFile(voiceSrc)} />}
      {musicSrc && v.music !== "none" && (
        <Audio src={staticFile(musicSrc)} volume={v.musicGain} />
      )}
    </AbsoluteFill>
  );
};
