import { db } from "./supabase";

export async function insertFilm({ storyId, part, screenplay, model, startImageUrl, burnSubtitles }) {
  const s = db();
  const { data: film, error } = await s
    .from("studio_films")
    .insert({
      story_id: storyId,
      part,
      status: "queued",
      title: screenplay.title,
      logline: screenplay.logline,
      summary: screenplay.summary,
      screenplay,
      director_model: model,
      start_image_url: startImageUrl || null,
      burn_subtitles: !!burnSubtitles,
    })
    .select()
    .single();
  if (error) throw new Error(error.message);
  const rows = screenplay.shots.map((sh) => ({ ...sh, film_id: film.id, status: "queued" }));
  const { error: e2 } = await s.from("studio_shots").insert(rows);
  if (e2) throw new Error(e2.message);
  return film;
}
