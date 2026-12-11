-- WarPrime Studio AI schema (prefixed studio_ so it lives safely beside other WarPrime tables)
create extension if not exists pgcrypto;

create table if not exists public.studio_stories (
  id uuid primary key default gen_random_uuid(),
  owner text not null,
  title text,
  idea text not null,
  aspect text not null default '9:16',
  genre text not null default 'war / historical cinematic',
  bible jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists studio_stories_owner_idx on public.studio_stories(owner, created_at desc);

create table if not exists public.studio_films (
  id uuid primary key default gen_random_uuid(),
  story_id uuid not null references public.studio_stories(id) on delete cascade,
  part int not null default 1,
  status text not null default 'queued', -- queued | rendering | stitching | done | failed
  title text,
  logline text,
  summary text,
  screenplay jsonb,
  director_model text,
  start_image_url text,
  final_url text,
  last_frame_url text,
  error text,
  worker text,
  claimed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists studio_films_status_idx on public.studio_films(status, created_at);
create index if not exists studio_films_story_idx on public.studio_films(story_id, part);

create table if not exists public.studio_shots (
  id uuid primary key default gen_random_uuid(),
  film_id uuid not null references public.studio_films(id) on delete cascade,
  idx int not null,
  duration real not null default 6,
  shot_type text, camera text, action text, dialogue text, speaker text, sound text,
  prompt text not null,
  status text not null default 'queued', -- queued | rendering | done | failed
  engine text,
  engines_tried jsonb not null default '[]'::jsonb,
  has_native_audio boolean,
  attempts int not null default 0,
  clip_url text,
  error text,
  updated_at timestamptz not null default now(),
  unique (film_id, idx)
);

alter table public.studio_stories enable row level security;
alter table public.studio_films enable row level security;
alter table public.studio_shots enable row level security;
-- No public policies: only the server (service role) reads/writes. The web app and the worker go through the Next.js API.

-- Atomically claim the oldest queued film (or one whose worker went silent for 30 min)
create or replace function public.studio_claim_film(p_worker text)
returns setof public.studio_films language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  select id into v_id from public.studio_films
   where status = 'queued'
      or (status in ('rendering','stitching') and claimed_at < now() - interval '30 minutes')
   order by created_at
   for update skip locked limit 1;
  if v_id is null then return; end if;
  return query update public.studio_films
     set status = 'rendering', worker = p_worker, claimed_at = now(), updated_at = now(), error = null
   where id = v_id returning *;
end $$;
revoke all on function public.studio_claim_film(text) from public, anon, authenticated;

insert into storage.buckets (id, name, public, file_size_limit)
values ('studio-media', 'studio-media', true, 209715200)
on conflict (id) do nothing;

create table if not exists public.studio_workers (
  id text primary key,
  info jsonb,
  last_seen timestamptz not null default now()
);
alter table public.studio_workers enable row level security;
alter table public.studio_films add column if not exists burn_subtitles boolean not null default false;
