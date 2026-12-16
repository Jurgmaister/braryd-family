# BraRyd familieplanlegger

Familieapp for Jørgen, Hanne, Hedda og Brage: middagsplan, handleliste (med Siri/HomePod og strekkodeskanning), priser fra dagligvarekjedene, oppgaver, kalender, push-varsler og en infoskjerm for TV/nettbrett.

- Nettside: https://jurgmaister.github.io/braryd-family/ (hash-ruting, f.eks. `#/oppgaver`, `#/skjerm`)
- Repo: github.com/Jurgmaister/braryd-family, branch `main`. Push til `main` publiserer automatisk (GitHub Actions `deploy.yml`, ca. 40 s).
- Brukerveiledning og oppsett for hver funksjon: `OPPSETT.md`. Legg til en ny seksjon der når noe nytt krever handling fra Jørgen.
- Skriv alt brukeren ser på norsk bokmål, med enkle ord. Jørgen er ikke utvikler: si nøyaktig hva han må klikke på, og hvilken fil han skal lime inn hvor.

## Teknologi

- Vite + React 19, PWA (`public/sw.js`, `public/manifest.webmanifest`), `base: './'`. Ingen ruter-bibliotek: `App.jsx` leser `location.hash`.
- Supabase: Postgres med RLS, Realtime, Storage og én Edge Function, `braryd` (Deno, «Verify JWT» er av).
- `.env.production` har `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` (offentlig publishable-nøkkel) og `VITE_VAPID_PUBLIC_KEY`. Hemmeligheter ligger bare i Supabase → Edge Functions → Secrets: `KASSALAPP_API_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_PUBLIC_KEY` og eventuelt `VAPID_SUBJECT`. Be aldri om dem, og legg dem aldri i repoet.
- Avhengigheter: `@supabase/supabase-js`, `barcode-detector` (+ `public/zxing_reader.wasm`), `qrcode`, `@fontsource/figtree`.

## Struktur

- `src/data.js`: alle tabeller, hooks (`useTabell` med Realtime), rettigheter (`useRett`, `harRett`, `RETTER`), middager, oppgaver, kalender, innstillinger, skjerminnstillinger (`SKJERM_STANDARD`, `skjermValg`) og oppskriftsbilder (Storage).
- `src/supabase.js`: klienten, `callFunction(action, body)` og `kanalnavn()`. Realtime-kanaler må ha unike navn, ellers kaster supabase-js en feil og siden blir blank.
- `src/pages/`: Uke (middagsplan), Middager, Handleliste, Priser, Oppgaver, Kalender (eksporterer `utvid` for gjentakelser), Innstillinger, Admin, Skjerm (`#/skjerm`, 1920×1080 skalert), SkjermOppsett (`#/infoskjerm`), Login.
- `src/components/`: Sheet (bunnpanel; `lesemodus` deaktiverer skjemaet med fieldset), Icon (egne SVG-ikoner), Toast, Oppskriftsbilder, Strekkodeleser, SkannVare, SendMelding, KunInnsyn, Feilskjerm.
- `public/vaer/`: MET Norges værsymboler (MIT-lisens, filnavn = symbolkoden fra API-et). Infoskjermen bruker ikke emoji, fordi TV-nettlesere viser dem som tomme firkanter.
- `supabase/functions/braryd/index.ts`: alle serverhandlinger, valgt med `action`. Uten innlogging: `siri-legg-til`, `siri-les`, `varsle`, `push-avslutt`. Krever medlem: `priser`, `ean-oppslag`, `skjerm`, `artikkel`, `butikker-naer`, `sok`, `push-abonner`, `push-test`, `push-status` (admin), `send-melding`, `admin-passord` (admin), `hendelse-tildelt`, `oppgave-tildelt`.

## Database (SQL-filer i `supabase/`)

Jørgen kjører filene selv i Supabase → SQL Editor → New query → lim inn → Run. Alle filene kan kjøres flere ganger. Rekkefølge: `schema.sql`, `priser.sql`, `lagrede_lister.sql`, `familie.sql`, `familie2.sql`, `admin.sql`, `familie3.sql`, `familie4.sql`, `priser2.sql`, `strekkoder.sql`, `skjerm.sql`, `oppskriftsbilder.sql`, `varsler_cron.sql`.

- RLS bruker `er_medlem()`, `har_rett('middag'|'handle'|'oppgaver'|'kalender'|'push')` og `er_admin()`. Jørgen er eneste admin.
- Nye kolonner skal tåle at SQL-en ikke er kjørt ennå: appen sjekker om kolonnen finnes og viser «Kjør xxx.sql i Supabase først».
- `pris_cache` brukes også til mellomlagring på serveren: nøklene `skjerm:rss:<kilde>` for nyheter og `skjerm:artikkel:<url>` for NRK-saker.
- Storage-bøtta `oppskrifter` er privat og vises med signerte URL-er.

## Når serverfunksjonen er endret

Jørgen må oppdatere den selv: Supabase → Edge Functions → braryd → Code → lim inn hele `supabase/functions/braryd/index.ts` → Deploy. Si alltid fra om det, og om det trengs SQL.

## Eksterne tjenester

- Kassalapp (priser): 60 kall/min. Funksjonen holder seg til 50/min (`ForMangeKall`), og klienten henter i runder med 45 s pause. `PRIS_VERSJON` i cachen må økes når matchingen endres.
- Entur Journey Planner v3 (buss): header `ET-Client-Name: jurgmaister-braryd`. Standard holdeplass er Myren `NSR:StopPlace:32071`, ca. 70 m fra Vatnaneset 5. Linje 42 er innom begge plattformene med de samme turene, så avgangene grupperes etter reisemål og hver tur vises én gang.
- MET locationforecast 2.0 `complete` (vær, med vindkast): krever User-Agent med kontaktinfo.
- BIR (tømmedager): ikke noe åpent API. `tomming()` i funksjonen bruker adressesøket `bir.no/api/search/AddressSearch?q=` (gir `Id`) og leser HTML-en på `bir.no/adressesoek/toemmekalender/?rId=<Id>` (`month-container` → `month-title` «Desember 2026», `category-row` med ikonfilnavn som avfallstype, `date-item-date` «16. des»). Lagres i `pris_cache` som `skjerm:tomming:<adresse>` i 12 timer; ved feil vises forrige svar og nytt forsøk etter en time. Endrer BIR sidene, er det `lesTommekalender()` som må tilpasses. Adressen er `tomme_adresse` i skjerminnstillingene (standard «Vatnaneset 5»).
- NRK RSS: NRK svarer ofte 429 til Supabase. Nyhetene lagres derfor i databasen, NRK spørres høyst hvert 15. minutt per kilde, og etter 429 venter funksjonen 20 minutter. Skjermen åpner aldri nettsider (det finnes ingen tilbakeknapp i kioskmodus): artikler vises som tekst i en popup med QR-kode.
- Web Push med VAPID. Påminnelser sendes av `varsle`, som Supabase pg_cron kaller hvert 5. minutt (`varsler_cron.sql`). GitHub Actions `varsler.yml` er bare en reserve én gang i timen, fordi GitHub kjører planlagte jobber svært uregelmessig. Funksjonen husker hva som er sendt (`sendte_varsler`), så ingenting går to ganger. Påminnelser om oppgaver sendes ikke etter kl. 22.

## Testing

Det er ingen testsuite. Arbeidsmåten så langt:
- `npx vite build` må gå uten feil før hver commit.
- For skjermbilder og klikktester: en egen falsk `@supabase/supabase-js` som holder data i minnet (alias i en lokal `vite.mock.config.js`, som ikke committes) og Playwright med Chrome. Infoskjermen sjekkes i 1920×1080, mobilen i 390×844. På skjermen må ingen kort være kuttet.
- Serverkode syntakssjekkes med `node --experimental-strip-types --check`. Logikk testes ved å kjøre utdrag med falsk `fetch`/`admin`.
- Entur, MET og NRK var ikke tilgjengelige fra testmiljøet, så parsing er testet med eksempelsvar. Be Jørgen om skjermbilde når noe avhenger av ekte data.

## Commits

Skriv commit-meldinger på norsk som beskriver endringen for brukeren. Push til `main` publiserer direkte.

## Status (16. desember 2026)

- `varsler_cron.sql` er kjørt. Det er ikke bekreftet at den nye `index.ts` er deployet (den har `push-status`, feilmeldinger fra push-tjenestene og stopp for påminnelser om natten). Kontroll: `select status_code, content, created from net._http_response order by created desc limit 5;` skal vise status 200 omtrent hvert 5. minutt.
- Testvarsel virker på Jørgens telefon. De andre må slå på varsler i appen (åpnes fra Hjem-skjermen på iPhone). Admin-siden viser hvem som har varsler på.
- Ikke bekreftet med ekte data: at NRK-artikler hentes riktig i lesevisningen på infoskjermen.
- Mulige neste steg som er nevnt: at det skal registreres hvem som krysser av oppgaver på skjermen (i dag registreres skjerm-innloggingen).
- Tømmekort fra BIR på infoskjermen (grenen `skjerm-tommedager`): krever at `index.ts` deployes. Kortet står nede til høyre under bussen (`s-hoyre`); kortet «vær time for time» (`vaer_timer`) er fjernet, været finnes øverst og i værpopupen. Med 5 busser får kortet klassen `s-lav` (uten tittellinje) så høyre kolonne ikke flyter over.
- Kjent: kalenderkortet på skjermen kutter «I morgen» når det er fire avtaler i dag (fantes før tømmekortet).
