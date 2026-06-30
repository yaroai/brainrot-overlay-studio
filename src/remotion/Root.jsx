import React from "react";
import { Composition } from "remotion";
import { BrainrotVideo, brainrotSchema } from "./BrainrotVideo.jsx";

// 9:16, 30fps. Duration is set per-render from the voice length (see CLI).
export const RemotionRoot = () => {
  return (
    <Composition
      id="Brainrot"
      component={BrainrotVideo}
      durationInFrames={900} // 30s default; overridden by --props at render
      fps={30}
      width={1080}
      height={1920}
      schema={brainrotSchema}
      defaultProps={{
        words: [
          { text: "OPENSWARM", start: 0.2, end: 0.8 },
          { text: "RUNS", start: 0.8, end: 1.1 },
          { text: "MY", start: 1.1, end: 1.3 },
          { text: "BUSINESS", start: 1.3, end: 2.0 },
        ],
        lines: [
          { speaker: "a", text: "Peter how are you up 20 grand?" },
          { speaker: "b", text: "I let OpenSwarm run the whole thing." },
        ],
        variation: {
          background: "minecraft-parkour-1.mp4",
          music: "phonk-1.mp3",
          musicGain: 0.12,
          caption: {
            font: "TheBoldFont",
            color: "#FFF200",
            position: "center",
            fontSize: 88,
            strokeWidth: 12,
            uppercase: true,
          },
          characters: { a: "peter.png", b: "stewie.png", tag: "fg" },
          speed: 1.0,
          zoom: 1.02,
          cropShiftX: 0,
          backgroundStartOffsetSec: 0,
          pixelNudge: { brightness: 1.0, hueShiftDeg: 0, borderTint: "rgba(0,0,0,0.02)" },
        },
        voiceSrc: null,
        musicSrc: null,
      }}
    />
  );
};
