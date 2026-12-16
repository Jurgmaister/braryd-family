# Oppsett av BraRyd familieplanlegger

Ukeplan for middager med minne over hva dere har spist, middagsbibliotek med oppskriftslenker og ingredienser, felles handleliste med kategorier (oppdateres live hos alle), lagrede lister, Siri/HomePod-snarveier og dagens priser per kjede fra Kassalapp.

Samme oppskrift som Alvøen-appen: Supabase (database) + GitHub Pages (nettsiden). Regn med ca. 40 minutter. Ingen programmering trengs.

---

## 1. Databasen (Supabase)

Lag et **eget prosjekt** for familien – ikke bruk Alvøen-prosjektet. Gratisplanen har plass til to prosjekter.

1. **supabase.com → New project**
   - Navn: `braryd`
   - Region: **Stockholm (eu-north-1)**
   - Lagre databasepassordet et trygt sted.
2. **SQL Editor → New query**: lim inn hele `supabase/schema.sql` og trykk **Run**. Du skal få «Success».
3. Ny spørring med familiemedlemmene (e-post og navnet som skal vises i appen), og **Run**:

   ```sql
   insert into public.medlemmer (email, navn) values
     ('jorgen.rydheim@gmail.com', 'Jørgen'),
     ('epost@til.kona', 'Navn'),
     ('epost@til.barna', 'Navn')
   on conflict do nothing;
   ```

## 2. Innlogging for hver person

1. **Authentication → Users → Add user → Create new user**
   - E-post og et passord, huk av **Auto Confirm User**
   - Gjør det for hver i familien (samme e-post som i steg 1).
2. **Authentication → Sign In / Providers** → slå av **Allow new users to sign up**.

Glemt passord: **Authentication → Users** → trykk på personen → sett nytt passord.

## 3. Serverfunksjonen (Siri og tilbud)

1. **Edge Functions → Deploy a new function → Via Editor**
   - Navn: `braryd` (nøyaktig dette)
   - Slett eksempelkoden, lim inn hele `supabase/functions/braryd/index.ts` og trykk **Deploy**.
2. Åpne funksjonen → **Details/Settings** og slå **av** «Verify JWT» / «Enforce JWT verification». Lagre.
   - Merk: å endre navnet senere endrer ikke adressen. Har funksjonen fått en annen adresse (slug), legg den inn som `VITE_FUNCTION_NAME` i `.env.production`.
   - Funksjonen sjekker selv Siri-nøkkelen og om du er i familien.

3. **Kassalapp-nøkkel (for priser):** lag en gratis API-nøkkel på **kassal.app/api**. I Supabase: **Edge Functions → Secrets → Add new secret**, navn `KASSALAPP_API_KEY`, verdi = nøkkelen. Nøkkelen er hemmelig og skal bare ligge her, ikke i koden.

## 4. Send meg to verdier

**Project Settings → API Keys**. Send meg:
- **Project URL** (`https://abcdefgh.supabase.co`)
- **Publishable key** (eller **anon public key**)

Begge er offentlige. **Ikke** send `service_role`/secret key. Jeg legger dem i `.env.production`.

## 5. GitHub og nettsiden

Koden ligger i GitHub-prosjektet `Jurgmaister/braryd-family`. Hver gang koden endres, bygges og publiseres appen automatisk.

1. På GitHub: åpne prosjektet → **Settings → Pages → Build and deployment → Source: GitHub Actions**.
2. Appen blir liggende på `https://jurgmaister.github.io/braryd-family/`.
   (Vil du heller ha eget domene, f.eks. `app.braryd.no`, legger vi inn en CNAME-fil og en DNS-peker som for Alvøen.)


## 6. På telefonene

1. Åpne adressen i **Safari** → **Del → Legg til på Hjem-skjerm**. Åpne appen derfra og logg inn.
2. **Innstillinger** (tannhjulet): sjekk navnet ditt, og velg under **Priser** hvilke kjeder dere handler i.

---

## 7. Siri og HomePod

Hver person lager to snarveier på sin egen iPhone. Siri-nøkkelen og adressen finner du i appen under **Innstillinger → Siri og HomePod** (knappene **Kopier nøkkel** og **Kopier adresse**).

### Snarvei 1 – «Handleliste» (legge til varer)

Åpne **Snarveier**-appen → **+** → gi snarveien navnet **Handleliste**.

1. **Spør etter inndata** (Ask for Input) – type Tekst, spørsmål: «Hva skal på listen?»
2. **Hent innhold fra URL** (Get Contents of URL)
   - URL: adressen fra appen (slutter på `/functions/v1/` og navnet på funksjonen)
   - Trykk pila → **Metode: POST**, **Forespørselsinnhold: JSON**
   - Legg til tre tekstfelt:
     - `action` = `siri-legg-til`
     - `nokkel` = nøkkelen din
     - `tekst` = variabelen **Gitt inndata** (Provided Input)
3. **Les tekst** (Speak Text) → **Innhold fra URL**

Bruk: «Hei Siri, handleliste» → «Melk og egg og to agurker». Siri svarer «La til melk, egg og agurker.» Varene får kategori automatisk.

### Snarvei 2 – «Hva skal vi handle» (lese opp listen)

1. **Hent innhold fra URL**: samme adresse, POST, JSON med `action` = `siri-les` og `nokkel` = nøkkelen din
2. **Les tekst** → **Innhold fra URL**

### HomePod

Snarveiene virker på HomePod når **Personlige forespørsler** er slått på: **Hjem-appen → HomePod-en → Innstillinger → Personlige forespørsler**, og telefonen er i nærheten på samme nett.

### Tips

- Si «og» mellom varene. Siri setter sjelden inn komma.
- Har dere en liste i Påminnelser som heter «Handleliste», kan Siri velge den i stedet. Gi i så fall snarveien et annet navn, f.eks. «BraRyd».
- Nøkkelen er personlig. Lag en ny under Innstillinger hvis en telefon blir borte, og oppdater snarveien.

---

## Slik virker det

**Ukeplan.** Trykk på en dag for å velge middag. Skriver du et nytt navn, lagres middagen i biblioteket. Hurtigvalg: Rester, Spiser ute, Takeaway, Pizzafredag. «Lenge siden sist» foreslår middager dere har hatt flere ganger, men ikke den siste måneden. Knappen nederst legger ingrediensene for resten av uka på handlelisten (hopper over det som allerede står der).

**Middager.** Alt dere har spist, med antall ganger og når sist. Hver middag kan ha lenke til oppskrift, ingredienser (én per linje), notat og favorittstjerne. Sorter på mest spist, sist spist, lenge siden, A–Å eller favoritter.

**Handleliste.** Én vare om gangen – komma kan brukes i navnet («Ost, revet»). Flere på en gang skilles med semikolon: «melk; 2 agurk; brød». Varene sorteres i kategorier i den rekkefølgen man går i butikken. Endrer du kategori på en vare, husker appen det neste gang. Trykk på sirkelen når varen er i kurven. Liste-knappen øverst henter fram lagrede lister (f.eks. «Fast ukehandel»), og appen husker da hvilken liste dere jobber i. Lagre-knappen har en meny: oppdater den listen dere er i, en annen lagret liste, eller lagre som ny liste. Alt som står på listen lagres, også det som ligger i kurven. Hver vare viser de tre billigste kjedene i dag, med rødt ved prisfall.

**Priser.** Dagens priser fra Kassalapp (nettbutikkenes priser). «Handlelisten» viser hva hele listen koster i hver kjede, varer med prisfall de siste ukene, og de billigste kjedene per vare (sammenlignet på kilo- eller literpris når den finnes). «Søk» finner en vare på tvers av kjedene. Prisene mellomlagres i 12 timer, og oppdater-knappen henter på nytt. Ukens kundeaviser er ikke med.

Kategoriene og stikkordene ligger i tabellene `kategorier` og `kategori_ord` i Supabase og kan endres der.

---

## Bytte fra tilbud (Tjek) til priser (Kassalapp)

Gjelder hvis du satte opp appen før priser kom inn:

1. **SQL Editor → New query**: lim inn hele `supabase/priser.sql` og **Run**.
2. **Edge Functions → Secrets**: legg til `KASSALAPP_API_KEY` med nøkkelen fra kassal.app/api.
3. **Edge Functions → braryd → Code**: erstatt koden med hele `supabase/functions/braryd/index.ts` og trykk **Deploy**. «Verify JWT» skal fortsatt være av.

## Lagre som (oppdatere lagrede lister)

Kjør `supabase/lagrede_lister.sql` én gang i **SQL Editor → New query → Run**. Da husker appen for hele familien hvilken lagret liste dere jobber i. Uten den virker «lagre som» likevel, men hver telefon husker det for seg.

---

## Oppgaver, kalender og push-varsler

1. **SQL Editor → New query**: lim inn hele `supabase/familie.sql` og **Run**.
2. **Edge Functions → Secrets**: legg inn `VAPID_PUBLIC_KEY` og `VAPID_PRIVATE_KEY` fra nøkkelfilen (BraRyd-push-nokler-HEMMELIG.txt). Filen skal ikke i GitHub.
3. **Edge Functions → braryd → Code**: erstatt koden med hele `supabase/functions/braryd/index.ts` og **Deploy**. «Verify JWT» skal fortsatt være av.
4. På hver telefon: åpne BraRyd fra Hjem-skjermen → **Innstillinger → Varsler på denne telefonen → Slå på varsler** → **Send testvarsel**.

Arbeidsflyten **Send varsler** på GitHub kaller funksjonen hvert kvarter. GitHub kan forsinke den med 5–20 minutter, så varsler kommer omtrent til tiden.

**Oppgaver.** Gi en oppgave til en person eller «hvem som helst», med frist og gjentakelse (engangs, hver dag, hver uke, annenhver uke, hver måned). Når en fast oppgave krysses av, kommer den tilbake med ny frist. Den som får en oppgave av noen andre får push. Kl. 07 får den ansvarlige varsel om oppgaver med frist i dag, og kl. 08 dagen etter fristen kommer varsel hvis den ikke er gjort (oppgaver uten ansvarlig varsler alle).

**Kalender.** Felles familiekalender og én per person, med filter øverst. Avtaler, treninger (gjerne ukentlig), bursdager (årlig, viser alder hvis fødselsår er lagt inn) og flerdagers hendelser. Push-varsel før start, eller for heldagshendelser og bursdager kl. 08 samme dag / kl. 18 dagen før / en uke før. Bursdager varsles til hele familien, personlige hendelser til den det gjelder.

**Melding.** Bjella øverst sender en push-melding til hele familien eller én person.

---

## Ukedager, påminnelser, pause og flere varsler

Kjør `supabase/familie2.sql` i **SQL Editor → New query → Run**, og oppdater funksjonen (**Edge Functions → braryd → Code**, lim inn `supabase/functions/braryd/index.ts`, **Deploy**).

- **Oppgaver på bestemte ukedager:** velg «Bestemte ukedager» og trykk dagene (eller «Hverdager»/«Helg»). Neste frist blir neste valgte dag.
- **Push-påminnelse:** slå av/på per oppgave og velg klokkeslett. Varsel kommer på fristdagen, og igjen dagen etter hvis den ikke er gjort.
- **Pause:** åpne oppgaven → «Sett på pause», eventuelt til en dato. Oppgaven flyttes til «På pause» og sender ingen varsler. Starter den igjen (selv eller på datoen), flyttes en passert frist til neste gang.
- **Flere varsler i kalenderen:** inntil tre push-varsler per hendelse. Bursdager får som standard samme dag kl. 08, dagen før kl. 18 og en uke før kl. 08.

---

## Admin og tilganger

Kjør `supabase/admin.sql` i **SQL Editor → New query → Run** (etter `familie2.sql`), og oppdater funksjonen (**Edge Functions → braryd → Code**, lim inn `supabase/functions/braryd/index.ts`, **Deploy**).

`admin.sql` gjør `jorgen.rydheim@gmail.com` til admin. Admin finner **Admin** under **Innstillinger**:

- **Tilganger per person:** sende push-meldinger, endre oppgaver, kalender, middager og handleliste. Av = kun innsyn i den delen. Tilgangen sjekkes i databasen, så den gjelder uansett hvordan man prøver å endre (også Siri for handlelisten). Oppgaver som er gitt til personen selv kan alltid krysses av.
- **Nytt passord:** sett et nytt passord for en person (eller trykk «Lag et»). Har personen ikke innlogging ennå, blir den laget.

Nye familiemedlemmer legges fortsatt inn i `medlemmer`-tabellen (steg 1). De får alle tilganger til admin skrur av.

---

## Flere personer på én oppgave

Kjør `supabase/familie3.sql` i **SQL Editor → New query → Run** (etter `admin.sql`), og oppdater funksjonen (**Edge Functions → braryd → Code**, lim inn `supabase/functions/braryd/index.ts`, **Deploy**).

Under «Hvem» kan du nå velge flere. Alle får varsel når de får oppgaven, og alle får påminnelsene. Når én av dem krysser av, er oppgaven gjort for alle (og faste oppgaver kommer tilbake til de samme personene). Eksisterende oppgaver beholder personen de hadde.

---

## Flere personer på én kalenderaktivitet

Kjør `supabase/familie4.sql` i **SQL Editor → New query → Run** (etter `familie3.sql`), og oppdater funksjonen (**Edge Functions → braryd → Code**, lim inn `supabase/functions/braryd/index.ts`, **Deploy**).

Under «Hvem gjelder det» kan du velge flere personer, eller «Hele familien». De som legges til får push med en gang, og alle får påminnelsene. Aktiviteten vises i kalenderen til hver av dem (filteret øverst), med en fargestrek per person.

---

## Riktigere varer og anbefalt butikk

Oppdater funksjonen (**Edge Functions → braryd → Code**, lim inn `supabase/functions/braryd/index.ts`, **Deploy**). Ingen SQL denne gangen. Prisene hentes på nytt automatisk første gang.

- **Riktig vare før billigste:** søkeordet må stå som eget ord eller sist i et ord («Kremfløte» for fløte), ikke først («Fløtesaus»). Babymat, sauser, snacks, dyremat og lignende tas bort når det finnes vanlige varer, og varer i en annen kategori enn flertallet (f.eks. «Barnemat» når du søker bananer) filtreres bort. Noen vanlige ord søkes bredere (fløte → kremfløte/matfløte, melk → lett-/helmelk, ost → Norvegia/Jarlsberg/hvitost).
- **Rettferdig sammenligning:** når pakningene er ulike store, sammenlignes og vises kilo-/literpris (f.eks. «KIWI 98,75/kg»), ellers hyllepris.
- **Anbefalt butikk** øverst i handlelisten: billigste butikk for hele listen, eller to butikker hvis det sparer minst 15 kr / 5 %. Trykk på kortet for å se hvilke varer som kjøpes hvor.
- **Samme vare i alle kjeder:** finnes den mest relevante varen (samme strekkode/EAN) i minst tre kjeder, sammenlignes akkurat den, så prisnivået blir rettferdig (f.eks. Gilde Kjøttdeig 400 g i alle). Kjeder som ikke har varen vises som «har ikke akkurat denne varen» med sitt nærmeste alternativ.
- **Grense hos Kassalapp:** gratisnivået tillater 60 oppslag i minuttet. Funksjonen holder seg på 50 og henter store lister i omganger (appen viser «Henter priser 12 av 35 …» og fortsetter av seg selv). Utvidede søk og ekstra oppslag brukes bare når det trengs.

---

## Butikker i nærheten og to-butikk-forslag

Kjør `supabase/priser2.sql` i **SQL Editor → New query → Run**, og oppdater funksjonen (**Edge Functions → braryd → Code**, lim inn `supabase/functions/braryd/index.ts`, **Deploy**). SQL-filen velger KIWI, REMA 1000, Obs og MENY som kjeder.

- **Innstillinger → Priser og butikker:** «Bruk min posisjon» og en glider for avstand (0–50 km). Appen slår opp butikkene i nærheten hos Kassalapp og viser avstand til nærmeste butikk per kjede. Valgte kjeder uten butikk innenfor avstanden tas ikke med.
- **Alle valgte kjeder vises** på hver vare (ikke bare de tre billigste). «≈» betyr at kjeden ikke har akkurat samme vare, og prisen er for nærmeste alternativ.
- **Obs/Extra/Mega:** har ikke Kassalapp egen pris for kjeden, brukes Coops nettpris.
- **Priser-fanen:** «Hele listen i én butikk» for alle valgte kjeder, og «Billigst i to butikker» med de tre beste kombinasjonene og hva som kjøpes hvor. Varer en kjede mangler regnes med vanlig pris (median) i de andre, så summene kan sammenlignes.

---

## Skann varer til handlelisten

Kjør `supabase/strekkoder.sql` i **SQL Editor → New query → Run**, og oppdater funksjonen (**Edge Functions → braryd → Code**, lim inn `supabase/functions/braryd/index.ts`, **Deploy**).

Strekkode-knappen øverst i handlelisten åpner kameraet (samme skanner som i Alvøen-appen). Varen slås opp i Kassalapp (norske varenavn), ellers i Open Food Facts. Du kan endre navnet før den legges på listen, og appen husker navnet til neste gang samme strekkode skannes. Skannede varer får pris for akkurat den varen i hver kjede. Etter hver vare er skanneren klar for neste; trykk «Ferdig» når du er ferdig.

På iPhone må BraRyd få tilgang til kameraet første gang (spørsmål fra Safari/appen).

---

## Skjermvisning (TV eller nettbrett)

Oppdater funksjonen (**Edge Functions → braryd → Code**, lim inn `supabase/functions/braryd/index.ts`, **Deploy**). Ingen SQL og ingen nye nøkler.

Åpne **https://jurgmaister.github.io/braryd-family/#/skjerm** på TV-en eller nettbrettet og logg inn. Siden er laget for 1920×1080 og skalerer seg til skjermen. Den viser klokke og dato, været nå og de neste dagene, kalenderen for i dag og de kommende dagene, ukens middager, neste bussavganger fra Myren i hver retning (sanntid fra Entur/Skyss) og nyheter fra NRK og NRK Vestland som bytter hvert 12. sekund.

- Bussen oppdateres hvert 30. sekund, været hvert 15. minutt og nyhetene hvert 10. minutt.
- **Velg hva som vises:** Innstillinger → **Infoskjerm**. Skru av og på vær, kalender, middager, buss, tømmedager og nyheter, velg holdeplass, antall avganger, hvor mange dager kalenderen viser og nyhetskilder. Endringene vises på skjermen med en gang, og siden har en levende forhåndsvisning. Krever at **skjerm.sql** er kjørt (SQL Editor → New query → lim inn → Run).
- **Trykk på været eller en nyhet** for detaljer: været time for time neste døgn som på yr (temperatur, nedbør, vind med kast og retning, sol opp og ned) og ni dager frem, eller alle nyhetene med ingress. Lukkes med ✕, trykk utenfor eller av seg selv etter 90 sekunder.
- Hvis nyhetene ikke kommer, står årsaken nederst på skjermen. Nyhetene lagres i databasen og hentes fra NRK høyst hvert 15. minutt; ber NRK oss vente (429), venter appen 20 minutter og viser de forrige nyhetene så lenge.
- Adressen kan fortsatt overstyre holdeplass og sted for været, f.eks. `#/skjerm?stopp=NSR:StopPlace:32076` eller `&lat=60.34&lon=5.19`.
- Tips: lag en egen innlogging for skjermen med kun innsyn under Admin.

---

## Bilder av oppskrifter

Kjør **`supabase/oppskriftsbilder.sql`** i SQL Editor (New query → lim inn → Run). Den lager et privat lagringsområde («oppskrifter») og en kolonne for bildene på middagene. Ingen ny funksjon trengs.

- Åpne en middag (under **Middager**, eller trykk på «Legg til oppskrift, bilder og ingredienser» når du har trykket på en dag i ukeplanen) → **Legg til bilde**. På mobilen kan du ta bilde av kokeboka eller velge fra bildene dine. Flere bilder per middag går fint.
- Bildene gjøres mindre før de lastes opp (maks 2000 px), så de tar lite plass. Gratisplanen i Supabase har 1 GB lagring – det holder til flere tusen bilder.
- Bildene vises i ukeplanen når du trykker på dagen. Trykk på et bilde for å se det stort; sveip eller bruk pilene for neste.
- Bare familien kan se bildene, og bare de som kan endre middager kan legge til eller fjerne dem.

---

## Oppgaver: rask registrering

Øverst under **Oppgaver** er det en egen rad: skriv oppgaven, velg **Tildelt til** og **Frist**, og trykk + eller Enter. Oppgaven legges rett i listen, feltet tømmes og er klart for neste. Personen du valgte, huskes til neste gang, og den som får oppgaven, får varsel. Fristen står i en egen kolonne til høyre i listen.

- «Flere personer …» i Tildelt til, eller «Flere valg» under raden, åpner det vanlige skjemaet med det du har skrevet – der setter du gjentakelse, ukedager, påminnelse og notat. +-knappen øverst virker som før.
- Oppgaver lagt inn raskt får push-påminnelse kl. 07 på fristdagen (som standard i skjemaet).
- Ingen SQL eller ny funksjon trengs.

---

## Infoskjerm: «i dag»-visning

Skjermen viser nå bare det som gjelder i dag: **kalenderen i dag** (og kort om i morgen), **middagen i dag** (og i morgen) og **oppgavene i dag** (over fristen og med frist i dag; ledig plass fylles med de neste). Trykk på et kort for detaljer:

- **Kalender:** dagene fremover (7, 14 eller 30 dager – velges under Innstillinger → Infoskjerm).
- **Middag:** denne og neste uke, med dagens notat.
- **Oppgaver:** alle åpne oppgaver gruppert som i appen.

**Kryss av på skjermen:** trykk på ringen foran en oppgave – både på skjermen og i detaljvisningen. «Angre» vises i 8 sekunder. Samme regler som i appen: innloggingen på skjermen kan krysse av alle oppgaver hvis den har tilgang til Oppgaver (Admin), ellers bare sine egne. Den som er logget inn på skjermen, står som den som gjorde oppgaven.

Værsymbolene er nå MET Norges egne (de samme som på yr.no, MIT-lisens, ligger i `public/vaer`), og ikonene på kortene er tegnet i appen – emoji ble vist som tomme firkanter på TV-er uten emoji-skrift. «Oppgaver i dag» kan skrus av og på under Innstillinger → Infoskjerm. Ingen SQL eller ny funksjon trengs.

---

## Infoskjerm: hele nyhetssaken i popupen

Skjermen åpner ikke lenger nettsider (på TV eller nettbrett i fullskjerm finnes det ingen tilbakeknapp). Når du trykker på en nyhet, hentes hele saken fra nrk.no som tekst og vises i popupen. Nederst står en QR-kode – skann den for å lese saken på mobilen. Får vi ikke hentet saken (f.eks. hvis NRK ber oss vente), vises ingressen og QR-koden.

Krever at funksjonen oppdateres (**Edge Functions → braryd → Code**, lim inn `supabase/functions/braryd/index.ts`, **Deploy**). Sakene mellomlagres i 6 timer, og bare lenker til nrk.no hentes.

---

## Varsler som kommer i tide (Supabase-klokke)

GitHub kjører planlagte jobber når det passer dem – «hvert kvarter» ble i praksis 1–3 ganger i døgnet, så påminnelser om oppgaver og avtaler kom timer for sent eller ble hoppet over. Nå kaller Supabase selv funksjonen hvert 5. minutt.

1. Kjør **`supabase/varsler_cron.sql`** i SQL Editor (New query → lim inn → Run).
2. Oppdater funksjonen (**Edge Functions → braryd → Code**, lim inn `index.ts`, **Deploy**).

GitHub-jobben er beholdt som reserve én gang i timen. Påminnelser om oppgaver sendes ikke etter kl. 22 – da kommer de neste morgen.

**Feilsøking:** Under **Admin** står det for hver person om varsler er slått på, og på hvor mange enheter. «Send testvarsel» under Innstillinger forteller nå hva som er galt hvis varselet ikke går. Den som får en oppgave uten å ha varsler på, nevnes i meldingen når oppgaven lagres.

---

## Infoskjerm: tømmedager fra BIR

Oppdater funksjonen (**Edge Functions → braryd → Code**, lim inn hele `supabase/functions/braryd/index.ts`, **Deploy**). Ingen SQL og ingen nye nøkler.

Skjermen har nå et kort **Tømming** nede til høyre, under bussen. Kortet «vær time for time» som sto der, er fjernet. Været vises fortsatt øverst, og trykker du på det, får du time for time og dagene fremover som før. Det viser neste tømming av matavfall, restavfall, papir og glass for Vatnaneset 5. Dagen før tømming lyser kortet opp: det får oransje ramme og overskriften «Sett ut dunken i kveld!», og avfallstypen som tømmes i morgen, er fylt med oransje. På selve tømmedagen er det ingen markering, siden det da som regel er for sent. Trykk på kortet for å se tømmekalenderen for de neste månedene.

- Datoene hentes fra tømmekalenderen på bir.no (den samme som BIR-appen viser), høyst to ganger i døgnet. Flytting på grunn av helligdager er tatt med.
- **Innstillinger → Infoskjerm:** skru «Tømmedager (BIR)» av og på, og endre adressen under **Tømmedager** hvis dere flytter.
- Bussen viser nå 1–3 avganger per retning (velges under Innstillinger → Infoskjerm). Hadde dere valgt 4 eller 5, vises 3.
- Får vi ikke kontakt med BIR, vises datoene vi hentet sist. Funksjonen prøver igjen etter en time.
