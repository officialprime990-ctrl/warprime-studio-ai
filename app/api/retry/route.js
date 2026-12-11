import { db, json } from "@/lib/supabase";
import { kickCloudWorker } from "@/lib/dispatch";
export const dynamic = "force-dynamic";
// Re-queue a failed film: failed shots go back to the queue, finished shots are kept.
export async function POST(req) {
  const { filmId } = await req.json();
  const s = db();
  await s.from("studio_shots").update({ status: "queued", error: null }).eq("film_id", filmId).neq("status", "done");
  const { error } = await s.from("studio_films").update({ status: "queued", error: null, worker: null, updated_at: new Date().toISOString() }).eq("id", filmId);
  if (error) return json({ error: error.message }, 500);
  const cloud = await kickCloudWorker("retry");
  return json({ ok: true, cloud });
}
