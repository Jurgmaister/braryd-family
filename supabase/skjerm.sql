-- BraRyd – innstillinger for infoskjermen (#/skjerm)
--   • hvilke deler som vises, holdeplass, antall busser, kalenderdager og nyhetskilder
--   • endringer vises på skjermen med en gang (sanntid)
-- Lim inn hele filen i Supabase: SQL Editor → New query → Run. Kan kjøres flere ganger.

alter table public.innstillinger add column if not exists skjerm jsonb not null default '{}'::jsonb;

do $$
begin
  begin alter publication supabase_realtime add table public.innstillinger; exception when duplicate_object then null; end;
end $$;
