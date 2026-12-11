import { db, json } from "@/lib/supabase";
import { DIRECTOR_SYSTEM, firstPartPrompt, nextPartPrompt } from "@/lib/director";
export const dynamic = "force-dynamic";
// Used by the browser fallback: when the server's LLMs are rate-limited, the browser asks the
// keyless Pollinations API itself (from the user's own IP) and posts the draft back.
export async function POST(req) {
  const b = await req.json();
  if (b.storyId) {
    const s = db();
    const { data: story } = await s.from("studio_stories").select("*").eq("id", b.storyId).single();
    if (!story) return json({ error: "story not found" }, 404);
    const { data: films } = await s.from("studio_films").select("*").eq("story_id", b.storyId).order("part");
    return json({ system: DIRECTOR_SYSTEM, user: nextPartPrompt({ story, previousFilms: films || [] }) });
  }
  return json({ system: DIRECTOR_SYSTEM, user: firstPartPrompt({ idea: String(b.idea || "").slice(0, 2000), aspect: b.aspect === "16:9" ? "16:9" : "9:16", genre: String(b.genre || "war / historical cinematic").slice(0, 120) }) });
}
