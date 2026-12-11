import { json, loadFilm } from "@/lib/supabase";
export const dynamic = "force-dynamic";
export async function GET(_req, { params }) {
  try {
    const { id } = await params;
    return json(await loadFilm(id));
  } catch (e) {
    return json({ error: e.message }, 404);
  }
}
