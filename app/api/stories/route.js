import { db, json } from "@/lib/supabase";
export const dynamic = "force-dynamic";
export async function GET(req) {
  const owner = new URL(req.url).searchParams.get("owner");
  if (!owner) return json({ stories: [] });
  const { data, error } = await db().from("studio_stories")
    .select("id,title,idea,aspect,created_at,updated_at,studio_films(id,part,status,final_url)")
    .eq("owner", owner).order("updated_at", { ascending: false }).limit(50);
  if (error) return json({ error: error.message }, 500);
  return json({ stories: data });
}
