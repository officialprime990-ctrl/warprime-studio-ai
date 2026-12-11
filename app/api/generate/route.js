import { db, json } from "@/lib/supabase";
import { directFirstPart } from "@/lib/director";
import { insertFilm } from "@/lib/films";
import { kickCloudWorker } from "@/lib/dispatch";

export const maxDuration = 120;
export const dynamic = "force-dynamic";

export async function POST(req) {
  try {
    const body = await req.json();
    const idea = String(body.idea || "").trim().slice(0, 2000);
    const owner = String(body.owner || "").slice(0, 80);
    const aspect = body.aspect === "16:9" ? "16:9" : "9:16";
    const genre = String(body.genre || "war / historical cinematic").slice(0, 120);
    if (idea.length < 5) return json({ error: "Write a movie idea first (at least a few words)." }, 400);
    if (!owner) return json({ error: "missing owner id" }, 400);

    const draft = body.draft && typeof body.draft === "object" ? body.draft : null;
    const { screenplay, model } = await directFirstPart({ idea, aspect, genre, draft });
    const s = db();
    const { data: story, error } = await s
      .from("studio_stories")
      .insert({
        owner, idea, aspect, genre, title: screenplay.title,
        bible: { style: screenplay.style, characters: screenplay.characters, setting: screenplay.setting },
      })
      .select()
      .single();
    if (error) throw new Error(error.message);
    const film = await insertFilm({ storyId: story.id, part: 1, screenplay, model, burnSubtitles: body.subtitles });
    const cloud = await kickCloudWorker("new film");
    return json({ story, film, cloud });
  } catch (e) {
    return json({ error: e.message }, 500);
  }
}
