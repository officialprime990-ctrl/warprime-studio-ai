import { db, json } from "@/lib/supabase";
import { guard } from "@/lib/workerapi";
export const dynamic = "force-dynamic";
const ALLOWED = ["status", "final_url", "last_frame_url", "error"];
export async function POST(req) {
  const bad = guard(req); if (bad) return bad;
  const { film_id, patch } = await req.json();
  const p = Object.fromEntries(Object.entries(patch || {}).filter(([k]) => ALLOWED.includes(k)));
  p.updated_at = new Date().toISOString();
  p.claimed_at = new Date().toISOString(); // keeps the claim fresh while the worker is alive
  const { error } = await db().from("studio_films").update(p).eq("id", film_id);
  if (error) return json({ error: error.message }, 500);
  return json({ ok: true });
}
