import { createClient } from "@supabase/supabase-js";

let _client;
export function db() {
  if (!_client) {
    const url = process.env.SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) throw new Error("Server is missing SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY");
    _client = createClient(url, key, { auth: { persistSession: false } });
  }
  return _client;
}

export const BUCKET = "studio-media";

export function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}

export function workerAuthOk(req) {
  const t = req.headers.get("x-worker-token");
  return !!process.env.WORKER_TOKEN && t === process.env.WORKER_TOKEN;
}

export async function loadFilm(id) {
  const s = db();
  const { data: film, error } = await s.from("studio_films").select("*").eq("id", id).single();
  if (error) throw new Error(error.message);
  const { data: shots } = await s.from("studio_shots").select("*").eq("film_id", id).order("idx");
  return { film, shots: shots || [] };
}
