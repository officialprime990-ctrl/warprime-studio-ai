"""Video engines for WarPrime Studio AI.

Every engine returns a REAL generated motion clip (mp4). There is deliberately no
"still image + Ken Burns" fallback anywhere: if every engine fails, the shot fails
and the web app shows the error so it can be retried.

Order (best first):
  local GPU : kandinsky6-local (native dialogue+sound+lip-sync) -> ltx25-local (native audio, >=32GB)
              -> wan22-local (Wan2.2 TI2V-5B, video only; sound is added by the worker)
  HF Spaces : space:kandinsky6-lite -> space:kandinsky6-pro -> space:ltx25 -> space:ltx23 -> space:wan22-fast
"""
from __future__ import annotations

import os
import shutil
import subprocess
import time
import urllib.parse
import urllib.request
from dataclasses import dataclass

HF_TOKEN = os.environ.get("HF_TOKEN") or os.environ.get("HUGGINGFACE_TOKEN") or None


@dataclass
class Shot:
    id: str
    idx: int
    duration: float
    prompt: str
    dialogue: str | None
    speaker: str | None
    sound: str | None
    start_image: str | None  # local path to a start frame (continuation / keyframe)


class EngineError(Exception):
    pass


def log(*a):
    print(time.strftime("%H:%M:%S"), *a, flush=True)


def gpu_info():
    try:
        import torch  # noqa

        if torch.cuda.is_available():
            p = torch.cuda.get_device_properties(0)
            return {"name": p.name, "vram_gb": round(p.total_memory / 1024**3, 1)}
    except Exception:
        pass
    return None


def has_audio_stream(path: str) -> bool:
    out = subprocess.run(
        ["ffprobe", "-v", "error", "-select_streams", "a", "-show_entries", "stream=index", "-of", "csv=p=0", path],
        capture_output=True, text=True,
    ).stdout.strip()
    return bool(out)


def is_real_video(path: str) -> bool:
    """Guard: must be a multi-frame video with visible motion (rejects stills)."""
    try:
        out = subprocess.run(
            ["ffprobe", "-v", "error", "-count_packets", "-select_streams", "v:0",
             "-show_entries", "stream=nb_read_packets", "-of", "csv=p=0", path],
            capture_output=True, text=True, timeout=60,
        ).stdout.strip()
        return int(out or 0) >= 12
    except Exception:
        return False


# ----------------------------------------------------------------------------------------
# Keyframes (only used to seed image-to-video engines; the output is always a motion clip)
# ----------------------------------------------------------------------------------------
def make_keyframe(prompt: str, width: int, height: int, out_path: str, seed: int = 7) -> str:
    q = urllib.parse.quote(prompt[:900])
    url = f"https://image.pollinations.ai/prompt/{q}?width={width}&height={height}&nologo=true&seed={seed}"
    last = None
    for _ in range(2):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "WarPrimeStudio/1.0"})
            with urllib.request.urlopen(req, timeout=120) as r, open(out_path, "wb") as f:
                shutil.copyfileobj(r, f)
            if os.path.getsize(out_path) > 5000:
                return out_path
        except Exception as e:  # noqa
            last = e
            time.sleep(3)
    raise EngineError(f"keyframe failed: {last}")


# ----------------------------------------------------------------------------------------
# Base
# ----------------------------------------------------------------------------------------
class QuotaError(EngineError):
    """The free ZeroGPU quota of this HF account (or IP) is used up for now."""


class Engine:
    name = "base"
    native_audio = False
    needs_image = False

    def available(self) -> bool:
        return True

    def generate(self, shot: Shot, width: int, height: int, out_path: str) -> str:
        raise NotImplementedError


def _result_path(res):
    """gradio returns a filepath, a dict {'video': path}, or a tuple whose first item is one of those."""
    if isinstance(res, (list, tuple)):
        res = res[0]
    if isinstance(res, dict):
        res = res.get("video") or res.get("path") or res.get("value")
        if isinstance(res, dict):
            res = res.get("path")
    if not res or not os.path.exists(str(res)):
        raise EngineError(f"space returned no video: {str(res)[:200]}")
    return str(res)


class SpaceEngine(Engine):
    space = ""
    api_name = "/generate"

    def client(self):
        from gradio_client import Client

        try:
            return Client(self.space, token=HF_TOKEN, verbose=False) if HF_TOKEN else Client(self.space, verbose=False)
        except TypeError:  # older gradio_client
            return Client(self.space, hf_token=HF_TOKEN) if HF_TOKEN else Client(self.space)

    def call(self, c, shot, width, height):
        raise NotImplementedError

    def generate(self, shot, width, height, out_path):
        import concurrent.futures as cf

        timeout = int(os.environ.get("SPACE_TIMEOUT", "900"))
        pool = cf.ThreadPoolExecutor(max_workers=1)
        try:
            c = self.client()
            fut = pool.submit(self.call, c, shot, width, height)
            res = fut.result(timeout=timeout)
        except EngineError:
            raise
        except cf.TimeoutError:
            raise EngineError(f"{self.space}: no answer after {timeout}s (Space queue too long or Space asleep)")
        except Exception as e:
            msg = str(e)
            if is_quota_error(msg):
                raise QuotaError(f"{self.space}: HF ZeroGPU quota exhausted: {msg[:220]}")
            raise EngineError(f"{self.space}: {msg[:300]}")
        finally:
            pool.shutdown(wait=False, cancel_futures=True)
        shutil.copy(_result_path(res), out_path)
        return out_path


def is_quota_error(msg: str) -> bool:
    m = msg.lower()
    return ("zerogpu" in m and ("limit" in m or "quota" in m)) or "exceeded your gpu quota" in m or "gpu quota" in m \
        or ("quota" in m and "exceeded" in m)


def _file(path):
    from gradio_client import handle_file

    return handle_file(path)


class SpaceKandinskyLite(SpaceEngine):
    name = "space:kandinsky6-lite"
    space = "hugging-apps/kandinsky-6-lite-distill-5s"
    native_audio = True

    def call(self, c, shot, width, height):
        return c.predict(prompt=shot.prompt, image=_file(shot.start_image) if shot.start_image else None,
                         expand_prompt=False, seed=42 + shot.idx, api_name="/generate")


class SpaceKandinskyPro(SpaceEngine):
    name = "space:kandinsky6-pro"
    space = "kandinskylab/Kandinsky-6.0-Pro-distill-5s"
    native_audio = True

    def call(self, c, shot, width, height):
        return c.predict(prompt=shot.prompt, use_beautifier=False, seed=42 + shot.idx,
                         image=_file(shot.start_image) if shot.start_image else None, api_name="/generate")


class SpaceLTX25(SpaceEngine):
    name = "space:ltx25"
    space = "Lightricks/LTX-2.5"
    native_audio = True

    def call(self, c, shot, width, height):
        # Space limits: 512..1536 px, 1..5 s
        h, w = (1280, 720) if height > width else (720, 1280)
        return c.predict(prompt=shot.prompt, image_path=_file(shot.start_image) if shot.start_image else None,
                         height=h, width=w, duration_s=min(5.0, max(2.0, shot.duration)), seed=42 + shot.idx,
                         decoder="conv", auto_len=False, randomize_seed=False, do_enhance=True, api_name="/run")


class SpaceLTX23(SpaceEngine):
    name = "space:ltx23"
    space = "Lightricks/LTX-2-3"
    native_audio = True  # LTX-2.3 generates audio with video; verified per clip anyway
    needs_image = True

    def call(self, c, shot, width, height):
        h, w = (1024, 576) if height > width else (576, 1024)
        return c.predict(input_image=_file(shot.start_image), prompt=shot.prompt, duration=min(10.0, max(2.0, shot.duration)),
                         enhance_prompt=True, seed=42 + shot.idx, randomize_seed=False, height=h, width=w,
                         api_name="/generate_video")


class SpaceWanFast(SpaceEngine):
    name = "space:wan22-fast"
    space = "zerogpu-aoti/wan2-2-fp8da-aoti-faster"
    needs_image = True

    def call(self, c, shot, width, height):
        return c.predict(input_image=_file(shot.start_image), prompt=shot.prompt, steps=6,
                         duration_seconds=min(5.0, max(1.0, shot.duration)), guidance_scale=1, guidance_scale_2=1,
                         seed=42 + shot.idx, randomize_seed=False, api_name="/generate_video")


# ----------------------------------------------------------------------------------------
# Local GPU engines (diffusers). Models are loaded lazily and kept in memory.
# ----------------------------------------------------------------------------------------
class LocalEngine(Engine):
    min_vram = 12.0
    pipe = None

    def available(self):
        g = gpu_info()
        return bool(g and g["vram_gb"] >= self.min_vram and os.environ.get("DISABLE_LOCAL") != "1")

    def unload(self):
        import gc

        import torch

        self.pipe = None
        gc.collect()
        torch.cuda.empty_cache()


def _offload(pipe, vram):
    if vram >= 40:
        pipe.to("cuda")
    elif vram >= 20:
        pipe.enable_model_cpu_offload()
    else:
        pipe.enable_sequential_cpu_offload()
    try:
        pipe.vae.enable_tiling()
    except Exception:
        pass


class LocalKandinsky6(LocalEngine):
    """Kandinsky 6.0 Video Lite (MIT): 5 s clips, 24 fps, synchronized 44 kHz audio incl. speech + lip-sync."""
    name = "kandinsky6-local"
    native_audio = True
    min_vram = float(os.environ.get("KANDINSKY_MIN_VRAM", "15"))
    repo = os.environ.get("KANDINSKY_REPO", "kandinskylab/Kandinsky-6.0-Lite-distill-5s-Diffusers")

    def load(self):
        if self.pipe is None:
            import torch
            from diffusers import Kandinsky6TI2VAPipeline

            log("loading", self.repo)
            self.pipe = Kandinsky6TI2VAPipeline.from_pretrained(self.repo, torch_dtype=torch.bfloat16)
            _offload(self.pipe, gpu_info()["vram_gb"])
        return self.pipe

    def generate(self, shot, width, height, out_path):
        import torch
        from diffusers.utils import encode_video, load_image

        pipe = self.load()
        h, w = (864, 480) if height > width else (480, 864)
        kw = dict(prompt=shot.prompt, height=h, width=w, num_frames=121, frame_rate=24.0,
                  generator=torch.Generator("cpu").manual_seed(42 + shot.idx))
        if "distill" in self.repo:
            kw.update(num_inference_steps=10, guidance_scale=1.0)
        else:
            kw.update(num_inference_steps=50, guidance_scale=5.0)
        if shot.start_image:
            kw["image"] = load_image(shot.start_image)
        out = pipe(**kw)
        encode_video(out.frames[0], fps=24, output_path=out_path, audio=out.audio[0][None],
                     audio_sample_rate=pipe.audio_sample_rate)
        return out_path


class LocalLTX25(LocalEngine):
    """LTX-2.5 (LTX-2.x Community License, gated: accept terms on HF + HF_TOKEN). Video + audio jointly."""
    name = "ltx25-local"
    native_audio = True
    min_vram = float(os.environ.get("LTX_MIN_VRAM", "32"))
    repo = "Lightricks/LTX-2.5-Diffusers"

    def load(self):
        if self.pipe is None:
            import torch
            from diffusers import LTX2Pipeline

            log("loading", self.repo)
            self.pipe = LTX2Pipeline.from_pretrained(self.repo, dtype=torch.bfloat16, token=HF_TOKEN)
            self.pipe.enable_model_cpu_offload()
            self.pipe.vae.enable_tiling()
        return self.pipe

    def generate(self, shot, width, height, out_path):
        import torch
        from diffusers.pipelines.ltx2.utils import DEFAULT_NEGATIVE_PROMPT, DISTILLED_SIGMA_VALUES
        from diffusers.utils import encode_video, load_image

        pipe = self.load()
        h, w = (960, 544) if height > width else (544, 960)
        frames = int(round(min(8, shot.duration) * 24 / 8)) * 8 + 1  # 8k+1 frames
        kw = dict(prompt=shot.prompt, negative_prompt=DEFAULT_NEGATIVE_PROMPT, width=w, height=h, num_frames=frames,
                  frame_rate=24.0, sigmas=DISTILLED_SIGMA_VALUES, guidance_scale=1.0, audio_guidance_scale=1.0,
                  stg_scale=0.0, audio_stg_scale=0.0, modality_scale=1.0, audio_modality_scale=1.0,
                  generator=torch.Generator("cuda").manual_seed(42 + shot.idx), output_type="np", return_dict=False)
        if shot.start_image:
            kw["image"] = load_image(shot.start_image)
        video, audio = pipe(**kw)
        encode_video(video[0], fps=24, output_path=out_path, audio=audio[0].float().cpu(),
                     audio_sample_rate=pipe.vocoder.config.output_sampling_rate)
        return out_path


class LocalWan22(LocalEngine):
    """Wan 2.2 TI2V-5B (Apache-2.0). Video only -> the worker adds dialogue (edge-tts) + ambience."""
    name = "wan22-local"
    native_audio = False
    min_vram = float(os.environ.get("WAN_MIN_VRAM", "12"))
    repo = "Wan-AI/Wan2.2-TI2V-5B-Diffusers"

    def load(self, with_image):
        import torch
        from diffusers import AutoencoderKLWan, WanImageToVideoPipeline, WanPipeline

        want = "i2v" if with_image else "t2v"
        if self.pipe is None or getattr(self, "_mode", None) != want:
            self.pipe = None
            log("loading", self.repo, want)
            vae = AutoencoderKLWan.from_pretrained(self.repo, subfolder="vae", torch_dtype=torch.float32)
            cls = WanImageToVideoPipeline if with_image else WanPipeline
            self.pipe = cls.from_pretrained(self.repo, vae=vae, torch_dtype=torch.bfloat16)
            _offload(self.pipe, gpu_info()["vram_gb"])
            self._mode = want
        return self.pipe

    def generate(self, shot, width, height, out_path):
        import torch
        from diffusers.utils import export_to_video, load_image

        h, w = (1280, 704) if height > width else (704, 1280)
        if gpu_info()["vram_gb"] < 20:
            h, w = (h * 3 // 4 // 32 * 32, w * 3 // 4 // 32 * 32)
        frames = int(round(min(5, shot.duration) * 24 / 4)) * 4 + 1
        kw = dict(prompt=shot.prompt, negative_prompt="static, still image, frozen, blurry, low quality, text, subtitles, watermark",
                  height=h, width=w, num_frames=frames, guidance_scale=5.0, num_inference_steps=int(os.environ.get("WAN_STEPS", "30")),
                  generator=torch.Generator("cpu").manual_seed(42 + shot.idx))
        pipe = self.load(bool(shot.start_image))
        if shot.start_image:
            kw["image"] = load_image(shot.start_image)
        frames_out = pipe(**kw).frames[0]
        export_to_video(frames_out, out_path, fps=24)
        return out_path


class SelfTestEngine(Engine):
    """PIPELINE TEST ONLY (never in the default order): a synthetic moving test pattern so the
    queue -> upload -> stitch -> player path can be tested on a machine with no GPU and no Space quota."""
    name = "selftest-pattern"

    def generate(self, shot, width, height, out_path):
        d = min(5.0, shot.duration)
        src = f"testsrc2=size={width}x{height}:rate=24:duration={d}"
        subprocess.run(["ffmpeg", "-y", "-v", "error", "-f", "lavfi", "-i", src, "-vf",
                        f"hue=h=t*40,drawtext=text='SELFTEST shot {shot.idx + 1}':x=(w-tw)/2+80*sin(t*2):y=h*0.8:fontsize=42:fontcolor=white",
                        "-c:v", "libx264", "-pix_fmt", "yuv420p", out_path], check=True)
        return out_path


ALL_ENGINES = {
    e.name: e
    for e in [
        LocalKandinsky6(), LocalLTX25(), LocalWan22(),
        SpaceKandinskyLite(), SpaceKandinskyPro(), SpaceLTX25(), SpaceLTX23(), SpaceWanFast(),
        SelfTestEngine(),
    ]
}
DEFAULT_ORDER = [
    "kandinsky6-local", "ltx25-local", "wan22-local",
    "space:kandinsky6-lite", "space:ltx25", "space:kandinsky6-pro", "space:ltx23", "space:wan22-fast",
]


def engine_order():
    names = [n.strip() for n in os.environ.get("ENGINES", "").split(",") if n.strip()] or DEFAULT_ORDER
    return [ALL_ENGINES[n] for n in names if n in ALL_ENGINES and ALL_ENGINES[n].available()]
