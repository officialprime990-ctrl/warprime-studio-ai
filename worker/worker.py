#!/usr/bin/env python3
"""WarPrime Studio AI — GPU worker.

Polls the web app for queued films, renders every shot as a real AI video clip (engine router
with fallback), adds sound where an engine has none, edits the shots into a ~60 s film with
FFmpeg, uploads it, and saves the last frame so "Next 60s" continues from it.

Env:
  APP_URL        e.g. https://warprime-studio-ai.vercel.app   (required)
  WORKER_TOKEN   shared secret from the app owner                (required)
  HF_TOKEN       optional, free Hugging Face read token: much more ZeroGPU quota for Spaces,
                 and required for the gated LTX-2.5 local weights
  ENGINES        optional comma list to force an engine order (see engines.DEFAULT_ORDER)
  WORKER_ID      optional name shown in the app
Usage:
  python worker.py            # loop forever
  python worker.py --once     # render one queued film then exit
"""
from __future__ import annotations

import argparse
import asyncio
import json
import os
import platform
import random
import socket
import subprocess
import sys
import tempfile
import time
import traceback
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from engines import EngineError, QuotaError, Shot, engine_order, gpu_info, has_audio_stream, is_real_video, log, make_keyframe  # noqa: E402

APP_URL = (os.environ.get("APP_URL") or "").rstrip("/")
TOKEN = os.environ.get("WORKER_TOKEN") or ""
WORKER_ID = os.environ.get("WORKER_ID") or f"{socket.gethostname()[:20]}-{platform.system().lower()}"
POLL = int(os.environ.get("POLL_SECONDS", "15"))
OUT = os.environ.get("WORKER_OUT", os.path.join(os.path.dirname(os.path.abspath(__file__)), "out"))
FPS = 24
XFADE = 0.25  # seconds of dissolve between shots (most cuts read as hard cuts at this length)
INFO = {}
DEADLINE = None  # set by --max-minutes (cloud runners have a time limit)
STATS = os.environ.get("WORKER_STATS")  # optional jsonl file: one line per shot attempt (engine, seconds)
QUOTA_MSG = "Waiting for free Hugging Face GPU quota (it refills over the day). Rendering resumes automatically."


def quota_wait_seconds(errors):
    """Largest 'Try again in HH:MM:SS' found in ZeroGPU quota errors (0 if none)."""
    import re
    best = 0
    for m in errors:
        for h, mi, se in re.findall(r"[Tt]ry again in (\d+):(\d+):(\d+)", m or ""):
            best = max(best, int(h) * 3600 + int(mi) * 60 + int(se))
    return best


class Pause(Exception):
    """Stop rendering for now and put the film back in the queue (quota used up / runner time up)."""


def stat(**kw):
    if STATS:
        with open(STATS, "a") as f:
            f.write(json.dumps({"t": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), **kw}) + "\n")


# ---------------------------------------------------------------- API
def api(path, body):
    req = urllib.request.Request(
        APP_URL + path, data=json.dumps(body).encode(), method="POST",
        headers={"content-type": "application/json", "x-worker-token": TOKEN, "user-agent": "WarPrimeWorker/1.0"},
    )
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.loads(r.read().decode())


def upload(local_path, remote_path, content_type):
    s = api("/api/worker/sign-upload", {"path": remote_path})
    with open(local_path, "rb") as f:
        data = f.read()
    req = urllib.request.Request(s["signedUrl"], data=data, method="PUT",
                                 headers={"content-type": content_type, "x-upsert": "true"})
    with urllib.request.urlopen(req, timeout=600) as r:
        r.read()
    return s["publicUrl"]


def download(url, path):
    req = urllib.request.Request(url, headers={"User-Agent": "WarPrimeWorker/1.0"})
    with urllib.request.urlopen(req, timeout=120) as r, open(path, "wb") as f:
        f.write(r.read())
    return path


def worker_info():
    g = gpu_info()
    return {"gpu": f"{g['name']} {g['vram_gb']}GB" if g else "cpu", "engines": [e.name for e in engine_order()],
            "hf_token": bool(os.environ.get("HF_TOKEN"))}


# ---------------------------------------------------------------- ffmpeg helpers
def ff(*args):
    cmd = ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", *args]
    p = subprocess.run(cmd, capture_output=True, text=True)
    if p.returncode != 0:
        raise RuntimeError("ffmpeg failed: " + p.stderr[-800:])


def probe_duration(path):
    out = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", path],
                         capture_output=True, text=True).stdout.strip()
    return float(out or 0)


def target_size(aspect):
    return (720, 1280) if aspect == "9:16" else (1280, 720)


VOICES = {
    "nigerian_m": "en-NG-AbeoNeural", "nigerian_f": "en-NG-EzinneNeural",
    "british_m": "en-GB-RyanNeural", "british_f": "en-GB-SoniaNeural",
    "american_m": "en-US-GuyNeural", "american_f": "en-US-JennyNeural",
    "german_m": "de-DE-ConradNeural", "japanese_m": "ja-JP-KeitaNeural", "russian_m": "ru-RU-DmitryNeural",
    "french_m": "fr-FR-HenriNeural",
}


def pick_voice(desc: str | None):
    d = (desc or "").lower()
    female = any(w in d for w in ["female", "woman", "girl", "nurse", "her "])
    for key in ["nigerian", "british", "german", "japanese", "russian", "french"]:
        if key in d:
            return VOICES.get(f"{key}_{'f' if female else 'm'}") or VOICES[f"{key}_m"]
    return VOICES["american_f" if female else "american_m"]


def tts(text, voice, out_mp3):
    """Free Microsoft Edge neural voices. Retries without proxy env vars (some proxies break aiohttp)."""
    import edge_tts

    async def go():
        await edge_tts.Communicate(text, voice, rate="-5%").save(out_mp3)

    try:
        asyncio.run(go())
    except Exception:
        env = {k: v for k, v in os.environ.items() if "proxy" not in k.lower()}
        code = ("import asyncio,edge_tts,sys;asyncio.run(edge_tts.Communicate(sys.argv[1],sys.argv[2],rate='-5%').save(sys.argv[3]))")
        subprocess.run([sys.executable, "-c", code, text, voice, out_mp3], env=env, check=True, timeout=90)
    return out_mp3


def ambience_filter(sound: str | None, dur: float):
    """Procedural war ambience (no copyrighted samples): low rumble + wind, with booms/gunfire hints."""
    s = (sound or "").lower()
    parts = [f"anoisesrc=d={dur}:c=brown:a=0.35,lowpass=f=380,volume=0.9[rum]",
             f"anoisesrc=d={dur}:c=pink:a=0.08,highpass=f=300,lowpass=f=2500,volume=0.5[wind]"]
    mix = ["[rum]", "[wind]"]
    if any(w in s for w in ["artillery", "explos", "shell", "bomb", "blast", "boom", "mortar", "cannon"]):
        parts.append(f"aevalsrc='0.9*sin(2*PI*48*t)*exp(-6*mod(t,{max(1.6, dur / 2.2):.2f}))':d={dur}:s=48000,lowpass=f=160[boom]")
        mix.append("[boom]")
    if any(w in s for w in ["gunfire", "rifle", "machine gun", "shots", "firing"]):
        parts.append(f"anoisesrc=d={dur}:c=white:a=0.5,highpass=f=900,volume='if(lt(mod(t,0.37),0.03),1.4,0)':eval=frame[gun]")
        mix.append("[gun]")
    graph = ";".join(parts) + ";" + "".join(mix) + f"amix=inputs={len(mix)}:normalize=0,volume=0.55,aformat=sample_rates=48000:channel_layouts=stereo[amb]"
    return graph


def add_sound(clip, shot: Shot, voice_desc, workdir, dur):
    """For engines with no native audio: ambience + TTS dialogue so the shot still plays like a film."""
    out = os.path.join(workdir, f"snd_{shot.idx}.mp4")
    amb = ambience_filter(shot.sound, dur)
    if shot.dialogue:
        try:
            mp3 = tts(shot.dialogue, pick_voice(voice_desc), os.path.join(workdir, f"tts_{shot.idx}.mp3"))
            graph = amb + f";[1:a]adelay=350|350,aformat=sample_rates=48000:channel_layouts=stereo,volume=1.6[vo];[amb][vo]amix=inputs=2:normalize=0[a]"
            ff("-i", clip, "-i", mp3, "-filter_complex", graph, "-map", "0:v", "-map", "[a]", "-t", f"{dur}",
               "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", out)
            return out
        except Exception as e:
            log("tts failed, ambience only:", e)
    ff("-i", clip, "-filter_complex", amb.replace("[amb]", "[a]"), "-map", "0:v", "-map", "[a]", "-t", f"{dur}",
       "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", out)
    return out


def conform(src, dst, w, h, want):
    """Scale/crop to the film frame, 24 fps, and fit the shot length (gentle slow-down, never a freeze)."""
    have = probe_duration(src) or want
    factor = 1.0
    if have < want:
        factor = min(want / have, 1.3)  # at most 30% slow-motion; shorter shots just stay shorter
    vf = (f"setpts={factor:.4f}*PTS,scale={w}:{h}:force_original_aspect_ratio=increase,crop={w}:{h},"
          f"fps={FPS},format=yuv420p,setsar=1")
    if has_audio_stream(src):
        af = f"atempo={1 / factor:.4f},aformat=sample_rates=48000:channel_layouts=stereo" if factor != 1 else "aformat=sample_rates=48000:channel_layouts=stereo"
        ff("-i", src, "-vf", vf, "-af", af, "-t", f"{want}", "-c:v", "libx264", "-preset", "veryfast", "-crf", "18",
           "-c:a", "aac", "-b:a", "192k", dst)
    else:
        ff("-i", src, "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo", "-vf", vf, "-map", "0:v", "-map", "1:a",
           "-t", f"{min(want, have * factor)}", "-shortest", "-c:v", "libx264", "-preset", "veryfast", "-crf", "18",
           "-c:a", "aac", dst)
    return dst


def srt_time(t):
    ms = int(round(t * 1000))
    return f"{ms // 3600000:02}:{ms // 60000 % 60:02}:{ms // 1000 % 60:02},{ms % 1000:03}"


def stitch(clips, out_path, workdir, subs=None, aspect="9:16"):
    """Dissolve-chain the shots, then loudness-normalise to -14 LUFS (YouTube/TikTok level)."""
    durs = [probe_duration(c) for c in clips]
    inputs = []
    for c in clips:
        inputs += ["-i", c]
    if len(clips) == 1:
        fc = "[0:v]format=yuv420p[v];[0:a]anull[a]"
    else:
        v_parts, a_parts, offset = [], [], 0.0
        prev_v, prev_a = "[0:v]", "[0:a]"
        for i in range(1, len(clips)):
            offset += durs[i - 1] - XFADE
            v_parts.append(f"{prev_v}[{i}:v]xfade=transition=fade:duration={XFADE}:offset={offset:.3f}[v{i}]")
            a_parts.append(f"{prev_a}[{i}:a]acrossfade=d={XFADE}[a{i}]")
            prev_v, prev_a = f"[v{i}]", f"[a{i}]"
        fc = ";".join(v_parts + a_parts) + f";{prev_v}format=yuv420p[v];{prev_a}anull[a]"
    raw = os.path.join(workdir, "edit_raw.mp4")
    ff(*inputs, "-filter_complex", fc, "-map", "[v]", "-map", "[a]", "-c:v", "libx264", "-preset", "medium",
       "-crf", "16", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k", raw)
    # Quality pass: upscale to 1080p class (lanczos), light denoise + sharpen. Then force a universally playable
    # stream: H.264 High@4.2, yuv420p 8-bit, CFR 24, AAC-LC 48k stereo, moov at front (phones, WhatsApp, browsers, TVs).
    up_w, up_h = (1080, 1920) if aspect == "9:16" else (1920, 1080)
    vf = (f"scale={up_w}:{up_h}:flags=lanczos,hqdn3d=1.2:1.2:3:3,unsharp=5:5:0.6:5:5:0.0,"
          f"fps={FPS},setsar=1,format=yuv420p")
    if subs:
        srt = os.path.join(workdir, "subs.srt")
        with open(srt, "w", encoding="utf-8") as f:
            for n, (a, b, text) in enumerate(subs, 1):
                f.write(f"{n}\n{srt_time(a)} --> {srt_time(b)}\n{text}\n\n")
        size = 13 if aspect == "9:16" else 18  # libass scales with frame height
        vf += (f",subtitles={srt}:force_style='Fontname=DejaVu Sans,Fontsize={size},PrimaryColour=&H00FFFFFF,"
              f"OutlineColour=&H00000000,BorderStyle=1,Outline=2,Shadow=0,MarginV=60'")
    ff("-i", raw, "-vf", vf, "-af", "loudnorm=I=-14:TP=-1.5:LRA=11", "-ar", "48000", "-ac", "2",
       "-c:v", "libx264", "-preset", "slow", "-crf", "17", "-profile:v", "high", "-level:v", "4.2",
       "-pix_fmt", "yuv420p", "-maxrate", "14M", "-bufsize", "28M", "-g", "48", "-r", str(FPS),
       "-c:a", "aac", "-profile:a", "aac_low", "-b:a", "192k", "-movflags", "+faststart", "-tag:v", "avc1", out_path)
    return out_path, durs


# ---------------------------------------------------------------- render one film
def render_film(job):
    film, shots, story = job["film"], job["shots"], job["story"]
    aspect = story.get("aspect", "9:16")
    W, H = target_size(aspect)
    sp = film.get("screenplay") or {}
    chars = {c.get("name", "").lower(): c for c in sp.get("characters", [])}
    fid = film["id"]
    workdir = tempfile.mkdtemp(prefix=f"wp_{fid[:8]}_", dir=OUT)
    log(f"=== film {fid} '{film.get('title')}' part {film.get('part')} · {len(shots)} shots · {aspect}")

    start_img = None
    if film.get("start_image_url"):
        try:
            start_img = download(film["start_image_url"], os.path.join(workdir, "start.jpg"))
        except Exception as e:
            log("could not fetch start frame:", e)

    conformed = []
    for s in shots:
        shot = Shot(id=s["id"], idx=s["idx"], duration=float(s["duration"]), prompt=s["prompt"],
                    dialogue=s.get("dialogue"), speaker=s.get("speaker"), sound=s.get("sound"),
                    start_image=start_img if s["idx"] == 0 else None)
        local_clip = os.path.join(workdir, f"shot_{s['idx']:02}.mp4")
        if s["status"] == "done" and s.get("clip_url"):
            download(s["clip_url"], local_clip)
            conformed.append(local_clip)
            continue
        if DEADLINE and time.time() > DEADLINE - 12 * 60:
            raise Pause("runner time almost up; film handed to the next run")
        api("/api/worker/shot", {"shot_id": s["id"], "patch": {"status": "rendering", "error": None}})
        tried, ok_engine, raw = list(s.get("engines_tried") or []), None, None
        this_round = []
        for eng in engine_order():
            if eng.needs_image and not shot.start_image:
                try:
                    kf = make_keyframe(shot.prompt, W // 2 * 2, H // 2 * 2, os.path.join(workdir, f"kf_{shot.idx}.jpg"), seed=7 + shot.idx)
                    shot.start_image = kf
                except Exception as e:
                    tried.append({"engine": eng.name, "ok": False, "error": str(e)[:200]})
                    continue
            t0 = time.time()
            log(f"shot {shot.idx + 1}: trying {eng.name}")
            api("/api/worker/shot", {"shot_id": s["id"], "patch": {"engine": eng.name, "engines_tried": tried}})
            try:
                out = os.path.join(workdir, f"raw_{shot.idx:02}_{eng.name.replace(':', '_')}.mp4")
                eng.generate(shot, W, H, out)
                if not is_real_video(out):
                    raise EngineError("engine returned a still/too-short clip; rejected")
                raw, ok_engine = out, eng
                tried.append({"engine": eng.name, "ok": True, "secs": round(time.time() - t0)})
                stat(film=fid, shot=shot.idx, engine=eng.name, ok=True, secs=round(time.time() - t0, 1))
                break
            except Exception as e:
                msg = str(e)[:300]
                log(f"shot {shot.idx + 1}: {eng.name} failed: {msg}")
                tried.append({"engine": eng.name, "ok": False, "error": msg})
                this_round.append(isinstance(e, QuotaError))
                stat(film=fid, shot=shot.idx, engine=eng.name, ok=False, quota=isinstance(e, QuotaError),
                     secs=round(time.time() - t0, 1), error=msg[:200])
                if hasattr(eng, "unload") and getattr(eng, "pipe", None) is not None:
                    try:
                        eng.unload()
                    except Exception:
                        pass
        if not raw and this_round and any(this_round):
            # at least one engine said "quota used up" and nothing worked: wait for the quota, don't fail the film
            wait = quota_wait_seconds([t.get("error", "") for t in tried[-len(this_round):]])
            msg = QUOTA_MSG
            if wait:
                until = time.time() + wait
                INFO["quota_until"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(until))
                msg = (f"Free Hugging Face GPU quota used up for today. Rendering resumes automatically in about "
                       f"{wait // 3600} h {wait % 3600 // 60} min (quota resets {INFO['quota_until']}).")
                try:
                    api("/api/worker/heartbeat", {"worker": WORKER_ID, "info": INFO})
                except Exception:
                    pass
            api("/api/worker/shot", {"shot_id": s["id"], "patch": {"status": "queued", "error": msg, "engines_tried": tried[-12:]}})
            raise Pause(msg)
        if not raw:
            err = "All engines failed: " + " | ".join(f"{t['engine']}: {t.get('error', '')[:90]}" for t in tried if not t.get("ok"))
            api("/api/worker/shot", {"shot_id": s["id"], "patch": {"status": "failed", "error": err[:900], "engines_tried": tried,
                                                                   "attempts": (s.get("attempts") or 0) + 1}})
            raise RuntimeError(f"shot {shot.idx + 1} failed on every engine")

        native = has_audio_stream(raw)
        conf = conform(raw, local_clip.replace(".mp4", "_c.mp4"), W, H, shot.duration)
        if not native:
            voice_desc = (chars.get((shot.speaker or "").lower()) or {}).get("voice")
            conf = add_sound(conf, shot, voice_desc, workdir, probe_duration(conf))
        os.replace(conf, local_clip)
        url = upload(local_clip, f"films/{fid}/shot_{shot.idx:02}.mp4", "video/mp4")
        api("/api/worker/shot", {"shot_id": s["id"], "patch": {
            "status": "done", "engine": ok_engine.name, "engines_tried": tried, "has_native_audio": native,
            "clip_url": url, "attempts": (s.get("attempts") or 0) + 1, "error": None}})
        conformed.append(local_clip)
        log(f"shot {shot.idx + 1} done via {ok_engine.name} (native audio: {native})")

    # ---- edit
    api("/api/worker/film", {"film_id": fid, "patch": {"status": "stitching"}})
    subs = None
    if film.get("burn_subtitles"):
        subs, t = [], 0.0
        for s, c in zip(shots, conformed):
            d = probe_duration(c)
            if s.get("dialogue"):
                subs.append((t + 0.3, t + d - 0.3, s["dialogue"]))
            t += d - XFADE
    final = os.path.join(workdir, "final.mp4")
    stitch(conformed, final, workdir, subs=subs, aspect=aspect)
    last = os.path.join(workdir, "last.jpg")
    ff("-sseof", "-0.2", "-i", final, "-frames:v", "1", "-q:v", "2", last)
    final_url = upload(final, f"films/{fid}/final.mp4", "video/mp4")
    last_url = upload(last, f"films/{fid}/last_frame.jpg", "image/jpeg")
    api("/api/worker/film", {"film_id": fid, "patch": {"status": "done", "final_url": final_url, "last_frame_url": last_url, "error": None}})
    log(f"=== film done: {final_url}  ({probe_duration(final):.1f}s)  local copy: {final}")
    return final


def main():
    global DEADLINE
    ap = argparse.ArgumentParser()
    ap.add_argument("--once", action="store_true", help="render at most one film, then exit")
    ap.add_argument("--exit-when-empty", action="store_true", help="exit as soon as the queue is empty (cloud runner mode)")
    ap.add_argument("--max-minutes", type=float, default=0, help="stop claiming/rendering before this many minutes")
    a = ap.parse_args()
    if a.max_minutes:
        DEADLINE = time.time() + a.max_minutes * 60
    if not APP_URL or not TOKEN:
        sys.exit("Set APP_URL and WORKER_TOKEN (see README).")
    os.makedirs(OUT, exist_ok=True)
    info = worker_info()
    INFO.update(info)
    info = INFO
    log(f"WarPrime worker {WORKER_ID} · {info}")
    if not info["engines"]:
        sys.exit("No engine available.")
    while True:
        try:
            job = api("/api/worker/claim", {"worker": WORKER_ID, "info": info})
        except Exception as e:
            log("claim failed:", e)
            job = {"film": None}
        if job.get("film"):
            try:
                render_film(job)
            except Pause as p:
                log("pausing:", p)
                try:
                    api("/api/worker/film", {"film_id": job["film"]["id"], "patch": {"status": "queued", "error": str(p)[:900]}})
                except Exception:
                    pass
                if a.once or a.exit_when_empty or (DEADLINE and time.time() > DEADLINE - 12 * 60):
                    return
                time.sleep(int(os.environ.get("QUOTA_WAIT_SECONDS", "1800")))
                continue
            except Exception as e:
                traceback.print_exc()
                try:
                    api("/api/worker/film", {"film_id": job["film"]["id"], "patch": {"status": "failed", "error": str(e)[:900]}})
                except Exception:
                    pass
            if a.once:
                return
            continue
        if a.once or a.exit_when_empty:
            log("queue empty")
            return
        if DEADLINE and time.time() > DEADLINE - 12 * 60:
            log("time limit reached")
            return
        try:
            api("/api/worker/heartbeat", {"worker": WORKER_ID, "info": info})
        except Exception:
            pass
        time.sleep(POLL + random.random() * 3)


if __name__ == "__main__":
    main()
