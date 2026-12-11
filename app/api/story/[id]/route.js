import { db, json } from "@/lib/supabase";
export const dynamic = "force-dynamic";
export async function GET(_req, { params }) {
  const { id } = await params;
  const s = db();
  const { data: story, error } = await s.from("studio_stories").select("*").eq("id", id).single();
  if (error) return json({ error: error.message }, 404);
  const { data: films } = await s.from("studio_films")
    .select("id,part,status,title,logline,final_url,last_frame_url,created_at,error").eq("story_id", id).order("part");
  return json({ story, films: films || [] });
}
