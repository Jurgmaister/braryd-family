import { useEffect, useMemo, useState } from 'react';
import { supabase, callFunction } from '../supabase.js';
import {
  useHendelser, useMedlemmer, useMiddager, useOppgaver, hentPlan, navnFor, fargeFor, eiereFor, tildelteFor,
  useInnstillingerLive, skjermValg, useRett, harOppgaven, hentMinEpost,
} from '../data.js';
import Icon from '../components/Icon.jsx';
import { utvid } from './Kalender.jsx';
import { UKEDAGER, MND, isoDato, iDag, fraIso, mandagI, leggTilDager, klokke, gjentakTekst } from '../util.js';

// Skjermvisning for TV eller nettbrett: …/#/skjerm
// Hva som vises velges under Innstillinger → Infoskjerm. Adressen kan overstyre holdeplass og sted for været:
// ?stopp=NSR:StopPlace:32071&lat=60.3442&lon=5.186
const W = 1920; const H = 1080;
const STED = { lat: 60.3442, lon: 5.186 }; // Vatnaneset 5
// Bredden på kolonnene (andel) – kolonner som er skrudd av gir plass til de andre
const BREDDE = { idag: 560, oppgaver: 560, hoyre: 664 };

function useAdresse() {
  const q = new URLSearchParams(window.location.hash.split('?')[1] || '');
  return { stopp: q.get('stopp') || '', lat: Number(q.get('lat')) || STED.lat, lon: Number(q.get('lon')) || STED.lon };
}

function useSkala() {
  const [s, setS] = useState(1);
  useEffect(() => {
    const tilpass = () => setS(Math.min(window.innerWidth / W, window.innerHeight / H));
    tilpass(); window.addEventListener('resize', tilpass);
    return () => window.removeEventListener('resize', tilpass);
  }, []);
  return s;
}

function useNaa(ms = 1000) {
  const [naa, setNaa] = useState(() => new Date());
  useEffect(() => { const t = setInterval(() => setNaa(new Date()), ms); return () => clearInterval(t); }, [ms]);
  return naa;
}

// Værsymbolene til MET Norge (de samme som på yr.no, MIT-lisens) – ligger i public/vaer.
// Bilder i stedet for emoji, fordi mange TV-er og nettbrett mangler emoji-skrift.
function vaerIkon(kode = '') {
  if (!kode) return null;
  return <img className="s-ikon-vaer" src={`${import.meta.env.BASE_URL}vaer/${kode}.svg`} alt={vaerTekst(kode)} draggable="false" />;
}
const VAERTEKST = {
  clearsky: 'Klarvær', fair: 'Lettskyet', partlycloudy: 'Delvis skyet', cloudy: 'Skyet', fog: 'Tåke',
  lightrain: 'Lett regn', rain: 'Regn', heavyrain: 'Kraftig regn', lightrainshowers: 'Lette regnbyger', rainshowers: 'Regnbyger',
  heavyrainshowers: 'Kraftige regnbyger', lightsleet: 'Lett sludd', sleet: 'Sludd', heavysleet: 'Kraftig sludd', sleetshowers: 'Sluddbyger',
  lightsnow: 'Lett snø', snow: 'Snø', heavysnow: 'Kraftig snø', snowshowers: 'Snøbyger', lightsnowshowers: 'Lette snøbyger',
  rainandthunder: 'Regn og torden', rainshowersandthunder: 'Regnbyger og torden',
};
const vaerTekst = (kode = '') => VAERTEKST[kode.replace(/_(day|night|polartwilight)$/, '')] || '';
const grader = (t) => (t == null ? '–' : `${Math.round(t)}°`);

function minutterTil(iso, naa) {
  const m = Math.round((Date.parse(iso) - naa.getTime()) / 60000);
  if (m <= 0) return 'nå';
  if (m < 15) return `${m} min`;
  return klokke(new Date(iso).toLocaleTimeString('nb-NO', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Oslo' }));
}

export default function Skjerm() {
  const adresse = useAdresse();
  const valg = skjermValg(useInnstillingerLive());
  const vis = valg.vis;
  const params = {
    stopp: adresse.stopp || valg.stopp, lat: adresse.lat, lon: adresse.lon,
    buss: !!vis.buss, vaer: !!(vis.vaer_topp || vis.vaer_timer), nyheter: !!vis.nyheter, kilder: (valg.kilder || []).join(','),
    tomming: vis.tomming ? (valg.tomme_adresse || '') : '',
  };
  const skala = useSkala();
  const naa = useNaa(1000);
  const { rader: hendelser } = useHendelser();
  const medlemmer = useMedlemmer();
  const middager = useMiddager();
  const [plan, setPlan] = useState({});
  const [ekstern, setEkstern] = useState(null);
  const [nyhetNr, setNyhetNr] = useState(0);
  const [popup, setPopup] = useState(null); // { type: 'vaer' | 'kalender' | 'middag' | 'oppgaver' } eller { type: 'nyhet', tittel }
  const { rader: oppgaver, setRader: setOppgaver } = useOppgaver();
  const kanOppgaver = useRett('oppgaver');
  const [melding, setMelding] = useState(null); // { tekst, angre? }

  // Kryss av oppgaver rett på skjermen (samme regler som i appen: alle oppgaver med tilgang, ellers bare egne)
  const kanKrysse = (o) => kanOppgaver || harOppgaven(o, hentMinEpost());
  async function fullfor(o) {
    if (!kanKrysse(o)) {
      setMelding({ tekst: 'Denne innloggingen kan bare krysse av sine egne oppgaver. Gi den tilgang til Oppgaver under Admin for å krysse av alle.' });
      return false;
    }
    setOppgaver((l) => (l || []).map((x) => (x.id === o.id ? { ...x, ferdig: true, ferdig_tid: new Date().toISOString() } : x)));
    const { error } = await supabase.rpc('fullfor_oppgave', { p_id: o.id });
    if (error) {
      setOppgaver((l) => (l || []).map((x) => (x.id === o.id ? o : x)));
      setMelding({ tekst: `Kunne ikke krysse av: ${error.message}` });
      return false;
    }
    setMelding({
      tekst: o.gjentakelse && o.gjentakelse !== 'ingen' ? `«${o.tittel}» er gjort – kommer igjen ${gjentakTekst(o)}` : `«${o.tittel}» er gjort`,
      angre: async () => {
        setOppgaver((l) => (l || []).map((x) => (x.id === o.id ? o : x)));
        setMelding(null);
        const { error: feil } = await supabase.rpc('angre_oppgave', { p_id: o.id });
        if (feil) setMelding({ tekst: `Kunne ikke angre: ${feil.message}` });
      },
    });
    return true;
  }
  useEffect(() => {
    if (!melding) return undefined;
    const t = setTimeout(() => setMelding(null), melding.angre ? 8000 : 6000);
    return () => clearTimeout(t);
  }, [melding]);

  // Skjul musepeker og hold skjermen våken der nettleseren tillater det
  useEffect(() => {
    document.body.classList.add('skjerm-modus');
    // Musepekeren vises når den beveges, og skjules igjen etter noen sekunder
    let tPeker = null;
    const visPeker = () => {
      document.body.classList.add('vis-peker');
      clearTimeout(tPeker);
      tPeker = setTimeout(() => document.body.classList.remove('vis-peker'), 3000);
    };
    window.addEventListener('mousemove', visPeker);
    let laas = null;
    const vaak = () => navigator.wakeLock?.request('screen').then((l) => { laas = l; }).catch(() => {});
    vaak();
    document.addEventListener('visibilitychange', vaak);
    return () => {
      document.body.classList.remove('skjerm-modus', 'vis-peker'); clearTimeout(tPeker); window.removeEventListener('mousemove', visPeker);
      document.removeEventListener('visibilitychange', vaak); laas?.release?.().catch(() => {});
    };
  }, []);

  // Buss hvert 30. sekund (vær og nyheter mellomlagres på serveren)
  useEffect(() => {
    const hent = () => callFunction('skjerm', params).then(setEkstern).catch(() => {});
    hent();
    const t = setInterval(hent, 30000);
    return () => clearInterval(t);
  }, [params.stopp, params.lat, params.lon, params.buss, params.vaer, params.nyheter, params.kilder, params.tomming]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!popup) return undefined;
    let t = setTimeout(() => setPopup(null), 90000);
    const aktiv = () => { clearTimeout(t); t = setTimeout(() => setPopup(null), 90000); };
    const tast = (e) => { if (e.key === 'Escape') setPopup(null); };
    window.addEventListener('pointerdown', aktiv);
    window.addEventListener('keydown', tast);
    return () => { clearTimeout(t); window.removeEventListener('pointerdown', aktiv); window.removeEventListener('keydown', tast); };
  }, [popup]);

  // Ukens middager (oppdateres hvert 5. minutt og ved ny dag)
  const idag = iDag();
  const mandag = mandagI(new Date());
  const ukedager = Array.from({ length: 7 }, (_, i) => isoDato(leggTilDager(mandag, i)));
  const nesteUke = Array.from({ length: 7 }, (_, i) => isoDato(leggTilDager(mandag, i + 7)));
  const imorgen = isoDato(leggTilDager(fraIso(idag), 1));
  useEffect(() => {
    const hent = () => hentPlan(ukedager[0], nesteUke[6]).then((r) => setPlan(Object.fromEntries(r.map((x) => [x.dato, x])))).catch(() => {});
    hent();
    const t = setInterval(hent, 300000);
    return () => clearInterval(t);
  }, [ukedager[0]]); // eslint-disable-line react-hooks/exhaustive-deps

  // Nyhetene byttes hvert 12. sekund
  const nyheter = (vis.nyheter && ekstern?.nyheter) || [];
  useEffect(() => {
    if (nyheter.length <= 3) return undefined;
    const t = setInterval(() => setNyhetNr((n) => (n + 3) % nyheter.length), 12000);
    return () => clearInterval(t);
  }, [nyheter.length]);

  const byId = useMemo(() => new Map((middager || []).map((m) => [m.id, m])), [middager]);
  const middagFor = (d) => { const p = plan[d]; return { navn: p?.middag_id ? byId.get(p.middag_id)?.navn : p?.tekst, notat: p?.notat }; };
  const kalenderDager = useMemo(() => {
    const antall = Math.max(2, Number(valg.kal_dager) || 14);
    const til = isoDato(leggTilDager(fraIso(idag), antall - 1));
    const alle = utvid(hendelser || [], idag, til);
    return Array.from({ length: antall }, (_, i) => {
      const d = isoDato(leggTilDager(fraIso(idag), i));
      return { dato: d, liste: alle.filter((h) => h.forekomst === d) };
    }).filter((d, i) => i < 2 || d.liste.length); // i dag og i morgen alltid, ellers bare dager med noe
  }, [hendelser, idag, valg.kal_dager]);
  const iDagHendelser = kalenderDager[0]?.liste || [];
  const iMorgenHendelser = kalenderDager[1]?.liste || [];

  // Oppgaver: åpne og ikke på pause, gruppert som i appen
  const oppgaveGrupper = useMemo(() => {
    const ukeslutt = isoDato(leggTilDager(fraIso(idag), 7 - ((fraIso(idag).getDay() + 6) % 7) - 1));
    const g = { over: [], idag: [], uke: [], senere: [], uten: [] };
    for (const o of oppgaver || []) {
      if (o.ferdig || o.pauset) continue;
      if (!o.frist) g.uten.push(o);
      else if (o.frist < idag) g.over.push(o);
      else if (o.frist === idag) g.idag.push(o);
      else if (o.frist <= ukeslutt) g.uke.push(o);
      else g.senere.push(o);
    }
    return g;
  }, [oppgaver, idag]);

  const vaer = ekstern?.vaer;
  const buss = ekstern?.buss;
  const tomming = vis.tomming ? ekstern?.tomming : null;
  const tommeNeste = useMemo(() => nesteTomming(tomming?.datoer, idag), [tomming, idag]);
  const antallBusser = Math.min(5, Math.max(1, Number(valg.busser) || 3));
  const hoyre = vis.buss || vis.vaer_timer;
  const visIdag = vis.kalender || vis.middager;
  const midten = vis.oppgaver || vis.tomming;
  const kolonner = [visIdag && BREDDE.idag, midten && BREDDE.oppgaver, hoyre && BREDDE.hoyre]
    .filter(Boolean).map((b) => `${b}fr`).join(' ');
  const synligeNyheter = nyheter.length ? [0, 1, 2].map((i) => nyheter[(nyhetNr + i) % nyheter.length]).filter(Boolean) : [];
  const dagNavn = (d) => (d === idag ? 'I dag' : d === isoDato(leggTilDager(fraIso(idag), 1)) ? 'I morgen' : UKEDAGER[fraIso(d).getDay()][0].toUpperCase() + UKEDAGER[fraIso(d).getDay()].slice(1));

  return (
    <div className="s-viewport">
      <div className="s-scene" style={{ transform: `translate(-50%, -50%) scale(${skala})` }}>
        {/* Topplinje */}
        <header className="s-topp">
          <div className="s-klokke">{naa.toLocaleTimeString('nb-NO', { hour: '2-digit', minute: '2-digit' })}</div>
          <div className="s-dato">
            <span className="s-ukedag">{UKEDAGER[naa.getDay()]}</span>
            <span>{naa.getDate()}. {['januar', 'februar', 'mars', 'april', 'mai', 'juni', 'juli', 'august', 'september', 'oktober', 'november', 'desember'][naa.getMonth()]}</span>
          </div>
          <div className="vokse" />
          {vis.vaer_topp && vaer?.dager?.length > 1 && (
            <div className="s-dager s-klikk" role="button" onClick={() => setPopup({ type: 'vaer' })}>
              {vaer.dager.slice(1, 4).map((d) => (
                <div key={d.dato} className="s-dag">
                  <span className="s-dag-navn">{UKEDAGER[fraIso(d.dato).getDay()].slice(0, 3)}</span>
                  <span className="s-dag-ikon">{vaerIkon(d.symbol)}</span>
                  <span className="s-dag-temp"><b>{grader(d.maks)}</b> {grader(d.min)}</span>
                </div>
              ))}
            </div>
          )}
          {vis.vaer_topp && vaer?.naa && (
            <div className="s-vaer-naa s-klikk" role="button" onClick={() => setPopup({ type: 'vaer' })}>
              <span className="s-vaer-ikon">{vaerIkon(vaer.naa.symbol)}</span>
              <span className="s-vaer-temp">{grader(vaer.naa.temp)}</span>
              <span className="s-vaer-tekst">
                <b>{vaerTekst(vaer.naa.symbol)}</b>
                <span>{vaer.naa.vind != null ? `${Math.round(vaer.naa.vind)} m/s` : ''}{vaer.naa.nedbor ? ` · ${vaer.naa.nedbor} mm` : ''}</span>
              </span>
            </div>
          )}
          <div className="s-merke">BraRyd{(vis.vaer_topp || vis.vaer_timer) && <span>Vær: MET Norge</span>}</div>
        </header>

        {kolonner && (
        <div className="s-grid" style={{ gridTemplateColumns: kolonner }}>
          {/* I dag: kalender og middag */}
          {visIdag && (
          <div className="s-kolonne">
            {vis.kalender && (
            <section className="s-kort s-kalender s-klikk" role="button" onClick={() => setPopup({ type: 'kalender' })}>
              <h2 className="s-tittel"><Icon name="calendar" size={30} /> Kalender i dag <Icon name="chevronR" size={26} className="s-mer" /></h2>
              <div className="s-kal-liste">
                {!iDagHendelser.length && <div className="s-tom">Ingenting i kalenderen i dag</div>}
                {iDagHendelser.slice(0, 4).map((h) => <Hendelse key={`${h.id}${idag}`} h={h} dato={idag} medlemmer={medlemmer} />)}
                {iDagHendelser.length > 4 && <div className="s-tom">+ {iDagHendelser.length - 4} til</div>}
                <div className="s-kal-imorgen">
                  <div className="s-kal-dagnavn">I morgen</div>
                  {!iMorgenHendelser.length && <div className="s-tom s-liten">Ingenting</div>}
                  {iMorgenHendelser.slice(0, 2).map((h) => <Hendelse key={`${h.id}${imorgen}`} h={h} dato={imorgen} medlemmer={medlemmer} liten />)}
                  {iMorgenHendelser.length > 2 && <div className="s-tom s-liten">+ {iMorgenHendelser.length - 2} til</div>}
                </div>
              </div>
            </section>
            )}
            {vis.middager && (
            <section className={`s-kort s-middag-idag s-klikk ${vis.kalender ? '' : 's-fyll'}`} role="button" onClick={() => setPopup({ type: 'middag' })}>
              <h2 className="s-tittel"><Icon name="plate" size={30} /> Middag i dag <Icon name="chevronR" size={26} className="s-mer" /></h2>
              <div className={middagFor(idag).navn ? 's-middag-stor' : 's-middag-stor s-tom'}>{middagFor(idag).navn || 'Ikke bestemt ennå'}</div>
              {middagFor(idag).notat && <div className="s-middag-notat">{middagFor(idag).notat}</div>}
              <div className="s-middag-imorgen"><span>I morgen</span> {middagFor(imorgen).navn || '–'}</div>
            </section>
            )}
          </div>
          )}

          {/* Oppgaver og tømming */}
          {midten && (
          <div className="s-kolonne">
          {vis.oppgaver && (
          <section className="s-kort s-oppgaver s-klikk" role="button" onClick={() => setPopup({ type: 'oppgaver' })}>
            <h2 className="s-tittel"><Icon name="tasks" size={30} /> Oppgaver i dag <Icon name="chevronR" size={26} className="s-mer" /></h2>
            {(() => {
              const liste = [...oppgaveGrupper.over, ...oppgaveGrupper.idag];
              const plass = vis.tomming ? 5 : 7; // tømmekortet tar litt av plassen
              // Ledig plass fylles med de neste oppgavene med frist
              const ledig = Math.max(0, plass - Math.min(liste.length, plass) - 1);
              const kommende = ledig >= 2 ? [...oppgaveGrupper.uke, ...oppgaveGrupper.senere].slice(0, ledig) : [];
              const vistUke = kommende.filter((o) => oppgaveGrupper.uke.includes(o)).length;
              const vistSenere = kommende.length - vistUke;
              const ellers = { uke: oppgaveGrupper.uke.length - vistUke, senere: oppgaveGrupper.senere.length - vistSenere, uten: oppgaveGrupper.uten.length };
              return (
                <>
                  {!oppgaver && <div className="s-tom">Henter oppgaver …</div>}
                  {oppgaver && !liste.length && <div className="s-tom">Ingen oppgaver med frist i dag</div>}
                  <div className="s-oppg-liste">
                    {liste.slice(0, plass).map((o) => <OppgaveLinje key={o.id} o={o} idag={idag} medlemmer={medlemmer} onFullfor={fullfor} />)}
                  </div>
                  {liste.length > plass && <div className="s-tom">+ {liste.length - plass} til i dag</div>}
                  {kommende.length > 0 && (
                    <>
                      <div className="s-kal-dagnavn s-oppg-under">Neste dager</div>
                      <div className="s-oppg-liste s-dempet">
                        {kommende.map((o) => <OppgaveLinje key={o.id} o={o} idag={idag} medlemmer={medlemmer} onFullfor={fullfor} />)}
                      </div>
                    </>
                  )}
                  {(ellers.uke > 0 || ellers.senere > 0 || ellers.uten > 0) && (
                    <div className="s-oppg-ellers">
                      {ellers.uke > 0 && <span>{ellers.uke} {vistUke ? 'til ' : ''}resten av uken</span>}
                      {ellers.senere > 0 && <span>{ellers.senere} {vistSenere ? 'til ' : ''}senere</span>}
                      {ellers.uten > 0 && <span>{ellers.uten} uten frist</span>}
                    </div>
                  )}
                </>
              );
            })()}
          </section>
          )}
          {vis.tomming && (
          <section className={['s-kort s-tomming s-klikk', !vis.oppgaver && 's-fyll'].filter(Boolean).join(' ')} role="button" onClick={() => setPopup({ type: 'tomming' })}>
            <h2 className="s-tittel"><Icon name="bin" size={30} /> Tømming <Icon name="chevronR" size={26} className="s-mer" /></h2>
            {!ekstern && <div className="s-tom">Henter tømmedager …</div>}
            {ekstern && !tommeNeste.length && <div className="s-tom">{tomming?.feil ? 'Fikk ikke hentet tømmedager fra BIR' : 'Ingen tømmedager funnet'}</div>}
            {tommeNeste.length > 0 && (
              <div className="s-tomme-liste" style={{ gridTemplateColumns: `repeat(${tommeNeste.length}, 1fr)` }}>
                {tommeNeste.map(({ type, dato }) => (
                  <div key={type} className={dato === idag || dato === imorgen ? 's-tomme s-snart' : 's-tomme'}>
                    <span className="s-tomme-navn"><span className="s-tomme-prikk" style={{ background: AVFALL[type].farge }} />{AVFALL[type].kort}</span>
                    <span className="s-tomme-dato">{tommeDag(dato, idag)}</span>
                  </div>
                ))}
              </div>
            )}
          </section>
          )}
          </div>
          )}

          {/* Buss og vær */}
          {hoyre && (
          <div className="s-hoyre">
            {vis.buss && (
            <section className={['s-kort s-buss', !vis.vaer_timer && 's-fyll', vis.vaer_timer && antallBusser >= 4 && 's-tett'].filter(Boolean).join(' ')}>
              <h2 className="s-tittel"><Icon name="bus" size={30} /> Buss fra {buss?.navn || 'Myren'}</h2>
              {buss?.feil && <div className="s-tom">Fikk ikke hentet avganger</div>}
              {!buss && <div className="s-tom">Henter avganger …</div>}
              {buss?.retninger?.length === 0 && <div className="s-tom">Ingen avganger de neste timene</div>}
              {(buss?.retninger || []).slice(0, 2).map((r) => (
                <div key={r.quay} className="s-retning">
                  <div className="s-retning-mot">Mot {r.mot}</div>
                  {r.avganger.filter((a) => Date.parse(a.tid) > naa.getTime() - 30000).slice(0, antallBusser).map((a, i) => (
                    <div key={`${a.linje}${a.tid}${i}`} className="s-avgang">
                      <span className="s-linje">{a.linje}</span>
                      <span className="s-til">{a.til}</span>
                      <span className={a.sanntid ? 's-tid s-sanntid' : 's-tid'}>{minutterTil(a.tid, naa)}</span>
                    </div>
                  ))}
                </div>
              ))}
            </section>
            )}

            {vis.vaer_timer && (
            <section className={`${vis.buss && antallBusser >= 5 ? 's-kort s-vaer s-vaer-lav' : 's-kort s-vaer'} s-klikk`} role="button" onClick={() => setPopup({ type: 'vaer' })}>
              {!vaer && <div className="s-tom">Henter værmelding …</div>}
              {vaer?.timer?.length > 0 && (
                <div className="s-timer">
                  {vaer.timer.filter((_, i) => i % 2 === 0).slice(0, 6).map((t) => (
                    <div key={t.tid} className="s-time">
                      <span className="s-time-kl">{new Date(t.tid).toLocaleTimeString('nb-NO', { hour: '2-digit', timeZone: 'Europe/Oslo' })}</span>
                      <span className="s-time-ikon">{vaerIkon(t.symbol)}</span>
                      <span className="s-time-temp">{grader(t.temp)}</span>
                      <span className="s-time-nedbor">{t.nedbor ? `${t.nedbor} mm` : ''}</span>
                    </div>
                  ))}
                </div>
              )}
            </section>
            )}
          </div>
          )}
        </div>
        )}

        {/* Nyheter */}
        {vis.nyheter && (
        <footer className={kolonner ? 's-nyheter' : 's-nyheter s-fyll'}>
          {synligeNyheter.map((n) => (
            <article key={n.tittel} className="s-nyhet s-klikk" role="button" onClick={() => setPopup({ type: 'nyhet', tittel: n.tittel })}>
              {n.bilde && <img src={n.bilde} alt="" />}
              <div>
                <span className="s-nyhet-kilde">{n.kilde}</span>
                <h3>{n.tittel}</h3>
              </div>
            </article>
          ))}
          {!synligeNyheter.length && (
            <div className="s-tom">
              {!ekstern ? 'Henter nyheter …'
                : (ekstern.nyhetsfeil || []).some((f) => / 429/.test(f))
                  ? 'NRK har bedt oss vente litt med å hente nyheter (for mange forespørsler). Prøver igjen om ca. 20 minutter.'
                  : `Fikk ikke hentet nyheter${ekstern.nyhetsfeil?.length ? ` (${ekstern.nyhetsfeil.join(', ')})` : ''} – prøver igjen snart`}
            </div>
          )}
        </footer>
        )}

        {melding && (
          <div className="s-melding" role="status">
            <span>{melding.tekst}</span>
            {melding.angre && <button type="button" onClick={melding.angre}>Angre</button>}
          </div>
        )}
        {popup?.type === 'kalender' && <KalenderPopup dager={kalenderDager} antall={Math.max(2, Number(valg.kal_dager) || 14)} idag={idag} medlemmer={medlemmer} dagNavn={dagNavn} onClose={() => setPopup(null)} />}
        {popup?.type === 'middag' && <MiddagPopup uker={[['Denne uken', ukedager], ['Neste uke', nesteUke]]} idag={idag} middagFor={middagFor} onClose={() => setPopup(null)} />}
        {popup?.type === 'oppgaver' && <OppgavePopup grupper={oppgaveGrupper} idag={idag} medlemmer={medlemmer} onFullfor={fullfor} onClose={() => setPopup(null)} />}
        {popup?.type === 'tomming' && <TommePopup tomming={tomming} idag={idag} imorgen={imorgen} onClose={() => setPopup(null)} />}
        {popup?.type === 'vaer' && <VaerPopup vaer={vaer} lat={params.lat} lon={params.lon} onClose={() => setPopup(null)} />}
        {popup?.type === 'nyhet' && <NyhetPopup nyheter={nyheter} valgt={popup.tittel} onVelg={(tittel) => setPopup({ type: 'nyhet', tittel })} onClose={() => setPopup(null)} />}
      </div>
    </div>
  );
}

// ---------- Linjer på skjermen ----------
function Personer({ eposter, medlemmer, familie = true }) {
  const liste = eposter.length ? eposter : familie ? [null] : [];
  return (
    <span className="s-personer">
      {liste.slice(0, 4).map((e) => (
        <span key={e || 'familie'} className="s-person" style={{ background: e ? fargeFor(medlemmer, e) : '#8A8F88' }} title={e ? navnFor(medlemmer, e) : 'Hele familien'}>
          {e ? navnFor(medlemmer, e).slice(0, 1) : 'A'}
        </span>
      ))}
    </span>
  );
}

function Hendelse({ h, dato, medlemmer, liten = false }) {
  const alder = h.type === 'bursdag' && h.fodselsar ? fraIso(dato).getFullYear() - h.fodselsar : null;
  return (
    <div className={liten ? 's-hendelse s-liten' : 's-hendelse'}>
      <span className="s-hendelse-tid">{h.type === 'bursdag' ? <Icon name="cake" size={liten ? 24 : 30} /> : h.tid ? klokke(h.tid) : 'Hele dagen'}</span>
      <span className="s-hendelse-tekst">
        {h.type === 'bursdag' ? `${h.tittel} har bursdag${alder ? ` (${alder})` : ''}` : h.tittel}
        {h.sted && <span className="s-sted"> · {h.sted}</span>}
      </span>
      <Personer eposter={eiereFor(h)} medlemmer={medlemmer} familie={h.type !== 'bursdag'} />
    </div>
  );
}

function fristEtikett(frist, idag) {
  if (!frist) return '';
  const dager = Math.round((fraIso(frist) - fraIso(idag)) / 86400000);
  if (dager < 0) return dager === -1 ? 'fra i går' : `${-dager} dager over`;
  if (dager === 0) return 'i dag';
  if (dager === 1) return 'i morgen';
  if (dager < 7) return UKEDAGER[fraIso(frist).getDay()];
  return `${fraIso(frist).getDate()}. ${MND[fraIso(frist).getMonth()]}`;
}

// ---------- Tømmedager (BIR) ----------
// Egne farger (ikke BIRs ikoner): én prikk per avfallstype
const AVFALL = {
  mat: { kort: 'Mat', navn: 'Matavfall', farge: '#6E8B3D' },
  rest: { kort: 'Rest', navn: 'Restavfall', farge: '#5E6360' },
  papir: { kort: 'Papir', navn: 'Papir og plastemballasje', farge: '#3D6FB6' },
  glass: { kort: 'Glass', navn: 'Glass- og metallemballasje', farge: '#2F8C8C' },
  plast: { kort: 'Plast', navn: 'Plastemballasje', farge: '#C8613F' },
};
// Neste tømming per avfallstype, alltid i samme rekkefølge (mat, rest, papir, glass), så hver type står på samme sted
function nesteTomming(datoer, idag) {
  const neste = new Map();
  for (const { dato, typer } of datoer || []) {
    if (dato < idag) continue;
    for (const t of typer) if (AVFALL[t] && !neste.has(t)) neste.set(t, dato);
  }
  return Object.keys(AVFALL).filter((t) => neste.has(t)).map((type) => ({ type, dato: neste.get(type) }));
}
function tommeDag(dato, idag) {
  const dager = Math.round((fraIso(dato) - fraIso(idag)) / 86400000);
  if (dager === 0) return 'i dag';
  if (dager === 1) return 'i morgen';
  const d = fraIso(dato);
  return dager < 28 ? `${UKEDAGER[d.getDay()].slice(0, 3)} ${d.getDate()}.` : `${d.getDate()}. ${MND[d.getMonth()]}`;
}

function TommePopup({ tomming, idag, imorgen, onClose }) {
  const kommende = (tomming?.datoer || []).filter((d) => d.dato >= idag);
  const maaneder = [];
  for (const d of kommende) {
    const m = d.dato.slice(0, 7);
    if (maaneder.at(-1)?.m !== m) maaneder.push({ m, liste: [] });
    maaneder.at(-1).liste.push(d);
  }
  return (
    <Popup tittel="Tømmekalender" under={`${tomming?.adresse || ''} · fra BIR`} onClose={onClose}>
      {!kommende.length && <p className="s-tom">{tomming?.feil ? `Fikk ikke hentet tømmedager (${tomming.feil}).` : 'Ingen tømmedager funnet.'}</p>}
      {kommende.length > 0 && (
        <>
          <div className="s-pt-forklaring">
            {Object.entries(AVFALL).filter(([t]) => kommende.some((d) => d.typer.includes(t))).map(([t, a]) => (
              <span key={t}><span className="s-tomme-prikk" style={{ background: a.farge }} />{a.navn}</span>
            ))}
          </div>
          <div className="s-pt">
            {maaneder.slice(0, 4).map(({ m, liste }) => (
              <div key={m} className="s-pt-mnd">
                <h3 className="s-pv-h3">{storForbokstav(MANEDER[Number(m.slice(5)) - 1])} {m.slice(0, 4)}</h3>
                {liste.map(({ dato, typer }) => (
                  <div key={dato} className={dato === idag || dato === imorgen ? 's-pt-rad s-snart' : 's-pt-rad'}>
                    <span className="s-pt-dato">{dato === idag ? 'I dag' : dato === imorgen ? 'I morgen' : `${UKEDAGER[fraIso(dato).getDay()].slice(0, 3)} ${fraIso(dato).getDate()}.`}</span>
                    <span className="s-pt-typer">
                      {typer.map((t) => AVFALL[t] && (
                        <span key={t} className="s-pt-type"><span className="s-tomme-prikk" style={{ background: AVFALL[t].farge }} />{AVFALL[t].kort}</span>
                      ))}
                    </span>
                  </div>
                ))}
              </div>
            ))}
          </div>
        </>
      )}
    </Popup>
  );
}

function OppgaveLinje({ o, idag, medlemmer, onFullfor }) {
  const over = o.frist && o.frist < idag;
  const [gjort, setGjort] = useState(false);
  async function kryss(e) {
    e.stopPropagation();
    if (gjort) return;
    setGjort(true);
    await new Promise((ok) => setTimeout(ok, 450)); // vis haken litt før raden forsvinner
    if (!(await onFullfor?.(o))) setGjort(false);
  }
  return (
    <div className={gjort ? 's-oppgave s-gjort' : 's-oppgave'}>
      <button type="button" className="s-hake" aria-label={`Ferdig: ${o.tittel}`} onClick={kryss}>
        {gjort && <Icon name="check" size={22} strokeWidth={3} />}
      </button>
      <span className="s-oppgave-tekst">{o.tittel}</span>
      {o.frist && o.frist !== idag && <span className={over ? 's-oppg-frist s-over' : 's-oppg-frist'}>{fristEtikett(o.frist, idag)}</span>}
      <Personer eposter={tildelteFor(o)} medlemmer={medlemmer} familie={false} />
    </div>
  );
}

// ---------- Detaljvisninger (åpnes ved trykk, lukkes med ✕, trykk utenfor eller etter 90 s) ----------
function Popup({ tittel, under, onClose, children }) {
  return (
    <div className="s-popup-bak" onClick={onClose}>
      <div className="s-popup" role="dialog" aria-label={tittel} onClick={(e) => e.stopPropagation()}>
        <header className="s-popup-topp">
          <div>
            <h2>{tittel}</h2>
            {under && <p>{under}</p>}
          </div>
          <button type="button" className="s-lukk" aria-label="Lukk" onClick={onClose}><Icon name="close" size={40} /></button>
        </header>
        {children}
      </div>
    </div>
  );
}

function KalenderPopup({ dager, antall, idag, medlemmer, dagNavn, onClose }) {
  const synlige = dager.filter((d) => d.liste.length || d.dato === idag);
  return (
    <Popup tittel="Kalender" under={`De neste ${antall} dagene`} onClose={onClose}>
      <div className="s-pk">
        {synlige.map(({ dato, liste }) => (
          <div key={dato} className="s-pk-dag">
            <div className={dato === idag ? 's-kal-dagnavn s-idag' : 's-kal-dagnavn'}>
              {dagNavn(dato)} <span>{fraIso(dato).getDate()}. {MND[fraIso(dato).getMonth()]}</span>
            </div>
            {!liste.length && <div className="s-tom">Ingenting i kalenderen</div>}
            {liste.map((h) => <Hendelse key={`${h.id}${dato}`} h={h} dato={dato} medlemmer={medlemmer} />)}
          </div>
        ))}
        {synlige.length <= 1 && <p className="s-tom">Ingen flere avtaler de neste {antall} dagene.</p>}
      </div>
    </Popup>
  );
}

function MiddagPopup({ uker, idag, middagFor, onClose }) {
  return (
    <Popup tittel="Middager" under="Denne og neste uke" onClose={onClose}>
      <div className="s-pm">
        {uker.map(([navn, dager]) => (
          <div key={navn}>
            <h3 className="s-pv-h3">{navn}</h3>
            <ul className="s-middagsliste">
              {dager.map((d) => {
                const m = middagFor(d);
                return (
                  <li key={d} className={`${d === idag ? 's-idag-rad' : ''} ${d < idag ? 's-forbi' : ''}`}>
                    <span className="s-middag-dag">{UKEDAGER[fraIso(d).getDay()].slice(0, 3)} <small>{fraIso(d).getDate()}.</small></span>
                    <span className={m.navn ? 's-middag-navn' : 's-middag-navn s-tom'}>
                      {m.navn || '–'}
                      {m.notat && <small className="s-pm-notat">{m.notat}</small>}
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
    </Popup>
  );
}

function OppgavePopup({ grupper, idag, medlemmer, onFullfor, onClose }) {
  const deler = [['Over fristen', grupper.over, 's-over'], ['I dag', grupper.idag], ['Resten av uken', grupper.uke], ['Senere', grupper.senere], ['Uten frist', grupper.uten]]
    .filter(([, l]) => l.length);
  const antall = deler.reduce((n, [, l]) => n + l.length, 0);
  // To kolonner: gruppene i rekkefølge, venstre fylles til omtrent halvparten
  const kolonner = [[], []];
  let brukt = 0;
  for (const d of deler) { (brukt < antall / 2 || !kolonner[0].length ? kolonner[0] : kolonner[1]).push(d); brukt += d[1].length + 1; }
  return (
    <Popup tittel="Oppgaver" under={`${antall} åpne · trykk på ringen når en oppgave er gjort`} onClose={onClose}>
      <div className="s-po">
        {!deler.length && <p className="s-tom">Ingen åpne oppgaver.</p>}
        {kolonner.map((kol, i) => (
          <div key={i} className="s-po-kolonne">
            {kol.map(([navn, liste, klasse]) => (
              <div key={navn} className="s-po-gruppe">
                <h3 className={`s-pv-h3 ${klasse || ''}`}>{navn} ({liste.length})</h3>
                {liste.map((o) => <OppgaveLinje key={o.id} o={o} idag={idag} medlemmer={medlemmer} onFullfor={onFullfor} />)}
              </div>
            ))}
          </div>
        ))}
      </div>
    </Popup>
  );
}

const KOMPASS = ['nord', 'nordøst', 'øst', 'sørøst', 'sør', 'sørvest', 'vest', 'nordvest'];
const vindFra = (g) => (g == null ? '' : KOMPASS[Math.round(g / 45) % 8]);
const timeKl = (iso) => new Date(iso).toLocaleTimeString('nb-NO', { hour: '2-digit', timeZone: 'Europe/Oslo' });
const osloDato = (iso) => new Date(iso).toLocaleDateString('sv-SE', { timeZone: 'Europe/Oslo' }); // ÅÅÅÅ-MM-DD
const klokkeslett = (d) => d.toLocaleTimeString('nb-NO', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Oslo' });
const storForbokstav = (t) => t.replace(/^./, (c) => c.toUpperCase());
const MANEDER = ['januar', 'februar', 'mars', 'april', 'mai', 'juni', 'juli', 'august', 'september', 'oktober', 'november', 'desember'];
const datoTekst = (d) => { const x = fraIso(d); return `${x.getDate()}. ${MANEDER[x.getMonth()]}`; };

// Vindstyrke etter Beaufort-skalaen, slik yr.no beskriver den
const BEAUFORT = [[0.3, 'Stille'], [1.6, 'Flau vind'], [3.4, 'Svak vind'], [5.5, 'Lett bris'], [8, 'Laber bris'], [10.8, 'Frisk bris'],
  [13.9, 'Liten kuling'], [17.2, 'Stiv kuling'], [20.8, 'Sterk kuling'], [24.5, 'Liten storm'], [28.5, 'Full storm'], [32.7, 'Sterk storm'], [Infinity, 'Orkan']];
function vindbeskrivelse(t) {
  if (t.vind == null) return '';
  const navn = BEAUFORT.find(([grense]) => t.vind < grense)[1];
  if (navn === 'Stille') return 'Stille';
  return `${navn}${t.vindretning != null ? ` fra ${vindFra(t.vindretning)}` : ''}${t.kast != null ? ` med vindkast på ${Math.round(t.kast)} m/s` : ''}`;
}
// Pil som peker dit vinden blåser (som på yr.no)
const Vindpil = ({ fra }) => (fra == null ? null : (
  <svg className="s-pil" viewBox="0 0 24 24" style={{ transform: `rotate(${fra + 180}deg)` }} aria-hidden="true">
    <path d="M12 3v18M12 3l-5 6M12 3l5 6" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
));

// Soloppgang og solnedgang (soloppgangslikningen, nøyaktig til et par minutter)
function solTider(dato, lat, lon) {
  const rad = Math.PI / 180;
  const jd = Date.parse(`${dato}T12:00:00Z`) / 86400000 + 2440587.5;
  const n = Math.ceil(jd - 2451545 + 0.0008);
  const jStjerne = n - lon / 360;
  const M = (357.5291 + 0.98560028 * jStjerne) % 360;
  const C = 1.9148 * Math.sin(M * rad) + 0.02 * Math.sin(2 * M * rad) + 0.0003 * Math.sin(3 * M * rad);
  const lambda = (M + C + 180 + 102.9372) % 360;
  const jTransitt = 2451545 + jStjerne + 0.0053 * Math.sin(M * rad) - 0.0069 * Math.sin(2 * lambda * rad);
  const sinD = Math.sin(lambda * rad) * Math.sin(23.4397 * rad);
  const cosD = Math.cos(Math.asin(sinD));
  const cosW = (Math.sin(-0.833 * rad) - Math.sin(lat * rad) * sinD) / (Math.cos(lat * rad) * cosD);
  if (cosW > 1 || cosW < -1) return null; // mørketid eller midnattssol
  const w = Math.acos(cosW) / rad;
  const tilDato = (j) => new Date((j - 2440587.5) * 86400000);
  return { opp: tilDato(jTransitt - w / 360), ned: tilDato(jTransitt + w / 360) };
}

function VaerPopup({ vaer, lat, lon, onClose }) {
  if (!vaer || vaer.feil) {
    return <Popup tittel="Været" onClose={onClose}><p className="s-tom">{vaer?.feil ? 'Fikk ikke hentet værmeldingen' : 'Henter værmelding …'}</p></Popup>;
  }
  const naa = vaer.naa;
  const timer = (vaer.timer || []).slice(0, 24);
  const dager = vaer.dager || [];
  const idag = osloDato(new Date().toISOString());
  const sol = solTider(idag, lat, lon);
  const under = [
    naa && `Nå ${grader(naa.temp)} ${vaerTekst(naa.symbol).toLowerCase()}`,
    sol && `Sol opp ${klokkeslett(sol.opp)} · ned ${klokkeslett(sol.ned)}`,
    'MET Norge / yr',
  ].filter(Boolean).join('  ·  ');
  let forrige = idag;
  return (
    <Popup tittel={`I dag ${datoTekst(idag)}`} under={under} onClose={onClose}>
      <div className="s-pv">
        <div className="s-pv-tabell">
          <table>
            <thead>
              <tr><th>Tid</th><th>Vær</th><th className="h">Temp.</th><th className="h">Nedbør mm</th><th className="h">Vind (kast) m/s</th><th>Vindbeskrivelse</th></tr>
            </thead>
            <tbody>
              {timer.map((t) => {
                const d = osloDato(t.tid);
                const nyDag = d !== forrige;
                forrige = d;
                return [
                  nyDag && (
                    <tr key={`dag${d}`} className="s-pv-dagrad">
                      <td colSpan={6}>{storForbokstav(UKEDAGER[fraIso(d).getDay()])} {datoTekst(d)}</td>
                    </tr>
                  ),
                  <tr key={t.tid}>
                    <td className="s-pv-kl">{timeKl(t.tid)}</td>
                    <td className="s-pv-ikon">{vaerIkon(t.symbol)}</td>
                    <td className={`h s-pv-temp ${t.temp != null && t.temp <= 0 ? 'kald' : 'varm'}`}>{grader(t.temp)}</td>
                    <td className="h s-pv-ned">{t.nedbor ? String(t.nedbor).replace('.', ',') : ''}</td>
                    <td className="h s-pv-vind">
                      {t.vind != null && <>{Math.round(t.vind)}{t.kast != null && <span className="s-pv-kast"> ({Math.round(t.kast)})</span>} <Vindpil fra={t.vindretning} /></>}
                    </td>
                    <td className="s-pv-beskr">{vindbeskrivelse(t)}</td>
                  </tr>,
                ];
              })}
            </tbody>
          </table>
        </div>
        <div className="s-pv-hoyre">
          <h3 className="s-pv-h3">Neste dager</h3>
          <ul className="s-pv-dager">
            {dager.map((d, i) => (
              <li key={d.dato}>
                <span className="s-pv-dag">{i === 0 ? 'I dag' : storForbokstav(UKEDAGER[fraIso(d.dato).getDay()])}</span>
                <span className="s-pv-dikon">{vaerIkon(d.symbol)}</span>
                <span className="s-pv-dtemp"><b>{grader(d.maks)}</b> / {grader(d.min)}</span>
                <span className="s-pv-dned">{d.nedbor ? `${String(d.nedbor).replace('.', ',')} mm` : ''}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </Popup>
  );
}

function nyhetstid(tid) {
  const ms = Date.parse(tid);
  if (!ms) return '';
  const min = Math.round((Date.now() - ms) / 60000);
  if (min < 60) return `${Math.max(1, min)} min siden`;
  if (min < 24 * 60) return `${Math.round(min / 60)} t siden`;
  return new Date(ms).toLocaleDateString('nb-NO', { day: 'numeric', month: 'short' });
}

// Hele saken hentes som tekst via funksjonen og vises her – skjermen åpner aldri nettsiden selv
// (på en TV eller et nettbrett i kioskmodus finnes det ingen tilbakeknapp).
const artikler = new Map();
function NyhetSak({ sak }) {
  const [full, setFull] = useState(() => artikler.get(sak.lenke) || null);
  const [feil, setFeil] = useState('');
  const [qr, setQr] = useState('');
  useEffect(() => {
    if (!sak.lenke || artikler.has(sak.lenke)) return undefined;
    let aktiv = true;
    callFunction('artikkel', { url: sak.lenke })
      .then((d) => { if (d?.error) throw new Error(d.error); artikler.set(sak.lenke, d); if (aktiv) setFull(d); })
      .catch((e) => aktiv && setFeil(e.message || 'Fikk ikke hentet saken'));
    return () => { aktiv = false; };
  }, [sak.lenke]);
  useEffect(() => {
    if (!sak.lenke) return undefined;
    let aktiv = true;
    import('qrcode').then((m) => m.default.toDataURL(sak.lenke, { margin: 1, width: 300, color: { dark: '#1F2A24', light: '#F6F1E9' } }))
      .then((u) => aktiv && setQr(u)).catch(() => {});
    return () => { aktiv = false; };
  }, [sak.lenke]);
  const blokker = full?.blokker || [];
  return (
    <article className="s-pn-sak">
      {(full?.bilde || sak.bilde) && <img src={full?.bilde || sak.bilde} alt="" />}
      <span className="s-pn-meta">{sak.kilde} · {nyhetstid(sak.tid)}</span>
      <h3>{sak.tittel}</h3>
      {(full?.ingress || sak.ingress) && <p className="s-pn-ingress">{full?.ingress || sak.ingress}</p>}
      {!full && !feil && sak.lenke && <p className="s-tom">Henter hele saken …</p>}
      {blokker.map((b, i) => (b.type === 'h' ? <h4 key={i}>{b.tekst}</h4> : <p key={i}>{b.tekst}</p>))}
      {(feil || (full && !blokker.length)) && (
        <p className="s-tom">{feil ? `Fikk ikke hentet hele saken (${feil}).` : 'Resten av saken kan bare leses på nrk.no.'} Skann koden for å lese den på mobilen.</p>
      )}
      {qr && (
        <div className="s-pn-qr">
          <img src={qr} alt="QR-kode til saken" />
          <span><b>Les på mobilen</b>Skann koden med kameraet for å åpne saken på nrk.no.</span>
        </div>
      )}
    </article>
  );
}

function NyhetPopup({ nyheter, valgt, onVelg, onClose }) {
  const sak = nyheter.find((n) => n.tittel === valgt) || nyheter[0];
  return (
    <Popup tittel="Nyheter" under={[...new Set(nyheter.map((n) => n.kilde))].join(' · ')} onClose={onClose}>
      <div className="s-pn">
        <ul className="s-pn-liste">
          {nyheter.map((n) => (
            <li key={n.tittel} className={n === sak ? 's-pn-valgt' : ''} onClick={() => onVelg(n.tittel)}>
              <span className="s-pn-meta">{n.kilde} · {nyhetstid(n.tid)}</span>
              <span className="s-pn-tittel">{n.tittel}</span>
            </li>
          ))}
        </ul>
        {sak ? <NyhetSak key={sak.lenke || sak.tittel} sak={sak} /> : <p className="s-tom">Ingen nyheter å vise</p>}
      </div>
    </Popup>
  );
}
