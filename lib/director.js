// The Director: turns an idea into a shot-by-shot 60-second screenplay.
// LLM order: Gemini (GEMINI_API_KEY) -> Groq (GROQ_API_KEY) -> keyless Pollinations.

const TARGET_SECONDS = 60;

const SYSTEM = `You are the Director of WarPrime Studio AI, a film director who writes 60-second live-action movies for AI video models (Kandinsky 6, LTX-2.5, Wan 2.2).
The audience hates slideshows. Every shot must contain REAL MOTION and ACTING: bodies moving, faces reacting, camera moving, weather, smoke, vehicles, explosions. Never write a static or "still" shot.
Write like a feature-film shot list: varied shot types (extreme wide, wide, medium, close-up, over-the-shoulder, POV, tracking, aerial), purposeful camera moves (dolly in, handheld shake, crane up, whip pan, orbit, tracking), and short spoken dialogue lines (max 12 words) that a character says ON CAMERA so the video model can lip-sync it.
Keep historical accuracy for uniforms, weapons, vehicles and places when the story is historical. Keep it platform-safe: intense but no gore close-ups.
Characters must look IDENTICAL in every shot: the character bible gives each one a fixed physical description (age, face, hair, build, uniform, insignia, gear, distinguishing marks) that will be pasted into every prompt.
Return ONLY valid JSON, no markdown.`;

function schemaText(nShots) {
  return `Reply with this compact JSON (short keys on purpose, it must fit in 1200 tokens):
{"title":"short film title","logline":"one sentence","style":"one line: film stock, lens, colour grade, era, lighting",
"characters":[{"name":"...","look":"fixed physical + costume description, 20-30 words","voice":"e.g. deep Nigerian male 30s"}],
"setting":"where/when",
"shots":[{"d":6,"type":"close-up","cam":"slow dolly in","who":["names in shot"],"act":"15-25 words: what we SEE moving, the acting, setting and light","spk":"who speaks or empty","line":"spoken line max 10 words or empty","sfx":"ambience + sound effects"}],
"summary":"2 sentences","cliffhanger":"1 sentence"}
Rules: exactly ${nShots} shots of 5-7 seconds (total ${TARGET_SECONDS}s). At least half the shots have a spoken line. Double quotes only, no comments, no trailing commas.`;
}

function closeTruncated(raw) {
  // Try cutting at each of the last '}' and closing any open brackets (outside strings).
  const ends = [];
  for (let i = raw.length - 1; i >= 0 && ends.length < 60; i--) if (raw[i] === "}") ends.push(i);
  for (const end of ends) {
    const cand = raw.slice(0, end + 1);
    const stack = [];
    let inStr = false, esc = false;
    for (const ch of cand) {
      if (inStr) { if (esc) esc = false; else if (ch === "\\") esc = true; else if (ch === '"') inStr = false; continue; }
      if (ch === '"') inStr = true;
      else if (ch === "{" || ch === "[") stack.push(ch);
      else if (ch === "}" || ch === "]") stack.pop();
    }
    if (inStr) continue;
    const closers = stack.reverse().map((c) => (c === "{" ? "}" : "]")).join("");
    try { return JSON.parse(cand.replace(/,\s*$/, "") + closers); } catch {}
  }
  return null;
}

function extractJson(text) {
  if (!text) throw new Error("empty LLM reply");
  let t = String(text).trim().replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
  const a = t.indexOf("{");
  const b = t.lastIndexOf("}");
  if (a < 0 || b < 0) throw new Error("no JSON object in LLM reply");
  const raw = t.slice(a, b + 1);
  try {
    return JSON.parse(raw);
  } catch (e) {
    // light repair: comments, trailing commas, smart quotes, missing commas between objects
    const fixed = raw
      .replace(/\/\/[^\n"]*$/gm, "")
      .replace(/[\u201c\u201d]/g, '\\"')
      .replace(/,\s*([}\]])/g, "$1")
      .replace(/}\s*{/g, "},{")
      .replace(/"\s*\n\s*"/g, '",\n"');
    try {
      return JSON.parse(fixed);
    } catch (e2) {
      const salvaged = closeTruncated(fixed.slice(0)) || closeTruncated(String(text).slice(a));
      if (salvaged && Array.isArray(salvaged.shots) && salvaged.shots.length >= 7) return salvaged;
      throw e2;
    }
  }
}

async function withTimeout(promise, ms) {
  let id;
  const timeout = new Promise((_, rej) => (id = setTimeout(() => rej(new Error(`timeout ${ms}ms`)), ms)));
  try { return await Promise.race([promise, timeout]); } finally { clearTimeout(id); }
}

async function callGemini(system, user) {
  const key = process.env.GEMINI_API_KEY;
  const model = process.env.GEMINI_MODEL || "gemini-flash-latest";
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: "user", parts: [{ text: user }] }],
      generationConfig: { responseMimeType: "application/json", temperature: 0.9 },
    }),
  });
  if (!r.ok) throw new Error(`gemini ${r.status}: ${(await r.text()).slice(0, 200)}`);
  const d = await r.json();
  return d?.candidates?.[0]?.content?.parts?.map((p) => p.text).join("") || "";
}

async function callOpenAICompat(url, key, model, system, user) {
  const headers = { "content-type": "application/json" };
  if (key) headers.authorization = `Bearer ${key}`;
  const r = await fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify({
      model,
      temperature: 0.9,
      seed: Math.floor(Math.random() * 1e9),
      response_format: { type: "json_object" },
      messages: [{ role: "system", content: system }, { role: "user", content: user }],
    }),
  });
  if (!r.ok) throw new Error(`${new URL(url).host} ${r.status}: ${(await r.text()).slice(0, 200)}`);
  const d = await r.json();
  return d?.choices?.[0]?.message?.content || "";
}

export async function askLLM(system, user) {
  const tries = [];
  if (process.env.GEMINI_API_KEY) tries.push(["gemini", () => callGemini(system, user)]);
  if (process.env.GROQ_API_KEY)
    tries.push(["groq", () => callOpenAICompat("https://api.groq.com/openai/v1/chat/completions", process.env.GROQ_API_KEY, process.env.GROQ_MODEL || "openai/gpt-oss-120b", system, user)]);
  tries.push(["pollinations", () => callOpenAICompat("https://text.pollinations.ai/openai", null, "openai", system, user)]);
  tries.push(["pollinations-retry", async () => {
    await new Promise((r) => setTimeout(r, 46000)); // keyless tier: 1 reply / 45 s per IP
    return callOpenAICompat("https://text.pollinations.ai/openai", null, "openai", system, user + "\nReturn strictly valid JSON.");
  }]);
  const errors = [];
  for (const [name, fn] of tries) {
    try {
      const text = await withTimeout(fn(), name.endsWith("retry") ? 100000 : 55000);
      const data = extractJson(text);
      return { data, model: name.replace("-retry", "") };
    } catch (e) {
      errors.push(`${name}: ${e.message}`);
    }
  }
  throw new Error("All Director LLMs failed: " + errors.join(" | "));
}

// Normalise and build the final per-shot video prompts (character bible pasted in every prompt)
function normShot(s) {
  if (!s || typeof s !== "object") return null;
  return {
    duration: s.duration ?? s.d,
    shot_type: s.shot_type ?? s.type,
    camera: s.camera ?? s.cam,
    characters: s.characters ?? s.who ?? [],
    action: s.action ?? s.act,
    speaker: s.speaker ?? s.spk,
    dialogue: s.dialogue ?? s.line,
    sound: s.sound ?? s.sfx,
    prompt: s.prompt,
  };
}

export function finalizeScreenplay(sp, { aspect, genre, bible }) {
  const characters = (bible?.characters?.length ? bible.characters : sp.characters) || [];
  const style = bible?.style || sp.style || "gritty cinematic 35mm film, desaturated war colour grade, anamorphic lens, volumetric smoke";
  let shots = Array.isArray(sp.shots) ? sp.shots.map(normShot).filter((s) => s && (s.prompt || s.action)) : [];
  if (shots.length < 3) throw new Error("Director returned too few shots");
  shots = shots.slice(0, 12);
  // durations 5..7s, scaled so total is ~60s
  let durs = shots.map((s) => Math.min(8, Math.max(4, Number(s.duration) || 6)));
  // ~60 s total
  const sum = durs.reduce((a, b) => a + b, 0);
  durs = durs.map((d) => Math.min(8, Math.max(4, Math.round((d * TARGET_SECONDS) / sum * 10) / 10)));
  const byName = Object.fromEntries(characters.map((c) => [String(c.name || "").toLowerCase(), c]));
  const orientation = aspect === "16:9" ? "widescreen 16:9 horizontal frame" : "vertical 9:16 frame";

  const finalShots = shots.map((s, i) => {
    const inShot = (s.characters || []).map((n) => byName[String(n).toLowerCase()]).filter(Boolean);
    const looks = inShot.map((c) => `${c.name}: ${c.look}`).join(" ");
    const speakerChar = byName[String(s.speaker || "").toLowerCase()];
    const dialogue = (s.dialogue || "").trim();
    const speech = dialogue
      ? ` ${s.speaker || "The soldier"}${speakerChar?.voice ? ` (${speakerChar.voice})` : ""} speaks on camera, lips moving, saying: "${dialogue}"`
      : "";
    const prompt = [
      `${style}, ${genre}, ${orientation}.`,
      `${s.shot_type || "cinematic shot"}, camera: ${s.camera || "slow push in"}.`,
      s.prompt || s.action,
      s.action && s.prompt ? `Performance: ${s.action}` : "",
      looks ? `Characters (keep exactly): ${looks}` : "",
      speech,
      s.sound ? ` Sound: ${s.sound}.` : "",
      " Realistic human motion, natural acting, no text, no subtitles, no still frames.",
    ].join(" ").replace(/\s+/g, " ").trim();
    return {
      idx: i,
      duration: durs[i],
      shot_type: s.shot_type || null,
      camera: s.camera || null,
      action: s.action || null,
      dialogue: dialogue || null,
      speaker: s.speaker || null,
      sound: s.sound || null,
      prompt,
    };
  });
  return {
    title: sp.title || "Untitled WarPrime Film",
    logline: sp.logline || "",
    style,
    characters,
    setting: sp.setting || bible?.setting || "",
    summary: sp.summary || "",
    cliffhanger: sp.cliffhanger || "",
    shots: finalShots,
  };
}

export const DIRECTOR_SYSTEM = SYSTEM;

export function firstPartPrompt({ idea, aspect, genre }) {
  const nShots = 10;
  return `Idea from the filmmaker: """${idea}"""
Genre: ${genre}. Aspect: ${aspect}.
Write PART 1 (the first 60 seconds) of this movie: open with a hook in the first 3 seconds, build tension, end on a cliffhanger.
${schemaText(nShots)}`;
}

export async function directFirstPart({ idea, aspect, genre, draft }) {
  const user = firstPartPrompt({ idea, aspect, genre });
  const { data, model } = draft ? { data: draft, model: "pollinations (browser)" } : await askLLM(SYSTEM, user);
  const sp = finalizeScreenplay(data, { aspect, genre });
  return { screenplay: sp, model };
}

export function nextPartPrompt({ story, previousFilms }) {
  const nShots = 10;
  const bible = story.bible || {};
  const recap = previousFilms
    .map((f) => `Part ${f.part}: ${f.screenplay?.summary || f.summary || f.logline || ""} Ending: ${f.screenplay?.cliffhanger || ""}`)
    .join("\n");
  const last = previousFilms[previousFilms.length - 1];
  const lastShot = last?.screenplay?.shots?.[last.screenplay.shots.length - 1];
  const user = `We are continuing the movie "${story.title}". Original idea: """${story.idea}"""
Style (keep identical): ${bible.style}
Characters (keep EXACT same names and looks, you may add at most one new character): ${JSON.stringify(bible.characters || [])}
Story so far:\n${recap}
The previous part ended on this exact shot: ${lastShot ? lastShot.prompt : "n/a"}
Write PART ${previousFilms.length + 1}: the NEXT 60 seconds. Shot 1 must continue seamlessly from that final frame (same place, same characters, same lighting) and then the story moves forward with new events, escalation, and a new cliffhanger.
${schemaText(nShots)}`;
  return user;
}

export async function directNextPart({ story, previousFilms, aspect, genre, draft }) {
  const user = nextPartPrompt({ story, previousFilms });
  const { data, model } = draft ? { data: draft, model: "pollinations (browser)" } : await askLLM(SYSTEM, user);
  const sp = finalizeScreenplay(data, { aspect, genre, bible: story.bible || {} });
  return { screenplay: sp, model };
}
