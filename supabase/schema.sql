-- ============================================================
-- KuliahNotes AI — Supabase schema (PostgreSQL + Storage)
-- Jalankan seluruh file ini di Supabase SQL Editor.
-- ============================================================

create extension if not exists pgcrypto;

-- ------------------------------------------------------------
-- 1. Tabel meetings
-- ------------------------------------------------------------
create table if not exists public.meetings (
  id uuid default gen_random_uuid() primary key,
  title text not null,
  course_name text not null,
  recorded_at timestamptz default now(),
  duration_seconds integer default 0,
  audio_url text not null,
  storage_path text not null,
  status text default 'processing',
  summary text default '',
  action_items jsonb default '[]'::jsonb,
  user_notes text default '',
  transcript text default '',
  -- Opsional: dipakai halaman detail untuk menampilkan sumber audio.
  -- Aplikasi tetap berjalan pada skema minimum PRD tanpa kolom ini.
  audio_source text default 'microphone'
);

alter table public.meetings add column if not exists audio_source text default 'microphone';

create index if not exists meetings_recorded_at_idx
  on public.meetings (recorded_at desc);
create index if not exists meetings_course_idx
  on public.meetings (course_name);

-- RLS: aplikasi personal tanpa auth, jadi anon key boleh mengakses penuh.
alter table public.meetings enable row level security;

drop policy if exists "Allow anon all access on meetings" on public.meetings;
create policy "Allow anon all access on meetings"
  on public.meetings
  for all
  to anon, authenticated
  using (true)
  with check (true);

grant select, insert, update, delete on public.meetings to anon, authenticated;

-- ------------------------------------------------------------
-- 2. Bucket Storage 'recordings' + policy
-- ------------------------------------------------------------
insert into storage.buckets (
  id,
  name,
  public,
  file_size_limit,
  allowed_mime_types
)
values (
  'recordings',
  'recordings',
  true,
  52428800, -- 50 MB per file
  array[
    'audio/webm',
    'audio/ogg',
    'audio/opus',
    'audio/mpeg',
    'audio/mp4',
    'audio/x-m4a',
    'audio/wav',
    'audio/x-wav',
    'audio/aac'
  ]::text[]
)
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Public read recordings" on storage.objects;
create policy "Public read recordings"
  on storage.objects
  for select
  to anon, authenticated
  using (bucket_id = 'recordings');

drop policy if exists "Anon upload recordings" on storage.objects;
create policy "Anon upload recordings"
  on storage.objects
  for insert
  to anon, authenticated
  with check (
    bucket_id = 'recordings'
    and name ~* '\.(webm|mp3|wav|m4a|ogg)$'
  );

drop policy if exists "Anon update recordings" on storage.objects;
create policy "Anon update recordings"
  on storage.objects
  for update
  to anon, authenticated
  using (bucket_id = 'recordings')
  with check (
    bucket_id = 'recordings'
    and name ~* '\.(webm|mp3|wav|m4a|ogg)$'
  );

drop policy if exists "Anon delete recordings" on storage.objects;
create policy "Anon delete recordings"
  on storage.objects
  for delete
  to anon, authenticated
  using (bucket_id = 'recordings');
