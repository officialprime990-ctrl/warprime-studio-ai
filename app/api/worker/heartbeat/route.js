import { json } from "@/lib/supabase";
import { guard, beat } from "@/lib/workerapi";
export const dynamic = "force-dynamic";
export async function POST(req) {
  const bad = guard(req); if (bad) return bad;
  const { worker, info } = await req.json();
  await beat(worker, info);
  return json({ ok: true });
}
