import { useEffect, useMemo, useState } from 'react';
import { callFunction } from '../supabase.js';
import { useHendelser, useMedlemmer, useMiddager, hentPlan, navnFor, fargeFor, eiereFor, useInnstillingerLive, skjermValg } from '../data.js';
import { utvid } from './Kalender.jsx';
import { UKEDAGER, MND, isoDato, iDag, fraIso, mandagI, leggTilDager, klokke } from '../util.js';

// Skjermvisning for TV eller nettbrett: …/#/skjerm
// Hva som vises velges under Innstillinger → Infoskjerm. Adressen kan overstyre holdeplass og sted for været:
// ?stopp=NSR:StopPlace:32071&lat=60.3442&lon=5.186
const W = 1920; const H = 1080;
const STED = { lat: 60.3442, lon: 5.186 }; // Vatnaneset 5
// Bredden på kolonnene (andel) – kolonner som er skrudd av gir plass til de andre
const BREDDE = { kalender: 660, middager: 460, hoyre: 664 };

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

// MET-symboler → emoji (symbolkodene er de samme som på yr.no)
function vaerIkon(kode = '') {
  const natt = kode.endsWith('_night');
  const k = kode.replace(/_(day|night|polartwilight)$/, '');
  if (k.includes('thunder')) return '⛈️';
  if (k.includes('snow')) return '❄️';
  if (k.includes('sleet')) return '🌨️';
  if (k.includes('showers')) return '🌦️';
  if (k.includes('rain')) return '🌧️';
  if (k === 'fog') return '🌫️';
  if (k === 'cloudy') return '☁️';
  if (k === 'partlycloudy') return natt ? '☁️' : '⛅';
  if (k === 'fair') return natt ? '🌙' : '🌤️';
  if (k === 'clearsky') return natt ? '🌙' : '☀️';
  return '🌡️';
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
  };
  const skala = useSkala();
  const naa = useNaa(1000);
  const { rader: hendelser } = useHendelser();
  const medlemmer = useMedlemmer();
  const middager = useMiddager();
  const [plan, setPlan] = useState({});
  const [ekstern, setEkstern] = useState(null);
  const [nyhetNr, setNyhetNr] = useState(0);

  // Skjul musepeker og hold skjermen våken der nettleseren tillater det
  useEffect(() => {
    document.body.classList.add('skjerm-modus');
    let laas = null;
    const vaak = () => navigator.wakeLock?.request('screen').then((l) => { laas = l; }).catch(() => {});
    vaak();
    document.addEventListener('visibilitychange', vaak);
    return () => { document.body.classList.remove('skjerm-modus'); document.removeEventListener('visibilitychange', vaak); laas?.release?.().catch(() => {}); };
  }, []);

  // Buss hvert 30. sekund (vær og nyheter mellomlagres på serveren)
  useEffect(() => {
    const hent = () => callFunction('skjerm', params).then(setEkstern).catch(() => {});
    hent();
    const t = setInterval(hent, 30000);
    return () => clearInterval(t);
  }, [params.stopp, params.lat, params.lon, params.buss, params.vaer, params.nyheter, params.kilder]); // eslint-disable-line react-hooks/exhaustive-deps

  // Ukens middager (oppdateres hvert 5. minutt og ved ny dag)
  const idag = iDag();
  const mandag = mandagI(new Date());
  const ukedager = Array.from({ length: 7 }, (_, i) => isoDato(leggTilDager(mandag, i)));
  useEffect(() => {
    const hent = () => hentPlan(ukedager[0], ukedager[6]).then((r) => setPlan(Object.fromEntries(r.map((x) => [x.dato, x])))).catch(() => {});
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
  const kalenderDager = useMemo(() => {
    const antall = Math.max(2, Number(valg.kal_dager) || 7);
    const til = isoDato(leggTilDager(fraIso(idag), antall - 1));
    const alle = utvid(hendelser || [], idag, til);
    return Array.from({ length: antall }, (_, i) => {
      const d = isoDato(leggTilDager(fraIso(idag), i));
      return { dato: d, liste: alle.filter((h) => h.forekomst === d) };
    }).filter((d, i) => i < 2 || d.liste.length); // i dag og i morgen alltid, ellers bare dager med noe
  }, [hendelser, idag, valg.kal_dager]);

  const vaer = ekstern?.vaer;
  const buss = ekstern?.buss;
  const antallBusser = Math.min(5, Math.max(1, Number(valg.busser) || 3));
  const hoyre = vis.buss || vis.vaer_timer;
  const kolonner = [vis.kalender && BREDDE.kalender, vis.middager && BREDDE.middager, hoyre && BREDDE.hoyre]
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
            <div className="s-dager">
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
            <div className="s-vaer-naa">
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
          {/* Kalender */}
          {vis.kalender && (
          <section className="s-kort s-kalender">
            <h2 className="s-tittel">📅 Kalender</h2>
            <div className="s-kal-liste">
              {kalenderDager.map(({ dato, liste }) => (
                <div key={dato} className="s-kal-dag">
                  <div className={dato === idag ? 's-kal-dagnavn s-idag' : 's-kal-dagnavn'}>
                    {dagNavn(dato)} <span>{fraIso(dato).getDate()}. {MND[fraIso(dato).getMonth()]}</span>
                  </div>
                  {!liste.length && <div className="s-tom">Ingenting i kalenderen</div>}
                  {liste.slice(0, 5).map((h) => {
                    const personer = eiereFor(h);
                    const alder = h.type === 'bursdag' && h.fodselsar ? fraIso(dato).getFullYear() - h.fodselsar : null;
                    return (
                      <div key={`${h.id}${dato}`} className="s-hendelse">
                        <span className="s-hendelse-tid">{h.tid ? klokke(h.tid) : 'Hele dagen'}</span>
                        <span className="s-hendelse-tekst">
                          {h.type === 'bursdag' ? `🎂 ${h.tittel} har bursdag${alder ? ` (${alder})` : ''}` : h.tittel}
                          {h.sted && <span className="s-sted"> · {h.sted}</span>}
                        </span>
                        <span className="s-personer">
                          {(personer.length ? personer : [null]).slice(0, 4).map((e) => (
                            <span key={e || 'familie'} className="s-person" style={{ background: fargeFor(medlemmer, e) }}>
                              {e ? navnFor(medlemmer, e).slice(0, 1) : '♥'}
                            </span>
                          ))}
                        </span>
                      </div>
                    );
                  })}
                  {liste.length > 5 && <div className="s-tom">+ {liste.length - 5} til</div>}
                </div>
              ))}
            </div>
          </section>
          )}

          {/* Middager */}
          {vis.middager && (
          <section className="s-kort s-middag">
            <h2 className="s-tittel">🍽️ Middager denne uken</h2>
            <ul className="s-middagsliste">
              {ukedager.map((d) => {
                const p = plan[d];
                const navn = p?.middag_id ? byId.get(p.middag_id)?.navn : p?.tekst;
                return (
                  <li key={d} className={`${d === idag ? 's-idag-rad' : ''} ${d < idag ? 's-forbi' : ''}`}>
                    <span className="s-middag-dag">{UKEDAGER[fraIso(d).getDay()].slice(0, 3)}</span>
                    <span className={navn ? 's-middag-navn' : 's-middag-navn s-tom'}>{navn || '–'}</span>
                  </li>
                );
              })}
            </ul>
          </section>
          )}

          {/* Buss og vær */}
          {hoyre && (
          <div className="s-hoyre">
            {vis.buss && (
            <section className={['s-kort s-buss', !vis.vaer_timer && 's-fyll', vis.vaer_timer && antallBusser >= 4 && 's-tett'].filter(Boolean).join(' ')}>
              <h2 className="s-tittel">🚌 Buss fra {buss?.navn || 'Myren'}</h2>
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
            <section className={vis.buss && antallBusser >= 5 ? 's-kort s-vaer s-vaer-lav' : 's-kort s-vaer'}>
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
            <article key={n.tittel} className="s-nyhet">
              {n.bilde && <img src={n.bilde} alt="" />}
              <div>
                <span className="s-nyhet-kilde">{n.kilde}</span>
                <h3>{n.tittel}</h3>
              </div>
            </article>
          ))}
          {!synligeNyheter.length && <div className="s-tom">Henter nyheter …</div>}
        </footer>
        )}
      </div>
    </div>
  );
}
