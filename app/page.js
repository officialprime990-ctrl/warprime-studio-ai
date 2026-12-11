"use client";
import { useCallback, useEffect, useRef, useState } from "react";

const GENRES = [
  "war / historical cinematic",
  "WWII epic",
  "WWI trench drama",
  "Vietnam war thriller",
  "ancient battle epic",
  "modern special-forces action",
  "African liberation war drama",
  "cold war spy thriller",
];

const ENGINE_NAMES = {
  "kandinsky6-local": "Kandinsky 6.0 (local GPU, native sound)",
  "ltx25-local": "LTX-2.5 (local GPU, native sound)",
  "wan22-local": "Wan 2.2 TI2V-5B (local GPU) + added sound",
  "space:kandinsky6-lite": "Kandinsky 6.0 Lite (HF Space, native sound)",
  "space:kandinsky6-pro": "Kandinsky 6.0 Pro (HF Space, native sound)",
  "space:ltx25": "LTX-2.5 (HF Space, native sound)",
  "space:ltx23": "LTX-2.3 (HF Space)",
  "space:wan22-fast": "Wan 2.2 14B Fast (HF Space) + added sound",
};

function useOwner() {
  const [owner, setOwner] = useState("");
  useEffect(() => {
    let id = localStorage.getItem("wp_owner");
    if (!id) {
      id = (crypto.randomUUID && crypto.randomUUID()) || String(Math.random()).slice(2);
      localStorage.setItem("wp_owner", id);
    }
    setOwner(id);
  }, []);
  return owner;
}

async function browserDirector(payload) {
  // Fallback when the server's free LLM quota is busy: ask Pollinations from this browser.
  const pr = await fetch("/api/director-prompt", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) }).then((r) => r.json());
  for (let i = 0; i < 2; i++) {
    const r = await fetch("https://text.pollinations.ai/openai", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: "openai", seed: Math.floor(Math.random() * 1e9), response_format: { type: "json_object" }, messages: [{ role: "system", content: pr.system }, { role: "user", content: pr.user }] }),
    });
    if (r.ok) {
      const d = await r.json();
      const t = d?.choices?.[0]?.message?.content || "";
      try { return JSON.parse(t.slice(t.indexOf("{"), t.lastIndexOf("}") + 1)); } catch {}
    }
    await new Promise((res) => setTimeout(res, 46000));
  }
  throw new Error("The free screenplay AI is busy. Try again in a minute (or add a free GEMINI_API_KEY in Vercel).");
}

async function postWithFallback(url, body, fallbackPayload, setStage) {
  let r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  let d = await r.json().catch(() => ({ error: "Server error" }));
  if (!r.ok && /Director LLMs failed|timeout/i.test(d.error || "")) {
    setStage("Server AI busy — writing the screenplay from your browser…");
    const draft = await browserDirector(fallbackPayload);
    r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...body, draft }) });
    d = await r.json().catch(() => ({ error: "Server error" }));
  }
  if (!r.ok) throw new Error(d.error || "Failed");
  return d;
}

export default function Home() {
  const owner = useOwner();
  const [idea, setIdea] = useState("");
  const [aspect, setAspect] = useState("9:16");
  const [genre, setGenre] = useState(GENRES[0]);
  const [subtitles, setSubtitles] = useState(true);
  const [busy, setBusy] = useState(false);
  const [stage, setStage] = useState("");
  const [err, setErr] = useState("");
  const [health, setHealth] = useState(null);
  const [stories, setStories] = useState([]);
  const [story, setStory] = useState(null); // {story, films}
  const [filmId, setFilmId] = useState(null);
  const [film, setFilm] = useState(null); // {film, shots}
  const poll = useRef(null);

  const loadHealth = useCallback(() => fetch("/api/health").then((r) => r.json()).then(setHealth).catch(() => {}), []);
  const loadStories = useCallback(() => {
    if (!owner) return;
    fetch(`/api/stories?owner=${owner}`).then((r) => r.json()).then((d) => setStories(d.stories || [])).catch(() => {});
  }, [owner]);
  const loadStory = useCallback((id) => fetch(`/api/story/${id}`).then((r) => r.json()).then((d) => { setStory(d); return d; }), []);

  useEffect(() => { loadHealth(); const t = setInterval(loadHealth, 30000); return () => clearInterval(t); }, [loadHealth]);
  useEffect(() => { loadStories(); }, [loadStories]);

  useEffect(() => {
    if (!filmId) return;
    let stop = false;
    const tick = async () => {
      try {
        const d = await fetch(`/api/film/${filmId}`).then((r) => r.json());
        if (stop) return;
        setFilm(d);
        if (d.film && ["done", "failed"].includes(d.film.status)) {
          clearInterval(poll.current);
          if (d.film.story_id) loadStory(d.film.story_id);
          loadStories();
        }
      } catch {}
    };
    tick();
    clearInterval(poll.current);
    poll.current = setInterval(tick, 5000);
    return () => { stop = true; clearInterval(poll.current); };
  }, [filmId, loadStory, loadStories]);

  async function generate() {
    setErr(""); setBusy(true);
    try {
      setStage("The Director is writing your screenplay, shot list and character bible…");
      const d = await postWithFallback("/api/generate", { idea, aspect, genre, owner, subtitles }, { idea, aspect, genre }, setStage);
      await loadStory(d.story.id);
      setFilmId(d.film.id);
      loadStories();
    } catch (e) { setErr(e.message); } finally { setBusy(false); setStage(""); }
  }

  async function nextPart() {
    if (!story?.story) return;
    setErr(""); setBusy(true);
    try {
      setStage("The Director is writing the next 60 seconds…");
      const d = await postWithFallback("/api/next", { storyId: story.story.id, owner, subtitles }, { storyId: story.story.id }, setStage);
      await loadStory(story.story.id);
      setFilmId(d.film.id);
    } catch (e) { setErr(e.message); } finally { setBusy(false); setStage(""); }
  }

  async function retry() {
    if (!film?.film) return;
    await fetch("/api/retry", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ filmId: film.film.id }) });
    setFilmId(null); setTimeout(() => setFilmId(film.film.id), 50);
  }

  async function openStory(id) {
    const d = await loadStory(id);
    const last = d.films?.[d.films.length - 1];
    if (last) setFilmId(last.id);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  const f = film?.film;
  const shots = film?.shots || [];
  const doneShots = shots.filter((s) => s.status === "done").length;
  const pct = f ? (f.status === "done" ? 100 : f.status === "stitching" ? 95 : Math.round((doneShots / Math.max(1, shots.length)) * 90)) : 0;
  const online = health?.workers_online?.length > 0;
  const portrait = (story?.story?.aspect || aspect) === "9:16";

  return (
    <div className="wrap">
      <header className="top">
        <div className="brand">
          <h1>War<span>Prime</span> Studio AI</h1>
          <small>by WarPrime Media &amp; Films</small>
        </div>
        <div className="row" style={{ marginTop: 0 }}>
          <span className="pill"><i className={`dot ${online ? "on" : "off"}`} />{online ? (health.workers_online[0].id?.startsWith("github-actions") ? "Free cloud worker rendering" : `GPU worker online (${health.workers_online[0].gpu || "cpu"})`) : health?.cloud_worker ? "Free cloud worker on standby" : "No GPU worker online"}</span>
          {health && <span className="pill">Director: {health.director}</span>}
          {health && <span className="pill">Queue: {health.queued}</span>}
        </div>
      </header>

      <div className="grid">
        <main>
          <section className="card">
            <textarea
              placeholder="Your movie idea… e.g. 'A Nigerian radio operator in 1944 Burma hears a Japanese ambush being planned and must warn his platoon before dawn.'"
              value={idea}
              onChange={(e) => setIdea(e.target.value)}
              maxLength={2000}
            />
            <div className="row">
              <div className="seg" role="group" aria-label="Aspect ratio">
                <button className={aspect === "9:16" ? "active" : ""} onClick={() => setAspect("9:16")}>9:16 Shorts</button>
                <button className={aspect === "16:9" ? "active" : ""} onClick={() => setAspect("16:9")}>16:9 Cinema</button>
              </div>
              <select value={genre} onChange={(e) => setGenre(e.target.value)} aria-label="Genre">
                {GENRES.map((g) => <option key={g}>{g}</option>)}
              </select>
              <label className="chk"><input type="checkbox" checked={subtitles} onChange={(e) => setSubtitles(e.target.checked)} /> Burn subtitles</label>
              <div style={{ flex: 1 }} />
              <button className="btn" disabled={busy || !owner || idea.trim().length < 5} onClick={generate}>
                {busy ? "Directing…" : "🎬 Generate 60s Movie"}
              </button>
            </div>
            {!online && (
              <p className="hint" style={{ marginTop: 12 }}>
                The Director writes your screenplay instantly. The video itself is rendered by your GPU worker (Colab, Kaggle or your NVIDIA PC). Start it and every queued movie renders automatically — real motion clips with acting, camera moves and sound, never a slideshow.
              </p>
            )}
            {busy && stage && <p className="hint" style={{ marginTop: 12 }}>⏳ {stage}</p>}
            {err && <div className="err">{err}</div>}
          </section>

          {f && (
            <section className="card" style={{ marginTop: 18 }}>
              <div className="film-head">
                <div className="row" style={{ marginTop: 0, justifyContent: "space-between" }}>
                  <div>
                    <h2>{story?.story?.title || f.title} — Part {f.part}</h2>
                    <p>{f.logline}</p>
                  </div>
                  <span className={`status ${f.status}`}>{f.status}</span>
                </div>
                {story?.films?.length > 1 && (
                  <div className="parts">
                    {story.films.map((p) => (
                      <button key={p.id} className={p.id === f.id ? "active" : ""} onClick={() => setFilmId(p.id)}>Part {p.part} · {p.status}</button>
                    ))}
                  </div>
                )}
              </div>
              <div className="bar"><i style={{ width: `${pct}%` }} /></div>
              <div className="hint">
                {f.status === "queued" && (f.error ? f.error : online ? "Waiting for the worker to pick this up…" : health?.cloud_worker ? "Queued. The free cloud worker starts in about a minute…" : "Queued. The free cloud worker checks the queue every 15 minutes.")}
                {f.status === "rendering" && `Rendering shots: ${doneShots}/${shots.length} done`}
                {f.status === "stitching" && "Editing: stitching shots, mixing sound, normalising loudness…"}
                {f.status === "done" && "Your 60-second film is ready."}
                {f.status === "failed" && `Failed: ${f.error || "unknown error"}`}
                {" · "}Director model: {f.director_model}
              </div>

              {f.final_url && (
                <>
                  <video className="player" src={f.final_url} controls playsInline preload="metadata" style={{ aspectRatio: portrait ? "9/16" : "16/9" }} />
                  <div className="row">
                    <a className="btn ghost" href={f.final_url} download target="_blank" rel="noreferrer">⬇ Download MP4</a>
                    <button className="btn next" disabled={busy} onClick={nextPart}>{busy ? "Writing next part…" : "▶ Next 60s"}</button>
                  </div>
                </>
              )}
              {f.status === "failed" && <div className="row"><button className="btn ghost" onClick={retry}>↻ Retry failed shots</button></div>}

              <div className="shots">
                {shots.map((s) => (
                  <div className="shot" key={s.id}>
                    {s.clip_url && <video src={s.clip_url} muted loop playsInline controls preload="metadata" />}
                    <div className="meta">
                      <b>Shot {s.idx + 1} · {Number(s.duration).toFixed(1)}s</b>
                      <span className={`status ${s.status === "done" ? "done" : s.status}`}>{s.status}</span>
                    </div>
                    <div>{s.shot_type} — {s.camera}</div>
                    {s.action && <div className="hint" style={{ marginTop: 4 }}>{s.action}</div>}
                    {s.dialogue && <div className="line">{s.speaker ? `${s.speaker}: ` : ""}“{s.dialogue}”</div>}
                    {(s.engine || s.engines_tried?.length > 0) && (
                      <div className="eng">
                        {s.engine ? `Engine: ${ENGINE_NAMES[s.engine] || s.engine}` : ""}
                        {s.engines_tried?.filter((e) => e.ok === false).length > 0 && (
                          <> · retried after: {s.engines_tried.filter((e) => e.ok === false).map((e) => e.engine).join(", ")}</>
                        )}
                      </div>
                    )}
                    {s.error && s.status !== "done" && <div className="eng" style={{ color: "#ff9b92" }}>{s.error}</div>}
                  </div>
                ))}
              </div>
            </section>
          )}
        </main>

        <aside className="card side">
          <h3>Your stories</h3>
          {stories.length === 0 && <p className="hint">Your movies appear here. They are saved to this browser.</p>}
          {stories.map((s) => (
            <div className="story" key={s.id} onClick={() => openStory(s.id)}>
              <b>{s.title || s.idea.slice(0, 40)}</b>
              <span>{s.studio_films?.length || 0} part(s) · {s.aspect} · {new Date(s.updated_at).toLocaleDateString()}</span>
            </div>
          ))}
        </aside>
      </div>
      <footer>WarPrime Studio AI · open models: Kandinsky 6.0 (MIT), LTX-2.5 (LTX-2.x Community License), Wan 2.2 (Apache-2.0)</footer>
    </div>
  );
}
