import { useCallback, useEffect, useState } from 'react';
import { supabase, callFunction } from './supabase.js';
import { PERSONFARGER, FAMILIEFARGE } from './config.js';

// ---------- Innlogging ----------
// Hver kanal må ha et unikt navn – samme navn to steder samtidig får Supabase til å kaste feil.
let kanalNr = 0;
export const kanalnavn = (navn) => `${navn}-${++kanalNr}`;

export function useSession() {
  const [session, setSession] = useState(undefined); // undefined = laster
  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => sub.subscription.unsubscribe();
  }, []);
  return session;
}

// ---------- Enkel felles butikk for data som brukes på flere sider ----------
function lagStore(hent) {
  let data = null;
  let lytt = new Set();
  let laster = null;
  const sett = (d) => { data = d; lytt.forEach((f) => f(d)); };
  const last = async () => {
    if (!laster) laster = hent().then((d) => { sett(d); return d; }).finally(() => { laster = null; });
    return laster;
  };
  return {
    get: () => data,
    set: sett,
    last,
    abonner: (f) => { lytt.add(f); return () => lytt.delete(f); },
  };
}

function useStore(store) {
  const [d, setD] = useState(store.get());
  useEffect(() => {
    const av = store.abonner(setD);
    if (store.get() == null) store.last().catch(() => {});
    return av;
  }, [store]);
  return d;
}

// ---------- Medlemmer ----------
const medlemStore = lagStore(async () => {
  const { data, error } = await supabase.from('medlemmer').select('*').order('navn');
  if (error) throw error;
  return data;
});
export const useMedlemmer = () => useStore(medlemStore) || [];
export const lastMedlemmerPaaNytt = () => medlemStore.last();

// ---------- Tilganger (styres av admin) ----------
let minEpost = '';
export const settMinEpost = (e) => { minEpost = (e || '').toLowerCase(); };
export const hentMinEpost = () => minEpost;
export const RETTER = [
  { id: 'push', navn: 'Sende push-meldinger' },
  { id: 'oppgaver', navn: 'Endre oppgaver' },
  { id: 'kalender', navn: 'Endre kalender' },
  { id: 'middag', navn: 'Endre middager' },
  { id: 'handle', navn: 'Endre handleliste' },
];
export function harRett(m, rett) {
  if (!m) return true;
  if (m.admin) return true;
  const v = m[`kan_${rett}`];
  return v === undefined ? true : Boolean(v);
}
// true = kan endre i denne delen av appen; false = kun innsyn
export function useRett(rett) {
  const m = useMedlemmer();
  return harRett(m.find((x) => x.email.toLowerCase() === minEpost), rett);
}
export function useErAdmin() {
  const m = useMedlemmer();
  return Boolean(m.find((x) => x.email.toLowerCase() === minEpost)?.admin);
}
export function fargeFor(medlemmer, email) {
  if (!email) return FAMILIEFARGE;
  const i = medlemmer.findIndex((m) => m.email.toLowerCase() === email.toLowerCase());
  return i < 0 ? '#6A716B' : PERSONFARGER[i % PERSONFARGER.length];
}
export function navnFor(medlemmer, email) {
  if (!email) return '';
  return medlemmer.find((m) => m.email.toLowerCase() === email.toLowerCase())?.navn || email.split('@')[0];
}

// ---------- Kategorier ----------
const kategoriStore = lagStore(async () => {
  const { data, error } = await supabase.from('kategorier').select('*').order('rekkefolge');
  if (error) throw error;
  return data;
});
export const useKategorier = () => useStore(kategoriStore) || [];

// ---------- Handleliste (sanntid) ----------
export function useHandleliste() {
  const [varer, setVarer] = useState(null);
  const [feil, setFeil] = useState('');

  const hent = useCallback(async () => {
    const { data, error } = await supabase.from('handleliste').select('*').order('opprettet');
    if (error) setFeil(error.message); else { setFeil(''); setVarer(data); }
  }, []);

  useEffect(() => {
    hent();
    const kanal = supabase.channel(kanalnavn('handleliste'))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'handleliste' }, (p) => {
        setVarer((liste) => {
          if (!liste) return liste;
          if (p.eventType === 'INSERT') return liste.some((v) => v.id === p.new.id) ? liste : [...liste, p.new];
          if (p.eventType === 'UPDATE') return liste.map((v) => (v.id === p.new.id ? p.new : v));
          if (p.eventType === 'DELETE') return liste.filter((v) => v.id !== p.old.id);
          return liste;
        });
      })
      .subscribe();
    const paaNytt = () => { if (document.visibilityState === 'visible') hent(); };
    document.addEventListener('visibilitychange', paaNytt);
    return () => { supabase.removeChannel(kanal); document.removeEventListener('visibilitychange', paaNytt); };
  }, [hent]);

  return { varer, setVarer, feil, hent };
}

export async function leggTilVarer(varer, kilde = 'app') {
  const rader = varer.filter((v) => v.navn?.trim()).map((v) => ({
    navn: v.navn.trim(), antall: v.antall || '', kategori: v.kategori || null, kilde, ...(v.ean ? { ean: v.ean } : {}),
  }));
  if (!rader.length) return [];
  let { data, error } = await supabase.from('handleliste').insert(rader).select();
  // Før strekkoder.sql er kjørt finnes ikke ean-kolonnen eller «skann» som kilde
  if (error && (error.code === 'PGRST204' || error.code === '23514')) {
    ({ data, error } = await supabase.from('handleliste').insert(rader.map(({ ean, ...r }) => ({ ...r, kilde: r.kilde === 'skann' ? 'app' : r.kilde }))).select());
  }
  if (error) throw error;
  return data;
}

// Nøkkel for prisen til en vare: skannede varer har pris for akkurat sin strekkode
export const prisNokkel = (v) => (v.ean ? `ean:${v.ean}` : v.navn);

// ---------- Innstillinger ----------
const innstillingStore = lagStore(async () => {
  const { data, error } = await supabase.from('innstillinger').select('*').eq('id', 1).single();
  if (error) throw error;
  return data;
});
export const useInnstillinger = () => useStore(innstillingStore);
export const lastInnstillingerPaaNytt = () => innstillingStore.last();

// ---------- Infoskjermen (#/skjerm) ----------
export const HOLDEPLASSER = [
  { id: 'NSR:StopPlace:32071', navn: 'Myren', info: 'ca. 70 m fra Vatnaneset 5' },
  { id: 'NSR:StopPlace:32076', navn: 'Skansen', info: '' },
  { id: 'NSR:StopPlace:32107', navn: 'Håkonshellaveien', info: '' },
];
export const NYHETSKILDER = [
  { id: 'nrk', navn: 'NRK' },
  { id: 'vestland', navn: 'NRK Vestland' },
  { id: 'sport', navn: 'NRK Sport' },
  { id: 'kultur', navn: 'NRK Kultur' },
  { id: 'urix', navn: 'NRK Urix (utenriks)' },
];
export const SKJERMDELER = [
  { id: 'vaer_topp', navn: 'Vær nå og neste dager', info: 'Øverst ved klokken' },
  { id: 'kalender', navn: 'Kalender i dag' },
  { id: 'middager', navn: 'Middag i dag' },
  { id: 'oppgaver', navn: 'Oppgaver i dag' },
  { id: 'buss', navn: 'Bussavganger' },
  { id: 'vaer_timer', navn: 'Vær time for time' },
  { id: 'tomming', navn: 'Tømmedager (BIR)', info: 'Neste tømming av mat, rest, papir og glass' },
  { id: 'nyheter', navn: 'Nyheter' },
];
export const SKJERM_STANDARD = {
  vis: { vaer_topp: true, kalender: true, middager: true, oppgaver: true, buss: true, vaer_timer: true, tomming: true, nyheter: true },
  tomme_adresse: 'Vatnaneset 5',
  stopp: HOLDEPLASSER[0].id,
  busser: 3,
  kal_dager: 14,
  kilder: ['nrk', 'vestland'],
};
// Lagrede valg slått sammen med standard (nye valg får standardverdi)
export function skjermValg(inn) {
  const s = (inn && inn.skjerm) || {};
  return { ...SKJERM_STANDARD, ...s, vis: { ...SKJERM_STANDARD.vis, ...(s.vis || {}) } };
}
export const skjermKlar = (inn) => !!inn && 'skjerm' in inn; // false = skjerm.sql er ikke kjørt
export async function lagreSkjerm(ny) {
  const gammel = innstillingStore.get();
  innstillingStore.set({ ...gammel, skjerm: ny }); // vises med en gang
  const { error } = await supabase.from('innstillinger').update({ skjerm: ny }).eq('id', 1);
  if (error) {
    innstillingStore.set(gammel);
    throw new Error(/skjerm/.test(error.message) ? 'Kjør skjerm.sql i Supabase først' : error.message);
  }
  try { new BroadcastChannel('braryd-skjerm').postMessage('endret'); } catch { /* forhåndsvisningen henter uansett */ }
}
// Skjermen følger med på endringer: sanntid, og henter på nytt hvert 5. minutt i tilfelle
export function useInnstillingerLive() {
  const inn = useInnstillinger();
  useEffect(() => {
    const kanal = supabase.channel(kanalnavn('innstillinger'))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'innstillinger' }, () => innstillingStore.last().catch(() => {}))
      .subscribe();
    const t = setInterval(() => innstillingStore.last().catch(() => {}), 300000);
    // Forhåndsvisningen og skjermer i andre faner på samme enhet oppdateres med en gang
    let bc = null;
    try { bc = new BroadcastChannel('braryd-skjerm'); bc.onmessage = () => innstillingStore.last().catch(() => {}); } catch { /* ikke støttet */ }
    return () => { supabase.removeChannel(kanal); clearInterval(t); bc?.close(); };
  }, []);
  return inn;
}

// ---------- Lagrede handlelister ----------
const listeStore = lagStore(async () => {
  const { data, error } = await supabase.from('lagrede_lister').select('*').order('navn');
  if (error) throw error;
  return data;
});
export const useLagredeLister = () => useStore(listeStore);
export const lastListerPaaNytt = () => listeStore.last();

// Hvilken lagret liste handlelisten er hentet fra. Deles i familien via innstillinger;
// hvis kolonnen mangler (lagrede_lister.sql ikke kjørt) huskes den bare på denne telefonen.
let lokalAktiv = null;
try { lokalAktiv = Number(localStorage.getItem('braryd.aktivListe')) || null; } catch { /* ignorer */ }
export function aktivListeId(inn) {
  return inn && 'aktiv_liste_id' in inn ? inn.aktiv_liste_id : lokalAktiv;
}
export async function settAktivListe(id) {
  lokalAktiv = id || null;
  try { if (id) localStorage.setItem('braryd.aktivListe', String(id)); else localStorage.removeItem('braryd.aktivListe'); } catch { /* ignorer */ }
  const inn = innstillingStore.get();
  if (inn && 'aktiv_liste_id' in inn) {
    innstillingStore.set({ ...inn, aktiv_liste_id: id || null });
    await supabase.from('innstillinger').update({ aktiv_liste_id: id || null }).eq('id', 1);
  } else if (inn) {
    innstillingStore.set({ ...inn });
  }
}

// ---------- Priser (Kassalapp) ----------
// Mellomlager i appen: søkeord → { sok, treff, alle, hentet }
const prisCache = new Map();
const prisLytt = new Set();
const prisVarsle = () => prisLytt.forEach((f) => f());
const prisStatus = { laster: 0, feil: '', fremdrift: null };
const MAKS_ALDER = 12 * 3600_000;
const PRIS_VERSJON = 3; // samme som i serverfunksjonen
const sokeord = (navn) => normaliserNavn(navn);
function normaliserNavn(s) { return (s || '').toLowerCase().normalize('NFC').replace(/\s+/g, ' ').trim(); }

const vent = (ms) => new Promise((r) => setTimeout(r, ms));

// Bare én henting om gangen (handlelisten og prissiden kan be samtidig)
let prisKjede = Promise.resolve();
function hentPriser(navnListe, force = false) {
  prisKjede = prisKjede.then(() => hentPriserNaa(navnListe, force)).catch(() => {});
  return prisKjede;
}

async function hentPriserNaa(navnListe, force = false) {
  const alle = [...new Set(navnListe.map(sokeord).filter((n) => n.length >= 3))];
  if (!alle.length) return;
  prisStatus.laster++; prisStatus.feil = ''; prisVarsle();
  try {
    // 1) Det som allerede ligger i databasen
    const mangler = alle.filter((n) => !prisCache.has(n));
    if (mangler.length && !force) {
      const { data } = await supabase.from('pris_cache').select('sok, data').in('sok', mangler);
      for (const r of data || []) prisCache.set(r.sok, r.data);
      prisVarsle();
    }
    // 2) Det som mangler eller er gammelt hentes fra Kassalapp via serverfunksjonen.
    //    Kassalapp tillater 60 oppslag i minuttet, så store lister hentes i omganger.
    let ko = alle.filter((n) => force || !prisCache.get(n) || (prisCache.get(n).v || 0) < PRIS_VERSJON
      || Date.now() - Date.parse(prisCache.get(n).hentet) > MAKS_ALDER);
    const totalt = ko.length;
    let runder = 0;
    while (ko.length && runder < 12) {
      runder++;
      prisStatus.fremdrift = { ferdig: totalt - ko.length, totalt, venter: false }; prisVarsle();
      const bolk = ko.slice(0, 12);
      const svar = await callFunction('priser', { navn: bolk, force });
      for (const [k, v] of Object.entries(svar.resultater || {})) prisCache.set(k, v);
      if (svar.feil?.length) prisStatus.feil = svar.feil[0].replace(/^[^:]+:\s*/, '');
      const rest = new Set(svar.gjenstaar || []);
      ko = [...ko.slice(12), ...bolk.filter((n) => rest.has(n))];
      prisVarsle();
      if (rest.size && ko.length) {
        // Grensen per minutt er nådd: vent og fortsett
        prisStatus.fremdrift = { ferdig: totalt - ko.length, totalt, venter: true }; prisVarsle();
        await vent(45_000);
      }
    }
  } catch (e) {
    prisStatus.feil = e.message;
  } finally {
    prisStatus.fremdrift = null;
    prisStatus.laster--; prisVarsle();
  }
}

export function usePriser(navnListe) {
  const [, tving] = useState(0);
  const nokkel = [...new Set((navnListe || []).map(sokeord))].sort().join('|');
  useEffect(() => {
    const f = () => tving((x) => x + 1);
    prisLytt.add(f);
    return () => prisLytt.delete(f);
  }, []);
  useEffect(() => {
    if (!nokkel) return undefined;
    const t = setTimeout(() => hentPriser(nokkel.split('|')), 500);
    return () => clearTimeout(t);
  }, [nokkel]);
  return {
    pris: (navn) => prisCache.get(sokeord(navn)),
    laster: prisStatus.laster > 0,
    feil: prisStatus.feil,
    fremdrift: prisStatus.fremdrift,
    oppdater: () => hentPriser(nokkel.split('|').filter(Boolean), true),
  };
}

export async function sokPris(q) {
  const data = await callFunction('sok', { q });
  prisCache.set(sokeord(q), data);
  prisVarsle();
  return data;
}

// Coop-kjedene. Har Kassalapp ikke egne priser for f.eks. Obs, brukes Coops nettpris (merket «Coop-pris»).
const COOP_KJEDER = ['COOP_OBS', 'COOP_EXTRA', 'COOP_MEGA', 'COOP_PRIX', 'COOP_MARKED'];
const KJEDENAVN = { KIWI: 'KIWI', REMA_1000: 'REMA 1000', MENY_NO: 'MENY', SPAR_NO: 'SPAR', JOKER_NO: 'Joker', COOP_EXTRA: 'Extra', COOP_MEGA: 'Coop Mega', COOP_PRIX: 'Coop Prix', COOP_OBS: 'Obs', COOP_MARKED: 'Coop Marked', COOP_NO: 'Coop', BUNNPRIS: 'Bunnpris' };

// Kjedene som gjelder: de som er valgt, og som har butikk innenfor radius (når det er sjekket)
export function aktiveButikker(inn) {
  const valgt = inn?.butikker || [];
  const naer = inn?.butikker_naer;
  if (!naer || !valgt.length) return valgt;
  return valgt.filter((k) => naer[k]);
}

// Priser for valgte kjeder, billigst først. Samme vare der det finnes; ellers kjedens nærmeste alternativ (annen: true).
export function treffI(data, butikker) {
  if (!data?.treff) return [];
  const basis = data.basis || 'pris';
  let alle = [...data.treff, ...(data.andre || []).map((t) => ({ ...t, annen: true }))];
  const valgt = butikker?.length ? butikker : null;
  if (valgt) {
    const finnes = new Set(alle.map((t) => t.kode));
    const coop = alle.find((t) => t.kode === 'COOP_NO');
    for (const k of valgt) {
      if (!finnes.has(k) && COOP_KJEDER.includes(k) && coop) alle.push({ ...coop, kode: k, kjede: KJEDENAVN[k] || k, coopPris: true });
    }
    alle = alle.filter((t) => valgt.includes(t.kode));
  }
  return alle.map((t) => ({ ...t, basis })).sort((a, b) => visPris(a).verdi - visPris(b).verdi);
}

// Prisen som vises og sammenlignes: kilo-/literpris når pakningene er ulike, ellers hyllepris
export const visPris = (t) => (t.basis === 'enhet' && t.enhetspris && t.enhet ? { verdi: t.enhetspris, enhet: t.enhet } : { verdi: t.pris, enhet: '' });

// Anbefalt butikk for handlelisten.
// Kostnad for en butikk = sum av prisen der, og for varer den ikke har: medianprisen i de andre kjedene
// (nøytralt – en kjede som mangler mange varer skal ikke se billig ut).
export function anbefaling(varer) {
  const medPris = varer.filter((v) => v.treff.length);
  if (medPris.length < 3) return null;
  const kjeder = [...new Set(medPris.flatMap((v) => v.treff.map((t) => t.kode)))];
  const navn = Object.fromEntries(medPris.flatMap((v) => v.treff.map((t) => [t.kode, t.kjede])));
  const median = (v) => {
    const p = v.treff.map((t) => t.pris).sort((a, b) => a - b);
    return p.length % 2 ? p[(p.length - 1) / 2] : (p[p.length / 2 - 1] + p[p.length / 2]) / 2;
  };
  const prisI = (v, k) => v.treff.find((t) => t.kode === k)?.pris;

  const kostnad = (sett) => {
    let sum = 0; let dekket = 0;
    const fordeling = Object.fromEntries(sett.map((k) => [k, []]));
    const andre = [];
    for (const v of medPris) {
      const valg = sett.map((k) => [k, prisI(v, k)]).filter(([, p]) => p != null).sort((a, b) => a[1] - b[1])[0];
      if (valg) { sum += valg[1]; dekket++; fordeling[valg[0]].push(v); } else { sum += median(v); andre.push(v); }
    }
    return { sett, sum, dekket, fordeling, andre };
  };

  // Kjeder som har minst 70 % av varene først (billigst øverst), deretter de som mangler mange
  const nok = (e) => e.dekket >= Math.ceil(medPris.length * 0.7);
  const en = kjeder.map((k) => kostnad([k])).sort((a, b) => (nok(b) - nok(a)) || (a.sum - b.sum));
  // Krev at én-butikk-forslaget har de fleste varene
  const maksDekket = Math.max(...en.map((e) => e.dekket));
  const beste = en.find((e) => e.dekket >= maksDekket - 2) || en[0];

  let to = null;
  for (let i = 0; i < kjeder.length; i++) {
    for (let j = i + 1; j < kjeder.length; j++) {
      const k = kostnad([kjeder[i], kjeder[j]]);
      if (!to || k.sum < to.sum) to = k;
    }
  }
  // De beste kombinasjonene av to butikker (for prissiden)
  const parListe = [];
  for (let i = 0; i < kjeder.length; i++) for (let j = i + 1; j < kjeder.length; j++) parListe.push(kostnad([kjeder[i], kjeder[j]]));
  parListe.sort((a, b) => a.sum - b.sum);
  const spart = to ? beste.sum - to.sum : 0;
  // Vis «del på to» når det sparer minst 15 kr eller 5 %, og hver butikk får minst to varer
  const visTo = to && (spart >= 15 || spart / beste.sum >= 0.05) && Object.values(to.fordeling).every((l) => l.length >= 2);
  return { beste, en, to: visTo ? to : null, parListe: parListe.slice(0, 3), spart, navn, antall: medPris.length, utenPris: varer.length - medPris.length };
}

// ---------- Middager ----------
const middagStore = lagStore(async () => {
  const [{ data: m, error: e1 }, { data: s, error: e2 }] = await Promise.all([
    supabase.from('middager').select('*').order('navn'),
    supabase.from('middag_statistikk').select('*'),
  ]);
  if (e1) throw e1;
  if (e2) throw e2;
  const stat = new Map(s.map((r) => [r.id, r]));
  return m.map((x) => ({ ...x, antall: stat.get(x.id)?.antall || 0, sist: stat.get(x.id)?.sist || null, neste: stat.get(x.id)?.neste || null }));
});
export const useMiddager = () => useStore(middagStore);
export const lastMiddagerPaaNytt = () => middagStore.last();

export async function lagreMiddag(m) {
  const rad = {
    navn: m.navn.trim(), oppskrift_url: (m.oppskrift_url || '').trim(), ingredienser: m.ingredienser || '',
    notat: m.notat || '', favoritt: Boolean(m.favoritt),
  };
  if (Array.isArray(m.bilder)) rad.bilder = m.bilder; // kolonnen finnes når oppskriftsbilder.sql er kjørt
  const q = m.id ? supabase.from('middager').update(rad).eq('id', m.id) : supabase.from('middager').insert(rad);
  const { data, error } = await q.select().single();
  if (error) {
    if (error.code === '23505') throw new Error('Det finnes allerede en middag med det navnet.');
    if (/bilder/.test(error.message || '')) throw new Error('Kjør oppskriftsbilder.sql i Supabase for å lagre bilder');
    throw error;
  }
  await middagStore.last();
  return data;
}

export async function slettMiddag(id) {
  const bilder = (middagStore.get() || []).find((m) => m.id === id)?.bilder || [];
  const { error } = await supabase.from('middager').delete().eq('id', id);
  if (error) throw error;
  if (bilder.length) await slettOppskriftsbilder(bilder);
  await middagStore.last();
}

// ---------- Bilder av oppskrifter (privat lagringsområde «oppskrifter») ----------
const BILDEMAPPE = 'oppskrifter';
// Gjør bildet mindre før opplasting (maks 2000 px, JPEG) – raskere og tar mindre plass
async function krympBilde(fil) {
  try {
    const bilde = await createImageBitmap(fil);
    const skala = Math.min(1, 2000 / Math.max(bilde.width, bilde.height));
    const lerret = document.createElement('canvas');
    lerret.width = Math.round(bilde.width * skala);
    lerret.height = Math.round(bilde.height * skala);
    lerret.getContext('2d').drawImage(bilde, 0, 0, lerret.width, lerret.height);
    bilde.close?.();
    const blob = await new Promise((ok) => lerret.toBlob(ok, 'image/jpeg', 0.82));
    if (blob && blob.size < fil.size) return { data: blob, type: 'image/jpeg', ending: 'jpg' };
  } catch { /* bruk originalen */ }
  const ending = (fil.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg';
  return { data: fil, type: fil.type || 'image/jpeg', ending };
}
export async function lastOppOppskriftsbilde(fil) {
  const { data, type, ending } = await krympBilde(fil);
  const sti = `${new Date().toISOString().slice(0, 7)}/${crypto.randomUUID()}.${ending}`;
  const { error } = await supabase.storage.from(BILDEMAPPE).upload(sti, data, { contentType: type, upsert: false });
  if (error) {
    if (/bucket/i.test(error.message || '')) throw new Error('Kjør oppskriftsbilder.sql i Supabase først');
    if (/row-level|policy|security/i.test(error.message || '')) throw new Error('Du har ikke tilgang til å legge til bilder');
    throw new Error(`Kunne ikke laste opp bildet: ${error.message}`);
  }
  return sti;
}
export async function slettOppskriftsbilder(stier) {
  if (!stier?.length) return;
  await supabase.storage.from(BILDEMAPPE).remove(stier).catch(() => {});
  stier.forEach((s) => bildeUrler.delete(s));
}
// Midlertidige lenker til de private bildene (gyldige i 2 timer, gjenbrukes i 1,5 time)
const bildeUrler = new Map();
export function useBildeUrler(stier) {
  const nokkel = (stier || []).join('|');
  const [urler, setUrler] = useState(() => Object.fromEntries((stier || []).map((s) => [s, bildeUrler.get(s)?.url]).filter(([, u]) => u)));
  useEffect(() => {
    let aktiv = true;
    const liste = nokkel ? nokkel.split('|') : [];
    const mangler = liste.filter((s) => !(bildeUrler.get(s)?.til > Date.now()));
    const ferdig = () => aktiv && setUrler(Object.fromEntries(liste.map((s) => [s, bildeUrler.get(s)?.url]).filter(([, u]) => u)));
    if (!mangler.length) { ferdig(); return undefined; }
    supabase.storage.from(BILDEMAPPE).createSignedUrls(mangler, 7200).then(({ data }) => {
      for (const r of data || []) if (r.signedUrl) bildeUrler.set(r.path, { url: r.signedUrl, til: Date.now() + 5400000 });
      ferdig();
    }).catch(() => {});
    return () => { aktiv = false; };
  }, [nokkel]);
  return urler;
}

// Finn eller lag en middag ut fra navn
export async function middagFraNavn(navn) {
  const liste = middagStore.get() || (await middagStore.last());
  const finnes = liste.find((m) => m.navn.toLowerCase() === navn.trim().toLowerCase());
  if (finnes) return finnes;
  return lagreMiddag({ navn });
}

export async function hentPlan(fra, til) {
  const { data, error } = await supabase.from('middagsplan').select('*').gte('dato', fra).lte('dato', til);
  if (error) throw error;
  return data;
}

export async function settPlan(dato, felt) {
  const { error } = await supabase.from('middagsplan').upsert({ dato, ...felt, oppdatert: new Date().toISOString() });
  if (error) throw error;
  middagStore.last().catch(() => {});
}

export async function fjernPlan(dato) {
  const { error } = await supabase.from('middagsplan').delete().eq('dato', dato);
  if (error) throw error;
  middagStore.last().catch(() => {});
}

// ---------- Sanntidstabeller (oppgaver og kalender) ----------
function useTabell(tabell, hentFn) {
  const [rader, setRader] = useState(null);
  const [feil, setFeil] = useState('');
  const hent = useCallback(async () => {
    const { data, error } = await hentFn();
    if (error) setFeil(error.message); else { setFeil(''); setRader(data); }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    hent();
    const kanal = supabase.channel(kanalnavn(tabell))
      .on('postgres_changes', { event: '*', schema: 'public', table: tabell }, () => hent())
      .subscribe();
    const paaNytt = () => { if (document.visibilityState === 'visible') hent(); };
    document.addEventListener('visibilitychange', paaNytt);
    return () => { supabase.removeChannel(kanal); document.removeEventListener('visibilitychange', paaNytt); };
  }, [hent, tabell]);
  return { rader, setRader, feil, hent };
}

export function useOppgaver() {
  return useTabell('oppgaver', () => {
    const grense = new Date(Date.now() - 14 * 86400000).toISOString();
    return supabase.from('oppgaver').select('*').or(`ferdig.eq.false,ferdig_tid.gte."${grense}"`).order('frist', { nullsFirst: false }).order('opprettet');
  });
}

export function useHendelser() {
  return useTabell('hendelser', () => supabase.from('hendelser').select('*').order('dato'));
}

// Lagrer en rad. Mangler en kolonne (ny SQL-fil ikke kjørt ennå), prøves det igjen uten den.
async function lagreRad(tabell, id, rad) {
  const r = { ...rad };
  for (let forsok = 0; forsok < 8; forsok++) {
    const q = id ? supabase.from(tabell).update(r).eq('id', id) : supabase.from(tabell).insert(r);
    const { data, error } = await q.select().single();
    if (!error) return data;
    const kolonne = error.code === 'PGRST204' && error.message.match(/'([^']+)' column/)?.[1];
    if (!kolonne || !(kolonne in r)) throw error;
    delete r[kolonne];
  }
  throw new Error('Kunne ikke lagre');
}

// Alle som har en oppgave (eldre oppgaver har bare «tildelt»)
export const tildelteFor = (o) => ((o?.tildelte?.length ? o.tildelte : o?.tildelt ? [o.tildelt] : []).map((e) => e.toLowerCase()));
export const harOppgaven = (o, email) => tildelteFor(o).includes((email || '').toLowerCase());

export async function lagreOppgave(o) {
  const ukedager = o.gjentakelse === 'ukedager';
  const personer = [...new Set((o.tildelte || []).map((e) => e.toLowerCase()))];
  return lagreRad('oppgaver', o.id, {
    tittel: o.tittel.trim(), notat: o.notat || '',
    tildelte: personer.length ? personer : null, tildelt: personer[0] || null,
    frist: o.frist || null, gjentakelse: o.gjentakelse || 'ingen',
    dager: ukedager ? [...(o.dager || [])].sort() : null,
    varsel: o.varsel !== false, varsel_tid: o.varsel_tid || '07:00',
  });
}

// Personene en kalenderaktivitet gjelder (tom = felles familie)
export const eiereFor = (h) => ((h?.eiere?.length ? h.eiere : h?.eier ? [h.eier] : []).map((e) => e.toLowerCase()));

export async function lagreHendelse(h) {
  const personer = h.type === 'bursdag' ? [] : [...new Set((h.eiere || []).map((e) => e.toLowerCase()))];
  const varsler = [...new Set((h.varsler || []).filter((v) => v !== '' && v != null).map(Number))].slice(0, 3);
  return lagreRad('hendelser', h.id, {
    tittel: h.tittel.trim(), type: h.type || 'avtale', eiere: personer.length ? personer : null, eier: personer[0] || null, dato: h.dato,
    tid: h.heldag ? null : (h.tid || null), slutt_tid: h.heldag ? null : (h.slutt_tid || null),
    sluttdato: h.sluttdato && h.sluttdato > h.dato ? h.sluttdato : null,
    sted: h.sted || '', notat: h.notat || '', gjentakelse: h.gjentakelse || 'ingen',
    gjentar_til: h.gjentakelse && h.gjentakelse !== 'ingen' ? (h.gjentar_til || null) : null,
    fodselsar: h.type === 'bursdag' && h.fodselsar ? Number(h.fodselsar) : null,
    varsler: varsler.length ? varsler : null,
    varsel_min: varsler.length ? varsler[0] : null,
  });
}

export const varslerFor = (h) => (Array.isArray(h.varsler) && h.varsler.length ? h.varsler : (h.varsel_min != null ? [h.varsel_min] : []));
