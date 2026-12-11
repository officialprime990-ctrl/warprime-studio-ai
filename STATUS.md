# STATUS — WarPrime Studio AI MVP (2026-12-11)

## Live
- App: https://warprime-studio-ai.vercel.app (Vercel project `warprime-studio-ai`, team officialprime990-6269, Hobby/free; auto-deploys on push to `main`)
- Repo: https://github.com/officialprime990-ctrl/warprime-studio-ai (public)
- Database: Supabase project `jnphcfxgziiznlohyyac` ("officialprime990-ctrl's Project", free). Tables `studio_stories`, `studio_films`, `studio_shots`, `studio_workers`, RPC `studio_claim_film`, public bucket `studio-media`.
  A new project "warprime-studio-ai" could not be created: the free org already has its 2 active projects (Supabase `free_project_limit`). Everything is prefixed `studio_` so it sits safely beside the existing `wp_*` tables.

## Verified end to end (2026-12-11, 21:40–22:00 WAT)
| piece | result |
|---|---|
| Next.js build + Vercel deploy | ✅ READY, `/api/health` ok |
| Director on Vercel (keyless Pollinations) | ✅ "Before First Light" — 10 shots, 60.0 s, 2-character bible, dialogue on most shots (sample: `test/director_output.json`) |
| Supabase queue (story → film → shots, claim RPC, status updates) | ✅ |
| Worker engine router + fallback + per-shot `engines_tried` | ✅ tried all 5 Space engines in order, each error recorded (`test/worker_real_engines.log`) |
| Real AI clips from HF Spaces in the sandbox | ❌ blocked: every ZeroGPU Space answered "You have exceeded your ZeroGPU runs limit. Authenticate with a Hugging Face token" (sandbox shared IP, no HF token). 2 attempts, then stopped as instructed |
| Signed upload → storage, conform, TTS voice + ambience on silent clips, dissolves, burned subtitles, loudnorm −14 LUFS, last-frame save, film `done` | ✅ with the explicit `selftest-pattern` engine (synthetic moving test card, never in the default order): `test/pipeline_selftest_3shots.mp4` (3 shots, 17.6 s, 720×1280, voice + ambience + subtitles) — this is a pipeline test, NOT an AI movie |
| Local GPU engines (Kandinsky 6 / LTX-2.5 / Wan 2.2) | ⚠️ code written to the official diffusers APIs (Kandinsky6TI2VAPipeline, LTX2Pipeline, WanPipeline/WanImageToVideoPipeline) but not executed — sandbox has no GPU |

Test rows were deleted afterwards so the queue is empty.

## To get the first real movie
1. Free Hugging Face account + read token (needs Prime's OK to create the account) → put it in Colab/Kaggle secrets as `HF_TOKEN`.
2. Start the Colab notebook (or the PC worker). Press "Generate 60s Movie" in the app.

## Optional upgrades
- `GEMINI_API_KEY` (free, aistudio.google.com) in Vercel → better, faster screenplays, no Pollinations 1-reply/45-s limit.
- `GROQ_API_KEY` (free) → second fallback.

## Known limits / next ideas
- HF ZeroGPU free quota covers only a few clips/day per account; a PC GPU (≥16 GB) removes the limit.
- No user login: stories are tied to the browser (localStorage id).
- Vercel Hobby is non-commercial; move to another host before selling access.
