import { db, json } from "@/lib/supabase";
import { kickCloudWorker } from "@/lib/dispatch";
export const dynamic = "force-dynamic";
// "Start cloud render" button: wakes the free GitHub Actions worker if something is waiting.
export async function POST() {
  const { count } = await db().from("studio_films").select("id", { count: "exact", head: true }).eq("status", "queued");
  if (!count) return json({ dispatched: false, why: "queue empty" });
  return json(await kickCloudWorker("kick button"));
}
