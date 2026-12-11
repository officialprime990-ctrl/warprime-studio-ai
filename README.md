# 🎬 WarPrime Studio AI

**One click → a 60-second movie that is actually acted:** real generated video clips with motion, acting, camera moves and sound (native dialogue + lip-sync where the engine supports it). Not a slideshow, not stills with narration. Press **Next 60s** and the story continues from the last frame.

- Live app: https://warprime-studio-ai.vercel.app
- Code: https://github.com/officialprime990-ctrl/warprime-studio-ai
- By WarPrime Media & Films

## How it works

```
 Browser (Next.js on Vercel)                Supabase                     Worker (free GitHub Actions runner, or Colab / Kaggle / your NVIDIA PC)
 ───────────────────────────               ─────────                    ─────────────────────────────────────────────
 idea + 9:16/16:9 + genre  ──► Director ──► studio_stories               polls /api/worker/claim
                                (LLM)       studio_films  (queued) ◄──── renders each shot with the engine router
 live progress per shot  ◄───────────────── studio_shots (status,engine) uploads clips + final MP4 to bucket studio-media
 player + download + Next 60s               storage: studio-media        stitches with FFmpeg, saves last frame
```

1. **Director** (`lib/director.js`) writes a screenplay: title, logline, visual style, a **character bible** (fixed look + voice for each character, pasted into every shot prompt so faces/uniforms stay consistent), and **10 shots × ~6 s = 60 s**, each with shot type, camera move, acting, a short spoken line and sound design.
   LLM order: `GEMINI_API_KEY` → `GROQ_API_KEY` → keyless Pollinations. If the server's free quota is busy, the browser asks Pollinations itself and posts the draft back.
2. **Queue** in Supabase (`supabase/schema.sql`): `studio_stories`, `studio_films`, `studio_shots`, `studio_workers`; `studio_claim_film()` hands each film to exactly one worker.
3. **Worker** (`worker/worker.py` + `worker/engines.py`) renders every shot with the first engine that works, in this order:

| # | Engine | Where | Sound |
|---|--------|-------|-------|
| 1 | `kandinsky6-local` — Kandinsky 6.0 Video Lite distill (`kandinskylab/Kandinsky-6.0-Lite-distill-5s-Diffusers`, MIT) | your GPU ≥15 GB | native dialogue + SFX + lip-sync |
| 2 | `ltx25-local` — LTX-2.5 (`Lightricks/LTX-2.5-Diffusers`, gated, LTX-2.x Community License) | GPU ≥32 GB | native audio |
| 3 | `wan22-local` — Wan 2.2 TI2V-5B (`Wan-AI/Wan2.2-TI2V-5B-Diffusers`, Apache-2.0) | GPU ≥12 GB | added by worker |
| 4 | `space:kandinsky6-lite` — HF Space `hugging-apps/kandinsky-6-lite-distill-5s` | free ZeroGPU | native |
| 5 | `space:ltx25` — HF Space `Lightricks/LTX-2.5` | free ZeroGPU | native |
| 6 | `space:kandinsky6-pro` — HF Space `kandinskylab/Kandinsky-6.0-Pro-distill-5s` | free ZeroGPU | native |
| 7 | `space:ltx23` — HF Space `Lightricks/LTX-2-3` (image→video, keyframe from Pollinations) | free ZeroGPU | native |
| 8 | `space:wan22-fast` — HF Space `zerogpu-aoti/wan2-2-fp8da-aoti-faster` (image→video) | free ZeroGPU | added by worker |

   - A failed engine is recorded on the shot (`engines_tried`) and the next one is tried; the web app shows which engine made each shot.
   - Clips with no audio get **edge-tts dialogue** (voice picked from the character bible, e.g. Nigerian/British/American) + procedural war ambience (rumble, wind, artillery booms, gunfire) — the video itself is always a generated motion clip. There is **no still-image fallback**: a clip with fewer than 12 frames is rejected.
   - Editing: every shot is conformed to 720×1280 (9:16) or 1280×720 (16:9) at 24 fps, dissolved together (0.25 s), optional burned subtitles from the dialogue, loudness-normalised to −14 LUFS, uploaded; the last frame is saved and used as the first frame of **Next 60s**.

## Free cloud worker (no PC needed) — default

`.github/workflows/render.yml` turns a free GitHub-hosted runner into the render worker:

1. You tap **Generate 60s Movie** on your phone → the Vercel API queues the film and immediately calls GitHub `workflow_dispatch` (env `GH_DISPATCH_TOKEN`, a fine-grained token limited to this repo with *Actions: read & write*).
2. The runner (Ubuntu CPU, FFmpeg) runs `worker/worker.py --exit-when-empty --max-minutes 310`: claims queued films, renders every shot on the Hugging Face ZeroGPU Spaces **with the account's `HF_TOKEN`**, adds sound where needed, stitches, uploads the MP4 to Supabase, and exits when the queue is empty.
3. Fallback: the same workflow runs every 15 min and exits in seconds when nothing is queued (or while the HF quota is known to be used up).

Repo → Settings → Secrets and variables → Actions: secrets `WORKER_TOKEN`, `HF_TOKEN` (already set). Optional variables: `APP_URL`, `ENGINES`.
Vercel env: `GH_DISPATCH_TOKEN` (already set). Public repo → Actions minutes are free.

**Daily capacity (measured 2026-12-11, free HF account `officialprime9`):** the free ZeroGPU quota is about **5 GPU-minutes per 24 h**. Kandinsky 6 Lite reserves 135 s per clip and actually uses ~70–75 s, so the free account renders **3 clips (~20 s of film) per day**; a 10-shot 60-s film takes ~4 days and finishes by itself (the worker pauses, shows "resumes in about N h", and continues when the quota resets ~24 h after first use). HF PRO ($9/mo) gives 40 min/day ≈ 30 clips/day ≈ 3 films/day — only if Prime chooses to pay; nothing here pays.

## Run the GPU worker

You need two values: `APP_URL=https://warprime-studio-ai.vercel.app` and the `WORKER_TOKEN` (kept privately by Prime, not in this repo). Optional but strongly recommended: a free Hugging Face **read** token `HF_TOKEN` (huggingface.co/settings/tokens).

### Google Colab (free T4)
1. Open https://colab.research.google.com/github/officialprime990-ctrl/warprime-studio-ai/blob/main/notebooks/WarPrime_Studio_Worker_Colab.ipynb
2. Runtime → Change runtime type → **T4 GPU**.
3. 🔑 Secrets: add `WORKER_TOKEN` (and `HF_TOKEN`), enable notebook access.
4. Runtime → **Run all**. Keep the tab open. The app header turns green: "GPU worker online".
   Colab free has too little RAM for Kandinsky 6 / LTX-2.5 locally, so it renders through the HF Spaces (real video + native sound). With Colab Pro (L4/A100) uncomment the local-engine cell.

### Kaggle (free 30 GPU h/week)
1. Kaggle → Create → Notebook → File → Import → `notebooks/WarPrime_Studio_Worker_Kaggle.ipynb`.
2. Settings: **Accelerator GPU T4 x2** (or P100), **Internet on** (phone-verified account).
3. Add-ons → Secrets: `WORKER_TOKEN`, `HF_TOKEN`. Run all.
   Spaces first, then experimental local Kandinsky 6 Lite with CPU offload when Space quota runs out (slow on T4/P100).

### Your own NVIDIA PC (best quality, no quotas)
Windows or Linux, NVIDIA GPU with ≥16 GB VRAM recommended (RTX 4060 Ti 16GB / 3090 / 4090 / 5090), 32 GB system RAM, ~60 GB free disk.
```bash
git clone https://github.com/officialprime990-ctrl/warprime-studio-ai
cd warprime-studio-ai/worker
python -m venv .venv && . .venv/bin/activate          # Windows: .venv\Scripts\activate
pip install torch --index-url https://download.pytorch.org/whl/cu128   # match your CUDA
pip install -r requirements-gpu.txt
# install FFmpeg (Windows: winget install Gyan.FFmpeg ; Ubuntu: sudo apt install ffmpeg)
export APP_URL=https://warprime-studio-ai.vercel.app WORKER_TOKEN=... HF_TOKEN=...   # Windows: set APP_URL=... etc.
python worker.py
```
First run downloads Kandinsky 6.0 Lite (~27 GB). Measured by others: ~3 min per 5-s clip with sound on a 16 GB RTX 5080; faster on 24 GB+. A 60-s film = 10 shots.
For LTX-2.5 (≥32 GB VRAM, e.g. RTX 5090): accept the license at huggingface.co/Lightricks/LTX-2.5-Diffusers with your HF account and set `HF_TOKEN`.

### Worker options (env)
| var | effect |
|-----|--------|
| `ENGINES` | force an order, e.g. `kandinsky6-local,space:ltx25` |
| `HF_TOKEN` | more free ZeroGPU time on Spaces; needed for gated LTX-2.5 weights |
| `KANDINSKY_REPO` | e.g. `kandinskylab/Kandinsky-6.0-Pro-distill-5s-Diffusers` (29B, needs ~58 GB system RAM at the 16 GB preset) |
| `KANDINSKY_MIN_VRAM`, `WAN_MIN_VRAM`, `LTX_MIN_VRAM` | lower/raise the VRAM gate per local engine |
| `WAN_STEPS` | Wan denoising steps (default 30) |
| `WORKER_ID`, `POLL_SECONDS`, `WORKER_OUT` | name shown in the app, poll interval, local output folder |
| `--once` | render one film and exit |
| `--exit-when-empty`, `--max-minutes N` | cloud-runner mode: stop when the queue is empty / before the time limit (film is handed back to the queue) |
| `SPACE_TIMEOUT` | seconds to wait for one Space call (default 900) |
| `WORKER_STATS` | jsonl file with one line per engine attempt (engine, seconds, quota) |

## Web app setup (already done for the live app)
Vercel env vars: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `WORKER_TOKEN`; optional `GEMINI_API_KEY` (+`GEMINI_MODEL`), `GROQ_API_KEY` (+`GROQ_MODEL`). Run `supabase/schema.sql` once in the Supabase SQL editor. `npm install && npm run build`.
Test the Director alone: `node scripts/test-director.mjs "your idea"`.

## Limits
- Free ZeroGPU quota on HF Spaces: ~5 GPU-min / 24 h per free account = 3 Kandinsky clips a day (measured); a 60-s film needs 10 clips. Your own GPU has no quota.
- All open models make ≤5-s clips; shots are 5–6 s (up to 30% gentle slow-motion to fill, never a freeze-frame).
- Character consistency comes from the fixed character bible + the continuation frame; it is good, not perfect.
- Stories are tied to the browser (no login yet).
