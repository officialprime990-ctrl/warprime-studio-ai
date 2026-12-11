import { db, json } from "@/lib/supabase";
import { guard } from "@/lib/workerapi";
export const dynamic = "force-dynamic";
const ALLOWED = ["status", "engine", "engines_tried", "has_native_audio", "attempts", "clip_url", "error"];
export async function POST(req) {
  const bad = guard(req); if (bad) return bad;
  const { shot_id, patch } = await req.json();
  const p = Object.fromEntries(Object.entries(patch || {}).filter(([k]) => ALLOWED.includes(k)));
  p.updated_at = new Date().toISOString();
  const { error } = await db().from("studio_shots").update(p).eq("id", shot_id);
  if (error) return json({ error: error.message }, 500);
  return json({ ok: true });
}
