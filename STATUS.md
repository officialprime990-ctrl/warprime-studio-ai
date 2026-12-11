# STATUS — WarPrime Studio AI (updated 2026-12-12 00:00 WAT)

## Live
- App: https://warprime-studio-ai.vercel.app (Vercel project `warprime-studio-ai`, Hobby/free; auto-deploys on push to `main`)
- Repo: https://github.com/officialprime990-ctrl/warprime-studio-ai (public)
- Database: Supabase project `jnphcfxgziiznlohyyac` (free). Tables `studio_*`, RPC `studio_claim_film`, public bucket `studio-media`.
- **Cloud worker: GitHub Actions workflow `Render films (cloud worker)` (`.github/workflows/render.yml`)** — free, no PC needed.

## How one tap becomes a film (phone only)
Generate → Director writes 10 shots → film queued in Supabase → Vercel calls GitHub `workflow_dispatch` (`GH_DISPATCH_TOKEN`) → runner renders each shot on HF ZeroGPU Spaces with `HF_TOKEN` (account `officialprime9`) → FFmpeg edit → MP4 in Supabase → app plays it. Schedule fallback every 15 min.

Secrets in place (values never printed): GitHub Actions secrets `WORKER_TOKEN`, `HF_TOKEN`; Vercel env `GH_DISPATCH_TOKEN` (fine-grained, this repo only, Actions R/W, expires 2027-12-11).

## Verified end to end (2026-12-11, 23:42–23:49 WAT)
| piece | result |
|---|---|
| App → `workflow_dispatch` | ✅ `/api/generate` answered `cloud: {dispatched: true}`; run started within seconds |
| Real AI clips on the Action with HF_TOKEN | ✅ 3/3 shots by **Kandinsky 6.0 Lite (space:kandinsky6-lite)**, native audio, 75 s / 71 s / 72 s per clip |
| Final film | ✅ `test/real_ai_test.mp4` — 19.3 s, 720×1280, 24 fps, H.264 + AAC, burned subtitles, real motion (frame diff 16–30/255), Supabase `films/bc55aeea-…/final.mp4`. Whole run: ~5 min |
| Full 60-s film "Night trench raid, 1944: two brothers in the same platoon" | ⏳ queued as "The Wire Between Us" (film `b7dc748e-b0c7-4e55-bc9f-c1662f42c588`, 10 shots). Daily quota was already used by the test → paused, resumes automatically |

## Measured free capacity
- HF free ZeroGPU quota ≈ **5 GPU-min per 24 h** (after 3 clips: "135s requested vs. 86s left. Try again in 23:53:43").
- Per-clip reservations: Kandinsky 6 Lite 135 s, Wan 2.2 fast 105 s, LTX-2.3 112 s, LTX-2.5 224 s, Kandinsky 6 Pro 300 s.
- ⇒ **3 Kandinsky-Lite clips/day ≈ 20 s of film/day**; a 60-s film ≈ 4 days, unattended.
- When the quota is used up the worker marks the film "queued" with "resumes in about N h", records `quota_until` (shown by `/api/health`), and scheduled runs skip until then.

## To go faster (Prime's choice)
- HF PRO ($9/mo, 40 min/day ≈ 30 clips ≈ 3 films/day) — not bought.
- Own NVIDIA PC ≥16 GB or Kaggle (30 free GPU h/week) worker: no HF quota.
- Optional free `GEMINI_API_KEY` in Vercel for better screenplays.

## Known limits
- No user login: stories tied to the browser.
- Vercel Hobby is non-commercial.
- Test rows: story `893cb1a9-…` (owner `hark-test`, 3-shot test) kept so the film stays viewable.

## 2026-12-12 playback + quality fix
- Bug: final MP4s were H.264 High 4:4:4 (yuv444p), which most phones, WhatsApp, Safari and TVs refuse to play. Fixed: final encode is now H.264 High@4.2, yuv420p, CFR 24, AAC-LC 48k stereo, faststart.
- Quality: final pass upscales to 1080x1920 (1920x1080 landscape) with lanczos + light denoise + sharpen, CRF 17.
- Test film bc55aeea re-encoded and replaced in storage.
