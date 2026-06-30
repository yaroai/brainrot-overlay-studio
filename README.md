# brainrot-engine

JSON-driven short-video factory for the OpenSwarm growth play. Feed it 2-character
scripts, it outputs captioned 9:16 MP4s with **per-render variation baked in** so a
300-account phone farm isn't posting perceptually-identical clips (the thing that
gets farms mass-banned).

```
script (JSON)  ->  voice (TTS)  ->  captions (word timing)  ->  Remotion render  ->  out/<jobId>.mp4
                                                   |
                                          variation skin (seeded by jobId)
```

## Why this design

The bottleneck at scale is **not** making videos, it's not getting nuked. Platforms
hash video frames + audio; identical posts across accounts = same-day shadowban wave.
So the core engineering is `src/pipeline/variation.js`: every render gets a unique,
reproducible skin (background, music, character pair, caption font/color/position,
speed, zoom, crop pan, brightness/hue nudge, 1px border tint). Seeded by `jobId`, so a
failed post can be re-rendered byte-identical.

## Setup

```bash
npm install                 # pulls Remotion (bundles its own ffmpeg)
```

Drop your assets in:
- `assets/*.mp4`   — gameplay backgrounds (Minecraft parkour, Subway Surfers, GTA…)
- `assets/*.png`   — character cutouts (transparent). Filenames must match the pools
                     in `variation.js` and the keys in `config/voices.json`.
- `assets/music/*.mp3` — background tracks.

Set keys (optional but needed for real voices):
```bash
export ELEVENLABS_API_KEY=sk_...
# optional, for real caption timing instead of the estimator:
# install whisper.cpp and: export WHISPER_MODEL=models/ggml-base.en.bin
```

Map characters to voices in `config/voices.json`.

## Run

```bash
# 1. mint jobs for N accounts (one unique combo each)
npm run make-jobs -- --accounts 300 --out jobs/today.jsonl

# 2. render one to eyeball it
node src/cli/render.js jobs/single.json

# 3. batch render the whole farm's day
npm run batch -- jobs/today.jsonl --concurrency 4

# preview/tweak the visual template live
npm run studio
```

Outputs land in `out/<jobId>.mp4`. Failures go to `jobs/today.failed.jsonl` for re-run.

## Graceful degradation

The pipeline runs end-to-end **before** you've installed deps or added keys:
- no `ELEVENLABS_API_KEY` → silent placeholder voice (lets you test timing/layout)
- no whisper → estimator spreads words across the audio by length
- no Remotion yet → writes `assets/cache/<jobId>.props.json` (voice + captions ready),
  tells you to `npm install`

## Layout

```
src/
  pipeline/
    variation.js   # THE anti-ban core: seeded unique skin per render
    voice.js       # ElevenLabs TTS -> single voice wav
    caption.js     # whisper word timing (+ estimator fallback)
  remotion/
    BrainrotVideo.jsx  # bg + bobbing chars + karaoke captions + pixel nudge
    Root.jsx, index.js
  content/
    scripts.js     # seed script templates (OpenSwarm use-case convos)
  cli/
    make-jobs.js   # combinatorial job generator (template x niche x money)
    render.js      # single job -> mp4
    batch.js       # jsonl -> N mp4s, bounded concurrency, failure capture
config/
  voices.json        # character -> ElevenLabs voice id
  script-prompt.txt  # LLM prompt to mint fresh scripts at scale
```

## Scaling past the renderer (NOT in this repo yet — the next build)

Making clips is solved here. Surviving distribution is the next layer:
- **Proxies:** one residential/4G proxy per account.
- **Warmup:** scroll/like for days before an account's first post.
- **Cadence:** stagger posting times (the `variation.upload.timeBucket` field seeds this).
- **IP hedge:** mix original characters (`hoodie-guy`, `gigachad`) with licensed
  lookalikes so a copyright wave can't kill the whole farm at once.

Ask and I'll build the posting/scheduler/proxy layer next.
