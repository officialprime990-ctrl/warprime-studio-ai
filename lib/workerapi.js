import { db, json, workerAuthOk } from "./supabase";
export function guard(req) {
  if (!workerAuthOk(req)) return json({ error: "bad worker token" }, 401);
  return null;
}
export async function beat(id, info) {
  if (!id) return;
  await db().from("studio_workers").upsert({ id, info: info || {}, last_seen: new Date().toISOString() });
}
