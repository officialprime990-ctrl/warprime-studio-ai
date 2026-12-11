import { db, json } from "@/lib/supabase";
import { directNextPart } from "@/lib/director";
import { insertFilm } from "@/lib/films";
import { kickCloudWorker } from "@/lib/dispatch";

export const maxDuration = 120;
export const dynamic = "force-dynamic";

export async function POST(req) {
  try {
    const { storyId, owner, subtitles, draft } = await req.json();
    const s = db();
    const { data: story, error } = await s.from("studio_stories").select("*").eq("id", storyId).single();
    if (error || !story) return json({ error: "story not found" }, 404);
    if (owner && story.owner !== owner) return json({ error: "not your story" }, 403);
    const { data: films } = await s.from("studio_films").select("*").eq("story_id", storyId).order("part");
    const last = films[films.length - 1];
    if (last && !["done", "failed"].includes(last.status))
      return json({ error: "The previous 60 seconds are still rendering. Wait for it to finish, then press Next." }, 409);
    const { screenplay, model } = await directNextPart({ story, previousFilms: films, aspect: story.aspect, genre: story.genre, draft: draft && typeof draft === "object" ? draft : null });
    const film = await insertFilm({
      storyId, part: (last?.part || 0) + 1, screenplay, model,
      startImageUrl: last?.last_frame_url || null, burnSubtitles: subtitles,
    });
    await s.from("studio_stories").update({ updated_at: new Date().toISOString() }).eq("id", storyId);
    const cloud = await kickCloudWorker("next 60s");
    return json({ story, film, cloud });
  } catch (e) {
    return json({ error: e.message }, 500);
  }
}
