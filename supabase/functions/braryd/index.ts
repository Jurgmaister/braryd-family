// BraRyd familieplanlegger – serverfunksjon (Supabase Edge Function, navn: "braryd")
//
// Handlinger:
//   siri-legg-til  – legger varer på handlelisten fra Siri-snarveien. Krever Siri-nøkkel.
//                    POST {"action":"siri-legg-til","nokkel":"…","tekst":"melk, egg og brød"}
//                    (eller GET ?action=siri-legg-til&nokkel=…&tekst=…)
//   siri-les       – leser opp det som står igjen på handlelisten. Krever Siri-nøkkel.
//   priser         – dagens priser per kjede for en liste varenavn (fra Kassalapp), med 12 timers mellomlager.
//                    POST {"action":"priser","navn":["Melk","Kjøttdeig"],"force":false}. Kun familiemedlemmer.
//   sok            – søk etter en vare på tvers av kjedene (fra Kassalapp). Kun familiemedlemmer.
//   ean-oppslag    – slår opp en skannet strekkode {ean} i Kassalapp: navn, bilde og pris i hver kjede.
//   skjerm         – data til skjermvisningen: bussavganger (Entur), værmelding (MET/yr), nyheter (NRK) og tømmedager (BIR). {stopp, lat, lon, tomming: adresse}
//   butikker-naer  – hvilke kjeder har butikk innenfor {lat, lng, km} (fra Kassalapp). Lagres i innstillinger.
//   push-abonner   – lagrer push-abonnementet for denne telefonen (familiemedlem).
//   push-avslutt   – fjerner et push-abonnement.
//   push-test      – sender et testvarsel til egne enheter.
//   send-melding   – push-melding til hele familien eller én person {til, tittel, tekst}.
//   hendelse-tildelt– varsler dem som er lagt til en kalenderaktivitet {id, nye?: [e-post]}.
//   oppgave-tildelt– varsler dem som har fått en oppgave {id, nye?: [e-post]} (nye = bare de som er lagt til nå).
//   admin-passord  – admin setter nytt passord for et familiemedlem {email, passord}. Kun admin.
//   varsle         – automatiske varsler: oppgaver med frist i dag / over fristen, kalenderhendelser
//                    og bursdager. Kalles hvert kvarter av GitHub Actions. Åpen, men sender aldri dobbelt.
//
// Hemmeligheter (Edge Functions → Secrets): KASSALAPP_API_KEY (fra kassal.app/api),
// VAPID_PUBLIC_KEY og VAPID_PRIVATE_KEY (push-nøklene).
//
// Siri-handlingene svarer med vanlig tekst, slik at snarveien kan lese svaret høyt.
// SUPABASE_URL og SUPABASE_SERVICE_ROLE_KEY settes automatisk av Supabase.
// «Verify JWT» må være AV for denne funksjonen (den sjekker tilgang selv).

import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

const KASSAL = "https://kassal.app/api/v1";
const MAKS_ALDER = 12 * 3600_000; // priser i mellomlageret regnes som ferske i 12 timer

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { ...cors, "Content-Type": "application/json" } });
}
function text(body: string, status = 200) {
  return new Response(body, { status, headers: { ...cors, "Content-Type": "text/plain; charset=utf-8" } });
}

// ---------- Tekst fra Siri → varer ----------
const ENHETER = "stk|stykk|pk|pakke|pakker|pose|poser|boks|bokser|flaske|flasker|liter|l|dl|kg|kilo|g|gram|hg|brett|kartong|kartonger|glass|beger|bunt|nett";
const TALL_ORD: Record<string, string> = { en: "1", ett: "1", ei: "1", to: "2", tre: "3", fire: "4", fem: "5", seks: "6", sju: "7", syv: "7", åtte: "8", ni: "9", ti: "10", tolv: "12" };

export function tolkVarer(input: string): { navn: string; antall: string }[] {
  return input
    .replace(/[.!?]+$/g, "")
    .split(/\s*(?:,|;|\n|\bog\b|\bpluss\b)\s*/i)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((del) => {
      let navn = del;
      let antall = "";
      const m = del.match(new RegExp(`^(\\d+(?:[.,]\\d+)?|${Object.keys(TALL_ORD).join("|")})\\s*(${ENHETER})?\\.?\\s+(.+)$`, "i"));
      if (m) {
        const tall = TALL_ORD[m[1].toLowerCase()] ?? m[1];
        antall = m[2] ? `${tall} ${m[2].toLowerCase()}` : tall;
        navn = m[3];
      }
      navn = navn.charAt(0).toUpperCase() + navn.slice(1);
      return { navn, antall };
    });
}

function liste(ord: string[]) {
  if (ord.length <= 1) return ord.join("");
  return `${ord.slice(0, -1).join(", ")} og ${ord[ord.length - 1]}`;
}

async function medlemFraNokkel(nokkel: string | null) {
  if (!nokkel || !/^[0-9a-f-]{36}$/i.test(nokkel.trim())) return null;
  const { data } = await admin.from("siri_nokler").select("email").eq("nokkel", nokkel.trim()).maybeSingle();
  return data?.email ?? null;
}

async function siriLeggTil(nokkel: string | null, tekst: string) {
  const email = await medlemFraNokkel(nokkel);
  if (!email) return text("Siri-nøkkelen virker ikke. Hent en ny i BraRyd under Innstillinger.", 401);
  if (!(await harRett(email, "handle"))) return text("Du har bare innsyn i handlelisten. Spør Jørgen om tilgang.");
  const varer = tolkVarer(tekst || "");
  if (!varer.length) return text("Jeg fikk ikke med meg noen varer. Prøv igjen.");

  // Unngå dobbelt opp: øk ikke, bare hopp over varer som allerede står på listen (ikke kjøpt).
  const { data: finnes } = await admin.from("handleliste").select("navn").eq("kjopt", false);
  const eksisterer = new Set((finnes ?? []).map((v) => v.navn.toLowerCase()));
  const nye = varer.filter((v) => !eksisterer.has(v.navn.toLowerCase()));
  const sto = varer.filter((v) => eksisterer.has(v.navn.toLowerCase()));

  if (nye.length) {
    const { error } = await admin.from("handleliste").insert(
      nye.map((v) => ({ navn: v.navn, antall: v.antall, kilde: "siri", lagt_til_av: email })),
    );
    if (error) return text("Noe gikk galt. Varene ble ikke lagt til.", 500);
  }
  const deler: string[] = [];
  if (nye.length) deler.push(`La til ${liste(nye.map((v) => v.navn.toLowerCase()))}.`);
  if (sto.length) deler.push(`${liste(sto.map((v) => v.navn))} sto allerede på listen.`);
  return text(deler.join(" "));
}

async function siriLes(nokkel: string | null) {
  const email = await medlemFraNokkel(nokkel);
  if (!email) return text("Siri-nøkkelen virker ikke. Hent en ny i BraRyd under Innstillinger.", 401);
  const { data } = await admin.from("handleliste").select("navn, antall").eq("kjopt", false).order("kategori").order("opprettet");
  const varer = data ?? [];
  if (!varer.length) return text("Handlelisten er tom.");
  const navn = varer.map((v) => (v.antall ? `${v.antall} ${v.navn.toLowerCase()}` : v.navn.toLowerCase()));
  return text(`${varer.length === 1 ? "Det står én ting" : `Det står ${varer.length} ting`} på handlelisten: ${liste(navn)}.`);
}

// ---------- Tilgang ----------
async function medlemEpost(req: Request): Promise<string | null> {
  const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!token || token.split(".").length !== 3) return null; // publiserbar nøkkel ≠ innlogget bruker
  const { data, error } = await admin.auth.getUser(token);
  const email = data?.user?.email?.toLowerCase();
  if (error || !email) return null;
  const { data: m } = await admin.from("medlemmer").select("email").ilike("email", email).maybeSingle();
  return m ? m.email.toLowerCase() : null;
}

// Tilgang per person (admin.sql). Mangler kolonnene, har alle tilgang.
async function harRett(email: string, rett: "push" | "handle" | "oppgaver" | "kalender" | "middag") {
  const { data } = await admin.from("medlemmer").select("*").ilike("email", email).maybeSingle();
  if (!data) return false;
  if (data.admin) return true;
  const v = data[`kan_${rett}`];
  return v === undefined ? true : Boolean(v);
}

// ---------- Treff mellom varenavn og produktnavn ----------
const BOKSTAV = "a-z0-9æøåéèäöü";
const FYLLORD = new Set(["og", "med", "i", "til", "av", "en", "ett", "ei", "for", "uten", "fersk", "ferske", "stor", "liten", "små"]);
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export const normaliser = (s: string) => (s || "").toLowerCase().normalize("NFC").replace(/\s+/g, " ").trim();


// ---------- Relevans: finne riktig vare, ikke bare billigste ----------
// Norske sammensatte ord har hovedordet sist. Søkeordet passer derfor best som eget ord («Fløte»)
// eller sist i et ord («Kremfløte»), og dårligst først i et ord («Fløtesaus», «Melkesjokolade»).
const BOYNING = "(?:er|r|ene|ne|en|e|et|a)?";
const TREFF_HEL = 3, TREFF_SIST = 2, TREFF_FORST = 1;

// Ord som betyr at produktet er noe annet enn råvaren (med mindre søket selv inneholder ordet)
const STOY = [
  "saus", "sauce", "pudding", "dressing", "dip", "chips", "smoothie", "suppe", "gryte", "pålegg", "snacks",
  "kake", "kaker", "mix", "miks", "krydder", "krydderblanding", "marinade", "mysost", "prim", "topping", "pulver",
  "drikk", "juice", "nektar", "sjokolade", "godteri", "yoghurt", "is", "iskrem", "kjeks", "bar", "barer", "puré",
  "barnemat", "grøt", "måneder", "mnd", "hund", "hunde", "katt", "katte", "valp", "dyrefôr", "fôr", "godbit", "godbiter",
  "shampoo", "såpe", "lotion", "krem", "deodorant", "vaskemiddel", "duft", "lys", "te",
];
const BABYMERKER = ["ella", "ellas", "småfolk", "hipp", "semper", "holle", "nestle", "piccolo", "organix"];

// Vanlige varer der det generelle ordet ofte står først i andre produkter. Søker også på disse.
const UTVID: Record<string, string[]> = {
  "fløte": ["kremfløte", "matfløte"],
  "melk": ["lettmelk", "helmelk"],
  "rømme": ["lettrømme", "seterrømme"],
  "ost": ["norvegia", "jarlsberg", "hvitost"],
  "smør": ["meierismør"],
  "brød": ["grovbrød"],
  "potet": ["poteter"],
  "poteter": ["potet"],
  "løk": ["gul løk"],
  "kylling": ["kyllingfilet"],
  "tomat": ["tomater"],
  "tomater": ["tomat"],
  "egg": ["frittgående egg"],
};

const ordI = (s: string) => normaliser(s).split(/[^a-z0-9æøåéèäöü]+/).filter(Boolean);

function variantRegex(o: string) {
  const v = new Set([o]);
  if (o.length > 4 && o.endsWith("ene")) { v.add(o.slice(0, -3)); v.add(o.slice(0, -2)); }
  if (o.length > 4 && o.endsWith("er")) { v.add(o.slice(0, -2)); v.add(o.slice(0, -1)); }
  if (o.length > 4 && o.endsWith("en")) v.add(o.slice(0, -2));
  return [...v].filter((x) => x.length >= 2).map(escape).join("|");
}

// Hvor godt ett søkeord passer ett ord i produktnavnet (0–3)
function ordTreff(sokeord: string) {
  const v = variantRegex(sokeord);
  const hel = new RegExp(`^(?:${v})${BOYNING}$`);
  const sist = new RegExp(`^[${BOKSTAV}]{2,}(?:${v})${BOYNING}$`);
  const inni = new RegExp(`(?:${v})`);
  return (ord: string) => {
    if (hel.test(ord)) return TREFF_HEL;
    if (sist.test(ord)) return TREFF_SIST;
    if (sokeord.length >= 4 && inni.test(ord)) return TREFF_FORST;
    return 0;
  };
}

type Vurdering = { poeng: number; hode: number; stoy: boolean };

// Lager en vurdering av et produkt for ett eller flere søk (varenavn + utvidelser)
export function lagVurdering(soker: string[]) {
  const sett = soker.map((s) => ordI(s).filter((o) => o.length >= 2 && !FYLLORD.has(o))).filter((o) => o.length);
  const iSok = new Set(sett.flat());
  const regler = sett.map((ord) => ({ ord, test: ord.map(ordTreff) }));
  return (navn: string): Vurdering => {
    const tokens = ordI(navn);
    let best: Vurdering = { poeng: 0, hode: 0, stoy: false };
    for (const r of regler) {
      const per = r.test.map((t) => Math.max(0, ...tokens.map(t)));
      const hode = per[per.length - 1];
      const andre = per.slice(0, -1);
      // Godta når hovedordet treffer, eller når alle de andre ordene treffer («Norvegia ost» → «Norvegia 26 % 1 kg»)
      if (!hode && !(andre.length && andre.every((x) => x >= TREFF_SIST))) continue;
      const ekstra = Math.max(0, tokens.filter((t) => !/^\d/.test(t)).length - r.ord.length);
      const start = tokens.length && r.test[r.test.length - 1](tokens[0]) === TREFF_HEL ? 1 : 0;
      const poeng = hode * 10 + andre.reduce((s, x) => s + x * 3, 0) + start - Math.min(ekstra, 6) * 0.4;
      if (poeng > best.poeng) best = { poeng, hode, stoy: false };
    }
    if (best.poeng > 0) {
      const baby = /\b\d+\s*(?:mnd|måneder|mån)\b/.test(normaliser(navn)) || tokens.some((t) => BABYMERKER.includes(t));
      const stoy = tokens.some((t) => !iSok.has(t) && STOY.some((n) => t === n || (t.length > n.length + 2 && t.endsWith(n) && !iSok.has(n))));
      best.stoy = baby || stoy;
    }
    return best;
  };
}

// Kategorinavnene et produkt ligger i (Kassalapp: liste med {name, depth})
function kategorier(p: any): string[] {
  const k = Array.isArray(p.category) ? p.category : p.category ? [p.category] : [];
  return k.map((c: any) => (typeof c === "string" ? c : c?.name)).filter(Boolean).map((n: string) => n.toLowerCase());
}

// ---------- Kassalapp ----------
// Kassalapp gratis: 60 forespørsler i minuttet. Vi holder oss på 50 og stopper i stedet for å vente,
// så appen kan hente resten litt senere.
const GRENSE_PER_MIN = 50;
const kallTider: number[] = [];
class ForMangeKall extends Error {}

async function kassal(path: string, params: Record<string, string | number | boolean>) {
  const key = Deno.env.get("KASSALAPP_API_KEY");
  if (!key) throw new Error("KASSALAPP_API_KEY mangler i Supabase (Edge Functions → Secrets)");
  const naa = Date.now();
  while (kallTider.length && naa - kallTider[0] > 60_000) kallTider.shift();
  if (kallTider.length >= GRENSE_PER_MIN) throw new ForMangeKall("Grensen per minutt er nådd");
  kallTider.push(naa);
  const qs = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]));
  const res = await fetch(`${KASSAL}${path}?${qs}`, { headers: { Authorization: `Bearer ${key}`, Accept: "application/json" } });
  if (res.status === 429) throw new ForMangeKall("Kassalapp: for mange forespørsler");
  if (res.status === 401) throw new Error("Kassalapp godtok ikke API-nøkkelen (401)");
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Kassalapp svarte ${res.status}`);
  return await res.json();
}

const ENHET: Record<string, string> = { g: "kg", kg: "kg", hg: "kg", ml: "l", cl: "l", dl: "l", l: "l", stk: "stk" };

function tilTreff(p: any, v: Vurdering) {
  const pris = Number(p.current_price);
  const historikk = (p.price_history || [])
    .filter((h: any) => h?.price && h?.date && Date.now() - Date.parse(h.date) < 35 * 86400_000)
    .map((h: any) => Number(h.price));
  const hoyest = historikk.length ? Math.max(...historikk) : null;
  return {
    kode: p.store?.code || "",
    kjede: p.store?.name || "",
    logo: p.store?.logo || "",
    navn: p.name || "",
    merke: p.brand || "",
    pris,
    enhetspris: p.current_unit_price != null ? Number(p.current_unit_price) : null,
    enhet: ENHET[(p.weight_unit || "").toLowerCase()] || "",
    ean: p.ean ? String(p.ean) : null,
    mengde: p.weight != null ? Number(p.weight) : null,
    mengdeEnhet: (p.weight_unit || "").toLowerCase(),
    forpris: hoyest && hoyest > pris * 1.05 ? hoyest : null, // prisfall siste 5 uker
    bilde: p.image || "",
    url: p.url || "",
    oppdatert: p.updated_at || null,
    poeng: Math.round(v.poeng * 10) / 10,
    _kat: kategorier(p),
    _hode: v.hode,
    _stoy: v.stoy,
    _id: p.id ?? `${p.ean}-${p.store?.code}`,
  };
}

// Sammenlign på pris per kg/l når begge har det, ellers på pris.
function billigere(a: any, b: any) {
  if (a.enhetspris && b.enhetspris && a.enhet && a.enhet === b.enhet) return a.enhetspris - b.enhetspris;
  return a.pris - b.pris;
}

export function velgTreff(sok: string, produkter: any[]) {
  const vurder = lagVurdering([sok, ...(UTVID[normaliser(sok)] || [])]);
  let kand = produkter
    .filter((p: any) => p.current_price != null && p.store?.code)
    .map((p: any) => tilTreff(p, vurder(`${p.name} ${p.brand || ""}`)))
    .filter((t: any) => t.poeng > 0);

  // 1) Fjern «noe annet» (saus, babymat, dyremat …) når det finnes vanlige varer
  if (kand.some((t) => !t._stoy)) kand = kand.filter((t) => !t._stoy);
  // 2) Når ordet finnes som eget ord / sist i ord, dropp treff der det bare står først («Fløtesaus»)
  if (kand.filter((t) => t._hode >= TREFF_SIST).length >= 2) kand = kand.filter((t) => t._hode !== TREFF_FORST);
  // 3) Samme kategori som flertallet av de beste treffene (f.eks. «Frukt» for bananer, ikke «Barnemat»)
  const topp = Math.max(0, ...kand.map((t) => t.poeng));
  const beste = kand.filter((t) => t.poeng >= topp - 3);
  const telling = new Map<string, number>();
  for (const t of beste) for (const k of new Set(t._kat as string[])) telling.set(k, (telling.get(k) || 0) + 1);
  const dominerende = [...telling.entries()].filter(([, n]) => beste.length >= 3 && n / beste.length >= 0.6).sort((a, b) => b[1] - a[1]);
  if (dominerende.length) {
    // Den mest spesifikke kategorien som flertallet deler
    const k = dominerende[dominerende.length - 1][0];
    const filtrert = kand.filter((t) => !t._kat.length || t._kat.includes(k));
    if (new Set(filtrert.map((t) => t.kode)).size >= 2) kand = filtrert;
  }

  // Beste treff per kjede: høyest poeng (riktigst vare), deretter billigst
  const perKjede = new Map<string, any>();
  for (const t of kand) {
    const f = perKjede.get(t.kode);
    if (!f || t.poeng > f.poeng + 1 || (Math.abs(t.poeng - f.poeng) <= 1 && billigere(t, f) < 0)) perKjede.set(t.kode, t);
  }
  const rens = ({ _kat, _hode, _stoy, _id, ...t }: any) => t;
  const treff = [...perKjede.values()].sort(billigere).map(rens);
  // Sammenlign på kilo-/literpris bare når pakningene er ulike (ellers på hyllepris)
  const mengder = treff.map((t) => t.mengde).filter((m) => m);
  const ulik = mengder.length >= 2 && Math.max(...mengder) / Math.min(...mengder) > 1.25;
  const sammeEnhet = treff.every((t) => t.enhetspris && t.enhet && t.enhet === treff[0].enhet);
  const basis = ulik && sammeEnhet ? "enhet" : "pris";
  if (basis === "pris") treff.sort((a, b) => a.pris - b.pris);
  const alle = kand.sort((a: any, b: any) => (b.poeng - a.poeng) || billigere(a, b)).slice(0, 60).map(rens);
  return { treff, alle, basis };
}

const PRIS_VERSJON = 3; // øk når utvelgelsen endres, så gamle resultater hentes på nytt

// Velger «referansevaren»: samme vare (EAN) som finnes i flest kjeder blant de mest relevante treffene.
// Da sammenlignes like varer, ikke en liten pakke i én butikk mot en storpakke i en annen.
function velgReferanse(alle: any[]) {
  if (!alle.length) return null;
  const topp = Math.max(...alle.map((t) => t.poeng));
  const grupper = new Map<string, any[]>();
  for (const t of alle) {
    if (!t.ean || t.poeng < topp - 2) continue;
    if (!grupper.has(t.ean)) grupper.set(t.ean, []);
    grupper.get(t.ean)!.push(t);
  }
  const rangert = [...grupper.entries()]
    .map(([ean, l]) => ({ ean, kjeder: new Set(l.map((t) => t.kode)).size, poeng: Math.max(...l.map((t) => t.poeng)), navn: l[0].navn }))
    .sort((a, b) => (b.kjeder - a.kjeder) || (b.poeng - a.poeng));
  return rangert[0] || null;
}

// Kassalapp: samme EAN i alle kjeder
async function prisPerKjede(ean: string, sok: string) {
  const svar = await kassal(`/products/ean/${encodeURIComponent(ean)}`, {});
  return prisPerKjedeFra(svar, ean, sok);
}

function prisPerKjedeFra(svar: any, ean: string, sok: string) {
  const vurder = lagVurdering([sok, ...(UTVID[normaliser(sok)] || [])]);
  const ut: any[] = [];
  for (const p of svar?.data?.products || []) {
    const cp = Array.isArray(p.current_price) ? p.current_price[0] : p.current_price;
    const pris = typeof cp === "number" ? cp : cp?.price;
    if (pris == null || !p.store?.code) continue;
    const t = tilTreff({ ...p, ean, current_price: pris, current_unit_price: typeof cp === "object" ? cp?.unit_price : p.current_unit_price }, vurder(`${p.name} ${p.brand || ""}`));
    const { _kat, _hode, _stoy, _id, ...ren } = t;
    ut.push({ ...ren, samme: true });
  }
  // Én pris per kjede (billigste hvis kjeden har flere)
  const perKjede = new Map<string, any>();
  for (const t of ut) if (!perKjede.has(t.kode) || t.pris < perKjede.get(t.kode).pris) perKjede.set(t.kode, t);
  return [...perKjede.values()].sort((a, b) => a.pris - b.pris);
}

// Skannede varer: pris for akkurat denne strekkoden i hver kjede
async function hentPrisEan(sok: string, ean: string, svar?: any) {
  const data = svar === undefined ? await kassal(`/products/ean/${encodeURIComponent(ean)}`, {}) : svar;
  const like = data ? prisPerKjedeFra(data, ean, "") : [];
  return {
    sok, treff: like, andre: [], alle: like, basis: "pris",
    referanse: like.length ? { ean, navn: like[0].navn } : null, v: PRIS_VERSJON, hentet: new Date().toISOString(),
  };
}

async function hentPris(sok: string) {
  if (sok.startsWith("ean:")) return hentPrisEan(sok, sok.slice(4));
  const produkter = new Map<string, any>();
  const leggTilSok = async (q: string) => {
    const svar = await kassal("/products", { search: q, size: 100 });
    for (const p of svar?.data || []) produkter.set(String(p.id ?? `${p.ean}-${p.store?.code}-${p.name}`), p);
  };
  await leggTilSok(sok);
  let valgt = velgTreff(sok, [...produkter.values()]);
  // Søk bredere (f.eks. fløte → kremfløte/matfløte) bare når første søk ga for få gode treff
  const utvid = UTVID[normaliser(sok)] || [];
  if (utvid.length && valgt.treff.length < 4) {
    for (const q of utvid) await leggTilSok(q);
    valgt = velgTreff(sok, [...produkter.values()]);
  }
  let { treff, basis } = valgt;

  // Samme vare (EAN) i flere kjeder? Sammenlign akkurat den.
  const ref = velgReferanse(valgt.alle);
  if (ref && ref.kjeder >= 2) {
    try {
      // Bruk søkeresultatene når de allerede dekker mange kjeder; ellers ett ekstra oppslag
      let like: any[];
      if (ref.kjeder >= 5) {
        const perKjede = new Map<string, any>();
        for (const t of valgt.alle) if (t.ean === ref.ean && (!perKjede.has(t.kode) || t.pris < perKjede.get(t.kode).pris)) perKjede.set(t.kode, { ...t, samme: true });
        like = [...perKjede.values()].sort((a, b) => a.pris - b.pris);
      } else {
        like = await prisPerKjede(ref.ean, sok);
      }
      if (like.length >= 3) {
        const har = new Set(like.map((t) => t.kode));
        const andre = treff.filter((t: any) => !har.has(t.kode)).map((t: any) => ({ ...t, samme: false }));
        return { sok, treff: like, andre, alle: valgt.alle, basis: "pris", referanse: { ean: ref.ean, navn: like[0].navn }, v: PRIS_VERSJON, hentet: new Date().toISOString() };
      }
    } catch (e) {
      if (e instanceof ForMangeKall) throw e;
      /* ellers: bruk vanlig sammenligning */
    }
  }
  return { sok, treff, andre: [], alle: valgt.alle, basis, referanse: null, v: PRIS_VERSJON, hentet: new Date().toISOString() };
}

async function priser(navnListe: string[], force: boolean) {
  const sokeord = [...new Set((navnListe || []).map(normaliser).filter((n) => n.length >= 3))].slice(0, 40);
  if (!sokeord.length) return json({ resultater: {} });
  const { data: lagret } = await admin.from("pris_cache").select("sok, data, hentet").in("sok", sokeord);
  const resultater: Record<string, any> = {};
  for (const r of lagret ?? []) resultater[r.sok] = r.data;
  const gamle = sokeord.filter((s) => force || !resultater[s] || (resultater[s].v || 0) < PRIS_VERSJON
    || Date.now() - Date.parse(resultater[s].hentet) > MAKS_ALDER);

  // Én og én vare, til grensen per minutt er nådd eller det har gått 60 sekunder. Resten hentes senere.
  const feil: string[] = [];
  const gjenstaar: string[] = [];
  const start = Date.now();
  for (let i = 0; i < gamle.length; i++) {
    const s = gamle[i];
    if (Date.now() - start > 60_000) { gjenstaar.push(...gamle.slice(i)); break; }
    try {
      const data = await hentPris(s);
      resultater[s] = data;
      await admin.from("pris_cache").upsert({ sok: s, data, hentet: data.hentet });
    } catch (e) {
      if (e instanceof ForMangeKall) { gjenstaar.push(...gamle.slice(i)); break; }
      feil.push(`${s}: ${e instanceof Error ? e.message : e}`);
    }
  }
  return json({ resultater, feil, gjenstaar });
}

// Avstand i km mellom to punkter
function avstand(lat1: number, lng1: number, lat2: number, lng2: number) {
  const r = (x: number) => (x * Math.PI) / 180;
  const a = Math.sin(r(lat2 - lat1) / 2) ** 2 + Math.cos(r(lat1)) * Math.cos(r(lat2)) * Math.sin(r(lng2 - lng1) / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(a));
}

// Kjeder med fysisk butikk innenfor radius. Henter nærmeste butikker per kjede vi bryr oss om.
const DAGLIGVAREKJEDER = ["KIWI", "REMA_1000", "MENY_NO", "SPAR_NO", "JOKER_NO", "COOP_EXTRA", "COOP_MEGA", "COOP_PRIX",
  "COOP_OBS", "COOP_MARKED", "BUNNPRIS", "NAERBUTIKKEN", "MATKROKEN", "EUROPRIS_NO"];
async function butikkerNaer(lat: number, lng: number, km: number) {
  const resultat: Record<string, any> = {};
  for (const gruppe of DAGLIGVAREKJEDER) {
    const svar = await kassal("/physical-stores", { lat, lng, km: Math.max(1, km), group: gruppe, size: 100 });
    const butikker = (svar?.data || [])
      .map((b: any) => ({ navn: b.name, adresse: b.address, km: b.position?.lat ? avstand(lat, lng, Number(b.position.lat), Number(b.position.lng)) : null }))
      .filter((b: any) => b.km == null || b.km <= km)
      .sort((a: any, b: any) => (a.km ?? 999) - (b.km ?? 999));
    if (butikker.length) resultat[gruppe] = { antall: butikker.length, naermest: butikker[0] };
  }
  return resultat;
}

// ---------- Skjermvisning: buss, vær og nyheter ----------
// Mellomlager i funksjonen, så skjermen kan spørre ofte uten å belaste kildene.
const skjermCache = new Map<string, { tid: number; data: any }>();
const skjermFeil = new Map<string, { tid: number; feil: unknown }>();
async function medCache<T>(nokkel: string, sekunder: number, hent: () => Promise<T>): Promise<T> {
  const c = skjermCache.get(nokkel);
  if (c && Date.now() - c.tid < sekunder * 1000) return c.data;
  const f = skjermFeil.get(nokkel);
  if (f && Date.now() - f.tid < 120_000) { if (c) return c.data; throw f.feil; } // ikke spør en kilde som nettopp feilet på nytt hvert 30. sekund
  try {
    const data = await hent();
    skjermCache.set(nokkel, { tid: Date.now(), data });
    skjermFeil.delete(nokkel);
    return data;
  } catch (e) {
    skjermFeil.set(nokkel, { tid: Date.now(), feil: e });
    if (c) return c.data; // vis forrige svar hvis kilden ikke svarer
    throw e;
  }
}

// Entur (Skyss sanntid). Krever at appen identifiserer seg.
async function bussavganger(stopp: string) {
  const query = `query($id: String!) { stopPlace(id: $id) { name
    estimatedCalls(numberOfDepartures: 30, timeRange: 14400, arrivalDeparture: departures) {
      expectedDepartureTime aimedDepartureTime realtime cancellation
      quay { id publicCode name description }
      destinationDisplay { frontText }
      serviceJourney { id line { publicCode transportMode } } } } }`;
  const res = await fetch("https://api.entur.io/journey-planner/v3/graphql", {
    method: "POST",
    headers: { "Content-Type": "application/json", "ET-Client-Name": "jurgmaister-braryd" },
    body: JSON.stringify({ query, variables: { id: stopp } }),
  });
  if (!res.ok) throw new Error(`Entur svarte ${res.status}`);
  const sp = (await res.json())?.data?.stopPlace;
  if (!sp) return { navn: "", retninger: [] };
  const kall = (sp.estimatedCalls || []).filter((c: any) => !c.cancellation)
    .map((c: any) => ({
      quay: c.quay?.id || "?",
      plattform: c.quay?.publicCode || "",
      tur: c.serviceJourney?.id || "",
      linje: c.serviceJourney?.line?.publicCode || "",
      til: c.destinationDisplay?.frontText || "",
      tid: c.expectedDepartureTime,
      planlagt: c.aimedDepartureTime,
      sanntid: Boolean(c.realtime),
    }))
    .sort((a: any, b: any) => Date.parse(a.tid) - Date.parse(b.tid));
  const vanligst = (liste: any[]) => {
    const telling = new Map<string, number>();
    for (const a of liste) telling.set(a.til, (telling.get(a.til) || 0) + 1);
    return [...telling.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || "";
  };
  const avgang = ({ linje, til, tid, planlagt, sanntid, plattform }: any) => ({ linje, til, tid, planlagt, sanntid, plattform });
  // Vanligvis: én plattform per side av veien, navngitt etter det vanligste reisemålet derfra
  const perQuay = new Map<string, any[]>();
  for (const c of kall) perQuay.set(c.quay, [...(perQuay.get(c.quay) || []), c]);
  const quayer = [...perQuay.entries()].map(([quay, liste]) => ({ quay, plattform: liste[0].plattform, mot: vanligst(liste), liste }));
  if (new Set(quayer.map((q) => q.mot)).size === quayer.length) {
    const retninger = quayer.sort((a, b) => a.plattform.localeCompare(b.plattform))
      .map((q) => ({ quay: q.quay, plattform: q.plattform, mot: q.mot, avganger: q.liste.slice(0, 6).map(avgang) }));
    return { navn: sp.name, retninger };
  }
  // Ellers (samme buss innom flere plattformer, f.eks. en sløyfe): én retning per reisemål,
  // og hver tur bare én gang – den siste avgangen herfra (der bussen går senest, f.eks. stopp 2 på Myren)
  const siste = new Map<string, any>();
  for (const c of kall) if (c.tur) siste.set(c.tur, c);
  const unike = kall.filter((c: any) => !c.tur || siste.get(c.tur) === c);
  const perMaal = new Map<string, any[]>();
  for (const c of unike) perMaal.set(c.til, [...(perMaal.get(c.til) || []), c]);
  const retninger = [...perMaal.entries()]
    .sort((a, b) => b[1].length - a[1].length || Date.parse(a[1][0].tid) - Date.parse(b[1][0].tid))
    .map(([til, liste]) => ({ quay: `mot:${til}`, plattform: "", mot: til, avganger: liste.slice(0, 6).map(avgang) }));
  return { navn: sp.name, retninger };
}

// Meteorologisk institutt (samme data som yr.no). Krever User-Agent med kontaktinfo. «complete» har også vindkast.
async function vaermelding(lat: number, lon: number) {
  const res = await fetch(`https://api.met.no/weatherapi/locationforecast/2.0/complete?lat=${lat.toFixed(4)}&lon=${lon.toFixed(4)}`, {
    headers: { "User-Agent": "BraRyd-familieplanlegger/1.0 github.com/Jurgmaister/braryd-family" },
  });
  if (!res.ok) throw new Error(`MET svarte ${res.status}`);
  const ts = (await res.json())?.properties?.timeseries || [];
  const punkt = (t: any) => ({
    tid: t.time,
    temp: t.data?.instant?.details?.air_temperature ?? null,
    vind: t.data?.instant?.details?.wind_speed ?? null,
    vindretning: t.data?.instant?.details?.wind_from_direction ?? null,
    kast: t.data?.instant?.details?.wind_speed_of_gust ?? null,
    symbol: t.data?.next_1_hours?.summary?.symbol_code || t.data?.next_6_hours?.summary?.symbol_code || "",
    nedbor: t.data?.next_1_hours?.details?.precipitation_amount ?? null,
  });
  const naa = Date.now();
  const kommende = ts.filter((t: any) => Date.parse(t.time) > naa - 3600_000);
  const timer = kommende.slice(0, 48).map(punkt); // hele neste døgn og vel så det (detaljvisningen)
  // Dager: min/maks og symbol rundt midt på dagen (norsk tid)
  const dager = new Map<string, any>();
  for (const t of kommende) {
    const o = osloDeler(Date.parse(t.time));
    const d = dager.get(o.dato) || { dato: o.dato, min: Infinity, maks: -Infinity, symbol: "", nedbor: 0 };
    const temp = t.data?.instant?.details?.air_temperature;
    if (temp != null) { d.min = Math.min(d.min, temp); d.maks = Math.max(d.maks, temp); }
    if (o.time >= 11 && o.time <= 14 && !d.symbol) d.symbol = t.data?.next_6_hours?.summary?.symbol_code || t.data?.next_1_hours?.summary?.symbol_code || "";
    d.nedbor += t.data?.next_1_hours?.details?.precipitation_amount ?? 0;
    dager.set(o.dato, d);
  }
  const dagliste = [...dager.values()].slice(0, 9).map((d) => ({ ...d, symbol: d.symbol || "cloudy", nedbor: Math.round(d.nedbor * 10) / 10 }));
  return { naa: timer[0] || null, timer, dager: dagliste };
}

// Nyhetskilder (RSS) – valgene vises under Innstillinger → Infoskjerm
const RSS: Record<string, { kilde: string; url: string }> = {
  nrk: { kilde: "NRK", url: "https://www.nrk.no/toppsaker.rss" },
  vestland: { kilde: "NRK Vestland", url: "https://www.nrk.no/vestland/toppsaker.rss" },
  sport: { kilde: "NRK Sport", url: "https://www.nrk.no/sport/toppsaker.rss" },
  kultur: { kilde: "NRK Kultur", url: "https://www.nrk.no/kultur/toppsaker.rss" },
  urix: { kilde: "NRK Urix", url: "https://www.nrk.no/urix/toppsaker.rss" },
};
const rensTekst = (s: string) => s.replace(/<!\[CDATA\[|\]\]>/g, "").replace(/<[^>]+>/g, "")
  .replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").trim();
async function hentRss(id: string) {
  const { kilde, url } = RSS[id];
  const res = await fetch(url, {
    headers: { "User-Agent": "BraRyd-familieplanlegger/1.0 github.com/Jurgmaister/braryd-family", "Accept": "application/rss+xml, application/xml;q=0.9, */*;q=0.5" },
  });
  if (!res.ok) {
    const feil: any = new Error(`${kilde} svarte ${res.status}`);
    feil.status = res.status;
    feil.ventSek = Number(res.headers?.get?.("retry-after")) || 0;
    throw feil;
  }
  const xml = await res.text();
  const ut: any[] = [];
  for (const m of xml.matchAll(/<item\b[\s\S]*?<\/item>/g)) {
    const it = m[0];
    const felt = (navn: string) => rensTekst(it.match(new RegExp(`<${navn}[^>]*>([\\s\\S]*?)</${navn}>`))?.[1] || "");
    const bilde = it.match(/<media:content[^>]*url="([^"]+)"/)?.[1] || it.match(/<enclosure[^>]*url="([^"]+)"/)?.[1] || "";
    const tittel = felt("title");
    if (tittel) ut.push({ kilde, tittel, ingress: felt("description").slice(0, 600), lenke: felt("link"), tid: felt("pubDate"), bilde });
  }
  if (!ut.length) throw new Error(`${kilde}: fant ingen saker i feeden`);
  return ut;
}
// ---------- Hele nyhetssaken i lesevisning på skjermen (bare nrk.no) ----------
// Skjermen kan ikke åpne nettsider (ingen tilbakeknapp), så teksten hentes her og vises i en popup.
const entitet = (s: string) => s.replace(/&nbsp;/g, " ").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
  .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)));
const ren = (s: string) => entitet(rensTekst(s)).replace(/\s+/g, " ").trim();
function lesArtikkel(html: string) {
  const meta = (navn: string) => entitet(html.match(new RegExp(`<meta[^>]+(?:property|name)="${navn}"[^>]+content="([^"]*)"`, "i"))?.[1] || "");
  // Bare selve saken: mellom <article> og </article> når den finnes; uten skript, stil, figurtekst og faktabokser
  let del = html.match(/<article\b[\s\S]*<\/article>/i)?.[0] || html.match(/<main\b[\s\S]*<\/main>/i)?.[0] || html;
  del = del.replace(/<(script|style|noscript|figure|figcaption|aside|nav|footer|button|form)\b[\s\S]*?<\/\1>/gi, "");
  const blokker: { type: string; tekst: string }[] = [];
  for (const m of del.matchAll(/<(h2|h3|p)\b[^>]*>([\s\S]*?)<\/\1>/gi)) {
    const tekst = ren(m[2]);
    if (!tekst || tekst.length < 2) continue;
    if (/^(publisert|oppdatert|del |les også|foto:|følg |tips oss)/i.test(tekst)) continue;
    blokker.push({ type: m[1].toLowerCase() === "p" ? "p" : "h", tekst });
    if (blokker.length >= 80) break;
  }
  const tittel = meta("og:title") || ren(html.match(/<title>([\s\S]*?)<\/title>/i)?.[1] || "");
  const ingress = meta("og:description") || meta("description");
  // Ingressen står ofte også som første avsnitt
  if (blokker[0]?.tekst === ingress) blokker.shift();
  return { tittel, ingress, bilde: meta("og:image"), blokker };
}
async function artikkel(url: string) {
  const u = new URL(url);
  if (u.protocol !== "https:" || !(u.hostname === "nrk.no" || u.hostname.endsWith(".nrk.no"))) throw new Error("Bare saker fra nrk.no kan vises her");
  const nokkel = `skjerm:artikkel:${u.origin}${u.pathname}`;
  const { data: rad } = await admin.from("pris_cache").select("data, hentet").eq("sok", nokkel).maybeSingle();
  if (rad && Date.now() - Date.parse(rad.hentet) < 6 * 3600_000) return rad.data;
  const res = await fetch(u.toString(), {
    headers: { "User-Agent": "BraRyd-familieplanlegger/1.0 github.com/Jurgmaister/braryd-family", "Accept": "text/html" },
    redirect: "follow",
  });
  if (res.status === 429) throw new Error("NRK ber oss vente litt – prøv igjen om noen minutter");
  if (!res.ok) throw new Error(`NRK svarte ${res.status}`);
  const data = { ...lesArtikkel(await res.text()), url: u.toString() };
  await admin.from("pris_cache").upsert({ sok: nokkel, data, hentet: new Date().toISOString() });
  return data;
}

// Nyhetene lagres i databasen (pris_cache, nøkkel «skjerm:rss:…») så alle skjermer og alle oppstarter av
// funksjonen deler dem. NRK spørres høyst hvert 15. minutt per kilde, og etter «for mange forespørsler» (429)
// venter vi minst 20 minutter. Så lenge vi har noe fra før, vises det i mellomtiden.
const RSS_FRISK = 15 * 60_000;
async function rssLagret(id: string) {
  const nokkel = `skjerm:rss:${id}`;
  const minne = skjermCache.get(nokkel);
  if (minne && Date.now() - minne.tid < 60_000) return minne.data;
  const { data: rad } = await admin.from("pris_cache").select("data, hentet").eq("sok", nokkel).maybeSingle();
  const lagret = rad?.data || {};
  const gamle: any[] = lagret.saker || [];
  const alder = rad ? Date.now() - Date.parse(rad.hentet) : Infinity;
  const svar = (saker: any[]) => { skjermCache.set(nokkel, { tid: Date.now(), data: saker }); return saker; };
  if (gamle.length && alder < RSS_FRISK) return svar(gamle);
  if (lagret.ventTil && Date.now() < lagret.ventTil) {
    if (gamle.length) return svar(gamle);
    throw new Error(lagret.feil || "venter");
  }
  try {
    const saker = await hentRss(id);
    await admin.from("pris_cache").upsert({ sok: nokkel, data: { saker }, hentet: new Date().toISOString() });
    return svar(saker);
  } catch (e: any) {
    const ventMs = e?.status === 429 ? Math.max(20 * 60_000, (e.ventSek || 0) * 1000) : 5 * 60_000;
    await admin.from("pris_cache").upsert({
      sok: nokkel, data: { saker: gamle, feil: String(e?.message || e), ventTil: Date.now() + ventMs },
      hentet: rad?.hentet || new Date(0).toISOString(),
    });
    if (gamle.length) return svar(gamle);
    throw e;
  }
}
async function nyheter(kilder: string[]) {
  const ider = kilder.filter((k) => RSS[k]);
  const feil: string[] = [];
  const lister: any[][] = [];
  for (const id of (ider.length ? ider : ["nrk", "vestland"])) { // én og én, ikke alle på en gang
    lister.push(await rssLagret(id).catch((e) => { feil.push(String(e?.message || e)); return []; })); // én kilde som feiler stopper ikke resten
  }
  const sett = new Set<string>();
  const saker = lister.flat().filter((n) => !sett.has(n.tittel) && sett.add(n.tittel))
    .sort((a, b) => (Date.parse(b.tid) || 0) - (Date.parse(a.tid) || 0)).slice(0, 18);
  if (feil.length) console.log("nyheter feilet:", feil.join(" | "));
  return { saker, feil };
}

// ---------- Tømmedager fra BIR ----------
// BIR har ikke et åpent API for tømmekalenderen, så vi leser de samme sidene som bir.no viser:
// adressesøket gir adressens ID, og tømmekalender-siden har datoene for de neste månedene per avfallstype.
// Svaret lagres i pris_cache («skjerm:tomming:<adresse>») og hentes på nytt høyst to ganger i døgnet.
const BIR = "https://bir.no";
const BIR_TYPER: Record<string, string> = {
  matavfall: "mat", restavfall: "rest", papirogplast: "papir", glassogmetall: "glass", plastemballasje: "plast",
};
const BIR_MND = ["januar", "februar", "mars", "april", "mai", "juni", "juli", "august", "september", "oktober", "november", "desember"];
const birHeaders = { "User-Agent": "BraRyd-familieplanlegger/1.0 github.com/Jurgmaister/braryd-family", "Accept": "text/html,application/json" };

function lesTommekalender(html: string) {
  const datoer = new Map<string, Set<string>>();
  for (const del of html.split(/class="month-container"/).slice(1)) {
    const tittel = rensTekst(del.match(/class="month-title"[^>]*>([^<]*)</)?.[1] || "").trim().toLowerCase();
    const [mndNavn, arTekst] = tittel.split(/\s+/);
    const mnd = BIR_MND.indexOf(mndNavn), ar = Number(arTekst);
    if (mnd < 0 || !ar) continue;
    for (const rad of del.split(/class="category-row"/).slice(1)) {
      const ikon = (rad.match(/trashicons\/([A-Za-z]+)\.svg/)?.[1] || "").toLowerCase();
      const type = BIR_TYPER[ikon];
      if (!type) continue;
      for (const m of rad.matchAll(/class="date-item-date"[^>]*>\s*(\d{1,2})\./g)) {
        const dato = `${ar}-${String(mnd + 1).padStart(2, "0")}-${m[1].padStart(2, "0")}`;
        if (!datoer.has(dato)) datoer.set(dato, new Set());
        datoer.get(dato)!.add(type);
      }
    }
  }
  return [...datoer.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([dato, t]) => ({ dato, typer: [...t] }));
}

async function hentTomming(adresse: string) {
  const svarSok = await fetch(`${BIR}/api/search/AddressSearch?q=${encodeURIComponent(adresse)}&s=false`, { headers: birHeaders });
  if (!svarSok.ok) throw new Error(`BIR svarte ${svarSok.status} på adressesøket`);
  const treff: any[] = await svarSok.json().catch(() => []);
  const vask = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
  const valgt = treff.find((t) => vask(t.Title || "") === vask(adresse)) || treff[0];
  if (!valgt?.Id) throw new Error(`Fant ikke «${adresse}» hos BIR`);
  const res = await fetch(`${BIR}/adressesoek/toemmekalender/?rId=${encodeURIComponent(valgt.Id)}`, { headers: birHeaders });
  if (!res.ok) throw new Error(`BIR svarte ${res.status} på tømmekalenderen`);
  const datoer = lesTommekalender(await res.text());
  if (!datoer.length) throw new Error("Fant ingen tømmedager i kalenderen fra BIR");
  return { adresse: `${valgt.Title}${valgt.SubTitle ? `, ${valgt.SubTitle}` : ""}`, datoer, hentet: new Date().toISOString() };
}

async function tomming(adresse: string) {
  const nokkel = `skjerm:tomming:${adresse.toLowerCase().replace(/\s+/g, " ").trim()}`;
  const minne = skjermCache.get(nokkel);
  if (minne && Date.now() - minne.tid < 10 * 60_000) return minne.data;
  const { data: rad } = await admin.from("pris_cache").select("data, hentet").eq("sok", nokkel).maybeSingle();
  const lagret = rad?.data;
  const alder = rad ? Date.now() - Date.parse(rad.hentet) : Infinity;
  const svar = (d: any) => { skjermCache.set(nokkel, { tid: Date.now(), data: d }); return d; };
  if (lagret?.datoer?.length && alder < 12 * 3600_000) return svar(lagret);
  if (lagret?.ventTil && Date.now() < lagret.ventTil) {
    if (lagret.datoer?.length) return svar(lagret);
    throw new Error(lagret.feil || "venter");
  }
  try {
    const data = await hentTomming(adresse);
    await admin.from("pris_cache").upsert({ sok: nokkel, data, hentet: data.hentet });
    return svar(data);
  } catch (e: any) {
    // Prøv igjen om en time; så lenge vises datoene vi har fra før
    const data = { ...(lagret || {}), feil: String(e?.message || e), ventTil: Date.now() + 3600_000 };
    await admin.from("pris_cache").upsert({ sok: nokkel, data, hentet: rad?.hentet || new Date(0).toISOString() });
    if (lagret?.datoer?.length) return svar(data);
    throw e;
  }
}

async function sok(q: string) {
  const s = normaliser(q || "");
  if (s.length < 3) return json({ error: "Skriv minst tre bokstaver" }, 400);
  let data;
  try { data = await hentPris(s); } catch (e) {
    if (e instanceof ForMangeKall) return json({ error: "Mange prisoppslag akkurat nå – prøv igjen om et minutt" }, 429);
    throw e;
  }
  await admin.from("pris_cache").upsert({ sok: s, data, hentet: data.hentet });
  return json(data);
}

// ---------- Hjelpere ----------
const enc = new TextEncoder();

function b64urlToBytes(s: string): Uint8Array {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4);
  const bin = atob(b64);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

function bytesToB64url(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let i = 0;
  for (const p of parts) { out.set(p, i); i += p.length; }
  return out;
}

// Tåler at verdien er limt inn med anførselstegn, mellomrom eller «NAVN=» foran.
function secret(name: string): string {
  const unquote = (s: string) => s.trim().replace(/^["']+|["']+$/g, "").trim();
  let v = unquote(Deno.env.get(name) ?? "");
  if (v.toUpperCase().startsWith(name + "=")) v = unquote(v.slice(name.length + 1));
  return v;
}

async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, length: number) {
  const key = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, length * 8);
  return new Uint8Array(bits);
}

// ---------- VAPID (RFC 8292) ----------
type Vapid = { publicKey: string; signingKey: CryptoKey; subject: string };
let vapidCache: Vapid | null = null;

async function getVapid(): Promise<Vapid> {
  if (vapidCache) return vapidCache;
  const publicKey = secret("VAPID_PUBLIC_KEY");
  const privateKey = secret("VAPID_PRIVATE_KEY");
  // Kontakt for push-tjenestene (Apple/Google). Prosjektlenke i stedet for personlig e-post; kan overstyres med VAPID_SUBJECT.
  let subject = secret("VAPID_SUBJECT") || "https://github.com/Jurgmaister/braryd-family";
  if (!publicKey || !privateKey) {
    throw new Error("Push-nøklene mangler. Legg inn VAPID_PUBLIC_KEY og VAPID_PRIVATE_KEY under Edge Functions → Secrets.");
  }
  if (!/^(mailto:|https:)/.test(subject)) subject = `mailto:${subject}`;
  let pub: Uint8Array, d: Uint8Array;
  try {
    pub = b64urlToBytes(publicKey);
    d = b64urlToBytes(privateKey);
  } catch {
    throw new Error("Push-nøklene har feil format. Kopier dem på nytt fra nøkkelfilen.");
  }
  if (pub.length !== 65 || pub[0] !== 4) throw new Error("VAPID_PUBLIC_KEY er feil. Kopier den på nytt fra nøkkelfilen.");
  if (d.length !== 32) throw new Error("VAPID_PRIVATE_KEY er feil. Kopier den på nytt fra nøkkelfilen.");
  const jwk = {
    kty: "EC", crv: "P-256", ext: true,
    x: bytesToB64url(pub.slice(1, 33)), y: bytesToB64url(pub.slice(33, 65)), d: bytesToB64url(d),
  };
  let signingKey: CryptoKey;
  try {
    signingKey = await crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  } catch {
    throw new Error("Push-nøklene hører ikke sammen. Kopier begge på nytt fra samme nøkkelfil.");
  }
  vapidCache = { publicKey: bytesToB64url(pub), signingKey, subject };
  return vapidCache;
}

async function vapidHeader(endpoint: string, vapid: Vapid): Promise<string> {
  const aud = new URL(endpoint).origin;
  const header = bytesToB64url(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = bytesToB64url(enc.encode(JSON.stringify({
    aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: vapid.subject,
  })));
  const unsigned = `${header}.${claims}`;
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, vapid.signingKey, enc.encode(unsigned)));
  return `vapid t=${unsigned}.${bytesToB64url(sig)}, k=${vapid.publicKey}`;
}

// ---------- Kryptering av innholdet (RFC 8291, aes128gcm) ----------
async function encryptPayload(payload: Uint8Array, p256dh: string, auth: string): Promise<Uint8Array> {
  const uaPublic = b64urlToBytes(p256dh);
  const authSecret = b64urlToBytes(auth);
  const uaKey = await crypto.subtle.importKey("raw", uaPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const asKeys = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]) as CryptoKeyPair;
  const asPublic = new Uint8Array(await crypto.subtle.exportKey("raw", asKeys.publicKey));
  const ecdhSecret = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey }, asKeys.privateKey, 256));

  const keyInfo = concat(enc.encode("WebPush: info\0"), uaPublic, asPublic);
  const ikm = await hkdf(authSecret, ecdhSecret, keyInfo, 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);

  const aesKey = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const plaintext = concat(payload, new Uint8Array([2]));
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, aesKey, plaintext));

  const rs = new Uint8Array([0, 0, 16, 0]); // 4096
  return concat(salt, rs, new Uint8Array([asPublic.length]), asPublic, ciphertext);
}

async function sendPush(sub: { endpoint: string; p256dh: string; auth: string }, payload: string, vapid: Vapid) {
  const body = await encryptPayload(enc.encode(payload), sub.p256dh, sub.auth);
  return fetch(sub.endpoint, {
    method: "POST",
    headers: {
      Authorization: await vapidHeader(sub.endpoint, vapid),
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      TTL: String(60 * 60 * 24),
      Urgency: "normal",
    },
    body,
  });
}



// ---------- Sende push til familien ----------
type Varsel = { title: string; body: string; url?: string; tag?: string };

// mottakere: liste med e-poster, eller null = alle
// Siste feil fra push-tjenestene (Apple/Google/Mozilla) – vises ved testvarsel og i svaret fra «varsle»
let pushFeil: string[] = [];
async function pushTil(mottakere: string[] | null, varsel: Varsel) {
  pushFeil = [];
  let q = admin.from("push_abonnement").select("endpoint, p256dh, auth, email");
  if (mottakere) {
    if (!mottakere.length) return 0;
    q = q.in("email", mottakere.map((e) => e.toLowerCase()));
  }
  const { data: subs } = await q;
  if (!subs?.length) return 0;
  const vapid = await getVapid();
  const payload = JSON.stringify(varsel);
  const borte: string[] = [];
  let sendt = 0;
  await Promise.all(subs.map(async (s) => {
    try {
      const res = await sendPush(s, payload, vapid);
      if (res.ok) sendt++;
      else if (res.status === 404 || res.status === 410) borte.push(s.endpoint);
      else {
        const grunn = (await res.text().catch(() => "")).slice(0, 160);
        pushFeil.push(`${new URL(s.endpoint).hostname} ${res.status}${grunn ? ` ${grunn}` : ""} (${s.email})`);
      }
    } catch (e) { pushFeil.push(`${new URL(s.endpoint).hostname}: ${e instanceof Error ? e.message : e} (${s.email})`); }
  }));
  if (borte.length) await admin.from("push_abonnement").delete().in("endpoint", borte);
  return sendt;
}

async function navnPaa(email: string | null) {
  if (!email) return "";
  const { data } = await admin.from("medlemmer").select("navn").ilike("email", email).maybeSingle();
  return data?.navn || email.split("@")[0];
}

// Alle som har en oppgave (flere personer mulig; eldre oppgaver har bare «tildelt»)
const tildelteFor = (t: any): string[] =>
  (Array.isArray(t.tildelte) && t.tildelte.length ? t.tildelte : t.tildelt ? [t.tildelt] : []).map((e: string) => e.toLowerCase());

// Personene en kalenderaktivitet gjelder (tom liste = hele familien)
const eiereFor = (h: any): string[] =>
  (Array.isArray(h.eiere) && h.eiere.length ? h.eiere : h.eier ? [h.eier] : []).map((e: string) => e.toLowerCase());

// ---------- Norsk tid ----------
const OSLO = "Europe/Oslo";
function osloDeler(t: number) {
  const f = new Intl.DateTimeFormat("en-CA", { timeZone: OSLO, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const d = Object.fromEntries(f.formatToParts(new Date(t)).map((p) => [p.type, p.value]));
  return { dato: `${d.year}-${d.month}-${d.day}`, time: Number(d.hour), minutt: Number(d.minute) };
}
// Klokkeslett i Oslo → tidspunkt (ms)
function osloTil(dato: string, hhmm = "00:00") {
  const [y, m, d] = dato.split("-").map(Number);
  const [h, mi] = hhmm.split(":").map(Number);
  const gjett = Date.UTC(y, m - 1, d, h, mi);
  const avvik = (t: number) => {
    const o = osloDeler(t);
    const [oy, om, od] = o.dato.split("-").map(Number);
    return Date.UTC(oy, om - 1, od, o.time, o.minutt) - t;
  };
  return gjett - avvik(gjett - avvik(gjett));
}
const leggTil = (dato: string, dager: number) => {
  const [y, m, d] = dato.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + dager)).toISOString().slice(0, 10);
};
const UKEDAG = ["søndag", "mandag", "tirsdag", "onsdag", "torsdag", "fredag", "lørdag"];
const MND = ["jan", "feb", "mar", "apr", "mai", "jun", "jul", "aug", "sep", "okt", "nov", "des"];
const pentDato = (dato: string) => {
  const [y, m, d] = dato.split("-").map(Number);
  const w = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return `${UKEDAG[w]} ${d}. ${MND[m - 1]}`;
};

// Datoene en hendelse skjer innenfor [fra, til]
function forekomster(h: any, fra: string, til: string): string[] {
  const ut: string[] = [];
  const start = h.dato as string;
  const slutt = h.gjentar_til && h.gjentar_til < til ? h.gjentar_til : til;
  if (h.gjentakelse === "ingen") return start >= fra && start <= til ? [start] : [];
  const [sy, sm, sd] = start.split("-").map(Number);
  for (let n = 0; n < 2000; n++) {
    let d: string;
    if (h.gjentakelse === "ukentlig") d = leggTil(start, 7 * n);
    else if (h.gjentakelse === "annenhver_uke") d = leggTil(start, 14 * n);
    else if (h.gjentakelse === "maanedlig") {
      const t = new Date(Date.UTC(sy, sm - 1 + n, 1));
      const dim = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
      d = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), Math.min(sd, dim))).toISOString().slice(0, 10);
    } else { // aarlig (29. feb → 28. feb i vanlige år)
      const y = sy + n;
      const dim = new Date(Date.UTC(y, sm, 0)).getUTCDate();
      d = new Date(Date.UTC(y, sm - 1, Math.min(sd, dim))).toISOString().slice(0, 10);
    }
    if (d > slutt) break;
    if (d >= fra) ut.push(d);
  }
  return ut;
}

// Reserverer en varselnøkkel; true bare første gang (så ingenting sendes dobbelt)
async function forsteGang(nokkel: string) {
  const { data } = await admin.from("sendte_varsler").upsert({ nokkel }, { onConflict: "nokkel", ignoreDuplicates: true }).select("nokkel");
  return Boolean(data?.length);
}

async function varsle() {
  const naa = Date.now();
  const o = osloDeler(naa);
  const idag = o.dato;
  const sendt: string[] = [];
  const feil = new Set<string>();
  const send = async (til: string[] | null, v: Varsel, hva: string) => {
    const n = await pushTil(til, v);
    pushFeil.forEach((f) => feil.add(f));
    sendt.push(`${hva} (${n} levert)`);
  };

  // 1) Oppgaver: start pausede oppgaver igjen når pausen er over (krever familie2.sql)
  await admin.rpc("gjenoppta_pausede").then(() => {}, () => {});
  const { data: oppgaver } = await admin.from("oppgaver").select("*")
    .eq("ferdig", false).not("frist", "is", null).gte("frist", leggTil(idag, -7)).lte("frist", idag);
  const naaMin = o.time * 60 + o.minutt;
  for (const t of oppgaver ?? []) {
    if (t.varsel === false || t.pauset) continue;           // påminnelse av, eller på pause
    const [vt, vm] = String(t.varsel_tid || "07:00").split(":").map(Number);
    if (naaMin < vt * 60 + vm) continue;                     // ikke klokkeslettet ennå i dag
    if (naaMin >= 22 * 60 && vt < 22) continue;              // ingen påminnelser om natten – sendes neste morgen
    const personer = tildelteFor(t);
    const til = personer.length ? personer : null;
    if (t.frist === idag && await forsteGang(`oppgave-idag:${t.id}`)) {
      await send(til, { title: `I dag: ${t.tittel}`, body: !personer.length ? "Frist i dag – hvem tar den?" : personer.length > 1 ? "Påminnelse – frist i dag. Dere er flere på denne." : "Påminnelse – frist i dag.", url: "#/oppgaver", tag: `oppgave-${t.id}` }, `idag ${t.tittel}`);
    }
    if (t.frist < idag && await forsteGang(`oppgave-forfalt:${t.id}`)) {
      await send(til, { title: `Over fristen: ${t.tittel}`, body: `Fristen var ${pentDato(t.frist)}.`, url: "#/oppgaver", tag: `oppgave-${t.id}` }, `forfalt ${t.tittel}`);
    }
  }

  // 2) Kalender: hendelser og bursdager med ett eller flere varsler
  const { data: hendelser } = await admin.from("hendelser").select("*").lte("dato", leggTil(idag, 15));
  for (const h of hendelser ?? []) {
    const varsler: number[] = Array.isArray(h.varsler) && h.varsler.length ? h.varsler : (h.varsel_min != null ? [h.varsel_min] : []);
    if (!varsler.length) continue;
    for (const dato of forekomster(h, leggTil(idag, -1), leggTil(idag, 15))) {
      const start = osloTil(dato, h.tid ? String(h.tid).slice(0, 5) : "00:00");
      for (const min of varsler) {
        const sendes = start - min * 60_000;
        if (naa < sendes || naa > sendes + 6 * 3600_000) continue; // ikke ennå, eller for gammelt
        if (!(await forsteGang(`hendelse:${h.id}:${dato}:${min}`))) continue;
        const naar = dato === idag ? "i dag" : dato === leggTil(idag, 1) ? "i morgen" : pentDato(dato);
        let varsel: Varsel;
        if (h.type === "bursdag") {
          const alder = h.fodselsar ? Number(dato.slice(0, 4)) - h.fodselsar : null;
          varsel = { title: `🎂 ${h.tittel} har bursdag ${naar}`, body: alder ? `Fyller ${alder} år.` : "Husk gratulasjonen!", url: "#/", tag: `hendelse-${h.id}-${min}` };
        } else {
          const kl = h.tid ? ` kl. ${String(h.tid).slice(0, 5)}` : "";
          varsel = { title: h.tittel, body: `${naar[0].toUpperCase()}${naar.slice(1)}${kl}${h.sted ? ` · ${h.sted}` : ""}`, url: "#/", tag: `hendelse-${h.id}-${min}` };
        }
        const personer = eiereFor(h);
        await send(personer.length && h.type !== "bursdag" ? personer : null, varsel, `hendelse ${h.tittel} ${dato} (${min})`);
      }
    }
  }

  // Rydd gamle nøkler
  await admin.from("sendte_varsler").delete().lt("sendt", new Date(naa - 60 * 86400_000).toISOString());
  return json({ ok: true, tid: `${idag} ${o.time}:${String(o.minutt).padStart(2, "0")}`, sendt, feil: [...feil] });
}

// ---------- Ruting ----------
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const url = new URL(req.url);
  let body: Record<string, any> = {};
  if (req.method === "POST") {
    const raw = await req.text();
    try { body = raw ? JSON.parse(raw) : {}; } catch { body = { tekst: raw }; }
  }
  const p = (k: string) => body[k] ?? url.searchParams.get(k);
  const action = p("action");

  try {
    if (action === "siri-legg-til") return await siriLeggTil(p("nokkel"), p("tekst") || "");
    if (action === "siri-les") return await siriLes(p("nokkel"));
    if (action === "varsle") return await varsle();
    if (action === "push-avslutt") {
      if (p("endpoint")) await admin.from("push_abonnement").delete().eq("endpoint", p("endpoint"));
      return json({ ok: true });
    }

    const meg = await medlemEpost(req);
    if (!meg) return json({ error: "Logg inn på nytt" }, 401);

    if (action === "priser") return await priser(Array.isArray(body.navn) ? body.navn : [], Boolean(body.force));
    if (action === "ean-oppslag") {
      const ean = String(body.ean || "").replace(/\D/g, "");
      if (ean.length < 8) return json({ error: "Ugyldig strekkode" }, 400);
      try {
        const svar = await kassal(`/products/ean/${encodeURIComponent(ean)}`, {});
        const produkter = svar?.data?.products || [];
        const p = svar?.data?.product || produkter.find((x: any) => x?.name) || null;
        if (!p) return json({ funnet: false });
        // Lagre prisene med en gang, så handlelisten ikke trenger et nytt oppslag
        const pris = await hentPrisEan(`ean:${ean}`, ean, svar);
        await admin.from("pris_cache").upsert({ sok: `ean:${ean}`, data: pris, hentet: pris.hentet });
        const navn = String(p.name || "").trim();
        const merke = String(p.brand || p.vendor || "").trim();
        return json({
          funnet: true, navn, merke, bilde: p.image || "",
          fulltNavn: merke && !navn.toLowerCase().includes(merke.toLowerCase()) ? `${merke} ${navn}` : navn,
          kategori: kategorier(p)[0] || "", priser: pris.treff.length,
        });
      } catch (e) {
        if (e instanceof ForMangeKall) return json({ error: "Mange oppslag akkurat nå – prøv igjen om litt" }, 429);
        throw e;
      }
    }
    if (action === "skjerm") {
      const stopp = String(p("stopp") || "NSR:StopPlace:32071");
      const lat = Number(p("lat")) || 60.3442, lon = Number(p("lon")) || 5.186;
      // Deler som er skrudd av på skjermen hentes ikke
      const av = (k: string) => p(k) === false || p(k) === "0" || p(k) === "false";
      const kilder = String(p("kilder") || "nrk,vestland").split(",").map((k) => k.trim()).filter(Boolean);
      const tommeAdresse = String(p("tomming") || "").trim().slice(0, 100); // tom = tømmedager er skrudd av
      const [buss, vaer, nytt, tomme] = await Promise.all([
        av("buss") ? null : medCache(`buss:${stopp}`, 25, () => bussavganger(stopp)).catch((e) => ({ feil: String(e.message || e) })),
        av("vaer") ? null : medCache(`vaer:${lat.toFixed(3)},${lon.toFixed(3)}`, 900, () => vaermelding(lat, lon)).catch((e) => ({ feil: String(e.message || e) })),
        av("nyheter") ? { saker: [], feil: [] } : nyheter(kilder).catch((e) => ({ saker: [], feil: [String(e?.message || e)] })),
        tommeAdresse ? tomming(tommeAdresse).catch((e) => ({ feil: String(e?.message || e) })) : null,
      ]);
      return json({ buss, vaer, nyheter: nytt.saker, nyhetsfeil: nytt.feil, tomming: tomme, hentet: new Date().toISOString() });
    }
    if (action === "artikkel") {
      try { return json(await artikkel(String(p("url") || ""))); } catch (e: any) { return json({ error: String(e?.message || e) }, 400); }
    }
    if (action === "butikker-naer") {
      const lat = Number(body.lat), lng = Number(body.lng), km = Math.min(50, Math.max(0, Number(body.km) || 0));
      if (!isFinite(lat) || !isFinite(lng)) return json({ error: "Mangler posisjon" }, 400);
      try {
        const naer = await butikkerNaer(lat, lng, km);
        await admin.from("innstillinger").update({ lat, lng, radius_km: km, butikker_naer: naer, naer_hentet: new Date().toISOString() }).eq("id", 1);
        return json({ ok: true, naer });
      } catch (e) {
        if (e instanceof ForMangeKall) return json({ error: "Mange oppslag akkurat nå – prøv igjen om et minutt" }, 429);
        throw e;
      }
    }
    if (action === "sok") return await sok(p("q"));

    if (action === "push-abonner") {
      const sub = body.subscription;
      if (!sub?.endpoint || !sub?.keys?.p256dh || !sub?.keys?.auth) return json({ error: "Ugyldig abonnement" }, 400);
      const { error } = await admin.from("push_abonnement").upsert({
        endpoint: sub.endpoint, p256dh: sub.keys.p256dh, auth: sub.keys.auth, email: meg, oppdatert: new Date().toISOString(),
      });
      if (error) return json({ error: error.message }, 500);
      return json({ ok: true });
    }
    if (action === "push-test") {
      const { count } = await admin.from("push_abonnement").select("endpoint", { count: "exact", head: true }).ilike("email", meg);
      const n = await pushTil([meg], { title: "BraRyd", body: "Varsler virker på denne telefonen 👍", url: "#/innstillinger" });
      return json({ ok: true, sendt: n, enheter: count ?? 0, feil: pushFeil });
    }
    if (action === "push-status") {
      // Admin: hvor mange enheter hver person har slått på varsler på
      const { data: jeg } = await admin.from("medlemmer").select("admin").ilike("email", meg).maybeSingle();
      if (!jeg?.admin) return json({ error: "Bare admin" }, 403);
      const { data: subs } = await admin.from("push_abonnement").select("email, endpoint");
      const per: Record<string, { enheter: number; typer: string[] }> = {};
      for (const s of subs ?? []) {
        const e = String(s.email || "").toLowerCase();
        const host = new URL(s.endpoint).hostname;
        const type = host.includes("apple") ? "iPhone/Mac" : host.includes("google") ? "Android/Chrome" : host.includes("mozilla") ? "Firefox" : host.includes("windows") ? "Windows" : host;
        per[e] = per[e] || { enheter: 0, typer: [] };
        per[e].enheter++;
        if (!per[e].typer.includes(type)) per[e].typer.push(type);
      }
      return json({ ok: true, per });
    }
    if (action === "send-melding") {
      if (!(await harRett(meg, "push"))) return json({ error: "Du har ikke tilgang til å sende meldinger" }, 403);
      const tekst = String(body.tekst || "").trim().slice(0, 500);
      if (!tekst) return json({ error: "Skriv en melding" }, 400);
      const til = body.til ? String(body.til).toLowerCase() : null;
      const fra = await navnPaa(meg);
      await admin.from("meldinger").insert({ fra: meg, til, tittel: String(body.tittel || ""), tekst });
      let mottakere: string[] | null = til ? [til] : null;
      if (!til) {
        const { data } = await admin.from("medlemmer").select("email");
        mottakere = (data ?? []).map((m) => m.email.toLowerCase()).filter((e) => e !== meg);
      }
      const n = await pushTil(mottakere, { title: body.tittel ? `${fra}: ${body.tittel}` : `Melding fra ${fra}`, body: tekst, url: "#/" });
      return json({ ok: true, sendt: n });
    }
    if (action === "admin-passord") {
      const { data: jeg } = await admin.from("medlemmer").select("*").ilike("email", meg).maybeSingle();
      if (!jeg?.admin) return json({ error: "Bare admin kan endre passord" }, 403);
      const email = String(body.email || "").toLowerCase().trim();
      const passord = String(body.passord || "");
      if (passord.length < 8) return json({ error: "Passordet må ha minst 8 tegn" }, 400);
      const { data: m } = await admin.from("medlemmer").select("email").ilike("email", email).maybeSingle();
      if (!m) return json({ error: "Finner ikke familiemedlemmet" }, 404);
      // Finn brukeren i Supabase Auth
      let brukerId: string | null = null;
      for (let side = 1; side <= 20 && !brukerId; side++) {
        const { data, error } = await admin.auth.admin.listUsers({ page: side, perPage: 200 });
        if (error) return json({ error: error.message }, 500);
        brukerId = data.users.find((u) => (u.email || "").toLowerCase() === email)?.id ?? null;
        if (data.users.length < 200) break;
      }
      if (!brukerId) {
        // Ingen innlogging ennå: lag den, ferdig bekreftet
        const { error } = await admin.auth.admin.createUser({ email, password: passord, email_confirm: true });
        if (error) return json({ error: error.message }, 500);
        return json({ ok: true, opprettet: true });
      }
      const { error } = await admin.auth.admin.updateUserById(brukerId, { password: passord });
      if (error) return json({ error: error.message }, 500);
      return json({ ok: true });
    }
    if (action === "hendelse-tildelt") {
      const { data: h } = await admin.from("hendelser").select("*").eq("id", Number(p("id"))).maybeSingle();
      if (!h) return json({ ok: true, sendt: 0 });
      const alle = eiereFor(h);
      const nye = Array.isArray(body.nye) ? body.nye.map((e: string) => String(e).toLowerCase()) : alle;
      const mottakere = alle.filter((e) => nye.includes(e) && e !== meg);
      if (!mottakere.length) return json({ ok: true, sendt: 0 });
      const fra = await navnPaa(meg);
      const kl = h.tid ? ` kl. ${String(h.tid).slice(0, 5)}` : "";
      const n = await pushTil(mottakere, {
        title: `Ny i kalenderen: ${h.tittel}`, body: `${pentDato(h.dato)}${kl}${h.sted ? ` · ${h.sted}` : ""} · lagt inn av ${fra}`, url: "#/",
      });
      return json({ ok: true, sendt: n });
    }
    if (action === "oppgave-tildelt") {
      const { data: t } = await admin.from("oppgaver").select("*").eq("id", Number(p("id"))).maybeSingle();
      if (!t) return json({ ok: true, sendt: 0 });
      const alle = tildelteFor(t);
      const nye = Array.isArray(body.nye) ? body.nye.map((e: string) => String(e).toLowerCase()) : alle;
      const mottakere = alle.filter((e) => nye.includes(e) && e !== meg);
      if (!mottakere.length) return json({ ok: true, sendt: 0 });
      const fra = await navnPaa(meg);
      const andre = alle.length > 1 ? ` · sammen med ${alle.length - 1} ${alle.length === 2 ? "annen" : "andre"}` : "";
      const n = await pushTil(mottakere, {
        title: `Ny oppgave: ${t.tittel}`, body: `Fra ${fra}${t.frist ? ` · frist ${pentDato(t.frist)}` : ""}${andre}`, url: "#/oppgaver",
      });
      return json({ ok: true, sendt: n, mottakere: mottakere.length, feil: pushFeil });
    }
    return json({ error: "Ukjent handling" }, 400);
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
