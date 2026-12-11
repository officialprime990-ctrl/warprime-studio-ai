import { db, json } from "@/lib/supabase";
export const dynamic = "force-dynamic";
export async function GET() {
  try {
    const s = db();
    const { data: workers } = await s.from("studio_workers").select("*").order("last_seen", { ascending: false }).limit(5);
    const { count } = await s.from("studio_films").select("id", { count: "exact", head: true }).eq("status", "queued");
    const staleBefore = new Date(Date.now() - 30 * 60 * 1000).toISOString();
    const { count: stale } = await s.from("studio_films").select("id", { count: "exact", head: true })
      .in("status", ["rendering", "stitching"]).lt("claimed_at", staleBefore);
    const now = Date.now();
    const online = (workers || []).filter((w) => now - new Date(w.last_seen).getTime() < 3 * 60 * 1000);
    return json({
      ok: true,
      queued: count || 0,
      stale: stale || 0,
      quota_until: (workers || []).map((w) => w.info?.quota_until).filter((q) => q && new Date(q).getTime() > now).sort().pop() || null,
      cloud_worker: !!process.env.GH_DISPATCH_TOKEN,
      workers_online: online.map((w) => ({ id: w.id, engines: w.info?.engines, gpu: w.info?.gpu, last_seen: w.last_seen })),
      director: process.env.GEMINI_API_KEY ? "gemini" : process.env.GROQ_API_KEY ? "groq" : "pollinations (keyless)",
    });
  } catch (e) {
    return json({ ok: false, error: e.message }, 500);
  }
}
