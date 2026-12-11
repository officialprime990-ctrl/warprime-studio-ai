import { db, json } from "@/lib/supabase";
import { guard, beat } from "@/lib/workerapi";
export const dynamic = "force-dynamic";
export async function POST(req) {
  const bad = guard(req); if (bad) return bad;
  const { worker, info } = await req.json();
  await beat(worker, info);
  const s = db();
  const { data, error } = await s.rpc("studio_claim_film", { p_worker: worker || "worker" });
  if (error) return json({ error: error.message }, 500);
  const film = Array.isArray(data) ? data[0] : data;
  if (!film) return json({ film: null });
  const { data: shots } = await s.from("studio_shots").select("*").eq("film_id", film.id).order("idx");
  const { data: story } = await s.from("studio_stories").select("*").eq("id", film.story_id).single();
  return json({ film, shots, story });
}
