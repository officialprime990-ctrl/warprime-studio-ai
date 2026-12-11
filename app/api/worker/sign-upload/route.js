import { db, json, BUCKET } from "@/lib/supabase";
import { guard } from "@/lib/workerapi";
export const dynamic = "force-dynamic";
export async function POST(req) {
  const bad = guard(req); if (bad) return bad;
  const { path } = await req.json();
  if (!path || path.includes("..")) return json({ error: "bad path" }, 400);
  const s = db();
  const { data, error } = await s.storage.from(BUCKET).createSignedUploadUrl(path, { upsert: true });
  if (error) return json({ error: error.message }, 500);
  const { data: pub } = s.storage.from(BUCKET).getPublicUrl(path);
  return json({ signedUrl: data.signedUrl, token: data.token, publicUrl: pub.publicUrl });
}
