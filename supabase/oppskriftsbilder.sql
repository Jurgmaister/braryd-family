-- BraRyd – bilder av oppskrifter på middagene
--   • middager.bilder: liste med bildefiler (i lagringsområdet «oppskrifter»)
--   • bildene er private: bare familien ser dem, og bare de som kan endre middager kan legge til eller fjerne
-- Lim inn hele filen i Supabase: SQL Editor → New query → Run. Kan kjøres flere ganger.

alter table public.middager add column if not exists bilder text[] not null default '{}';

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('oppskrifter', 'oppskrifter', false, 15728640, array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "familien ser oppskriftsbilder" on storage.objects;
drop policy if exists "middag legger til oppskriftsbilder" on storage.objects;
drop policy if exists "middag endrer oppskriftsbilder" on storage.objects;
drop policy if exists "middag sletter oppskriftsbilder" on storage.objects;

create policy "familien ser oppskriftsbilder" on storage.objects for select to authenticated
  using (bucket_id = 'oppskrifter' and public.er_medlem());
create policy "middag legger til oppskriftsbilder" on storage.objects for insert to authenticated
  with check (bucket_id = 'oppskrifter' and public.har_rett('middag'));
create policy "middag endrer oppskriftsbilder" on storage.objects for update to authenticated
  using (bucket_id = 'oppskrifter' and public.har_rett('middag'));
create policy "middag sletter oppskriftsbilder" on storage.objects for delete to authenticated
  using (bucket_id = 'oppskrifter' and public.har_rett('middag'));
