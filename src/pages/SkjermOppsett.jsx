import { useEffect, useRef, useState } from 'react';
import {
  useInnstillinger, skjermValg, skjermKlar, lagreSkjerm,
  SKJERMDELER, HOLDEPLASSER, NYHETSKILDER,
} from '../data.js';
import Topbar from '../components/Topbar.jsx';
import Icon from '../components/Icon.jsx';
import { toast } from '../components/Toast.jsx';

// Innstillinger → Infoskjerm: velg hva TV-en/nettbrettet på #/skjerm skal vise.
// Valgene lagres for hele familien og vises på skjermen med en gang.
const skjermAdresse = () => `${window.location.origin}${window.location.pathname}#/skjerm`;

export default function SkjermOppsett() {
  const inn = useInnstillinger();
  const valg = skjermValg(inn);
  const klar = skjermKlar(inn);
  const egenStopp = !HOLDEPLASSER.some((h) => h.id === valg.stopp);
  const [stoppTekst, setStoppTekst] = useState(egenStopp ? valg.stopp : '');
  const [visEgen, setVisEgen] = useState(egenStopp);
  const [tommeTekst, setTommeTekst] = useState(valg.tomme_adresse);
  useEffect(() => { setTommeTekst(valg.tomme_adresse); }, [valg.tomme_adresse]);

  async function endre(endring) {
    try { await lagreSkjerm({ ...valg, ...endring }); } catch (e) { toast(e.message); }
  }
  const veksleDel = (id) => endre({ vis: { ...valg.vis, [id]: !valg.vis[id] } });
  const veksleKilde = (id) => {
    const har = valg.kilder.includes(id);
    if (har && valg.kilder.length === 1) { toast('Velg minst én nyhetskilde, eller skru av nyheter'); return; }
    endre({ kilder: har ? valg.kilder.filter((k) => k !== id) : [...valg.kilder, id] });
  };
  function lagreEgenStopp(e) {
    e.preventDefault();
    const id = stoppTekst.trim().replace(/^(\d+)$/, 'NSR:StopPlace:$1');
    if (!/^NSR:StopPlace:\d+$/.test(id)) { toast('Skriv f.eks. NSR:StopPlace:32071'); return; }
    endre({ stopp: id });
  }

  async function kopier() {
    try { await navigator.clipboard.writeText(skjermAdresse()); toast('Adressen er kopiert'); } catch { toast(skjermAdresse()); }
  }

  return (
    <main className="page">
      <a className="lenkeknapp tilbake" href="#/innstillinger"><Icon name="chevronL" size={18} /> Innstillinger</a>
      <Topbar tittel="Infoskjerm" under="Det som vises på TV-en eller nettbrettet" />

      {inn && !klar && (
        <p className="infoboks">For å lagre valgene må <b>skjerm.sql</b> kjøres i Supabase (SQL Editor → New query → lim inn → Run).</p>
      )}

      <Forhandsvisning />
      <div className="knapperad">
        <a className="btn btn-ghost vokse" href="#/skjerm" target="_blank" rel="noreferrer"><Icon name="external" size={18} /> Åpne skjermen</a>
        <button type="button" className="btn btn-ghost vokse" onClick={kopier}><Icon name="copy" size={18} /> Kopier adressen</button>
      </div>

      <section className="card stack">
        <h2 className="h2">Vis på skjermen</h2>
        <ul className="bryterliste">
          {SKJERMDELER.map((d) => (
            <Bryter key={d.id} navn={d.navn} info={d.info} paa={!!valg.vis[d.id]} disabled={!klar} onClick={() => veksleDel(d.id)} />
          ))}
        </ul>
        <p className="muted liten">Klokken og datoen vises alltid. Det du skrur av, gir plass til resten. Trykk på kalender, middag, oppgaver, vær, tømming eller nyheter på skjermen for mer.</p>
      </section>

      {valg.vis.buss && (
        <section className="card stack">
          <h2 className="h2">Buss</h2>
          <div className="field">Holdeplass
            <div className="chips">
              {HOLDEPLASSER.map((h) => (
                <button key={h.id} type="button" disabled={!klar} className={!visEgen && valg.stopp === h.id ? 'chip chip-on' : 'chip'}
                  onClick={() => { setVisEgen(false); endre({ stopp: h.id }); }}>{h.navn}</button>
              ))}
              <button type="button" disabled={!klar} className={visEgen ? 'chip chip-on' : 'chip'} onClick={() => setVisEgen(true)}>Annen …</button>
            </div>
          </div>
          {!visEgen && <p className="muted liten">{HOLDEPLASSER.find((h) => h.id === valg.stopp)?.info}</p>}
          {visEgen && (
            <form className="stack" onSubmit={lagreEgenStopp}>
              <div className="inputrad">
                <input value={stoppTekst} onChange={(e) => setStoppTekst(e.target.value)} placeholder="NSR:StopPlace:…" autoCapitalize="off" />
                <button type="submit" className="btn btn-primary btn-sm" disabled={!klar}>Bruk</button>
              </div>
              <p className="muted liten">Finn ID-en på <a href="https://stoppested.entur.org" target="_blank" rel="noreferrer">stoppested.entur.org</a>: søk opp holdeplassen og kopier «NSR:StopPlace:…».</p>
            </form>
          )}
          <div className="field">Avganger per retning
            <Segment verdier={[2, 3, 4, 5]} valgt={valg.busser} disabled={!klar} onChange={(n) => endre({ busser: n })} />
          </div>
          {valg.busser > 3 && valg.vis.tomming && <p className="muted liten">Med {valg.busser} avganger står bussene litt tettere, så tømmekortet får plass.</p>}
        </section>
      )}

      {valg.vis.kalender && (
        <section className="card stack">
          <h2 className="h2">Kalender</h2>
          <div className="field">Dager fremover når kalenderen åpnes
            <Segment verdier={[7, 14, 30]} tekst={(n) => `${n} dager`} valgt={valg.kal_dager} disabled={!klar} onChange={(n) => endre({ kal_dager: n })} />
          </div>
          <p className="muted liten">På skjermen vises i dag og i morgen. Trykk på kalenderen for å se dagene fremover.</p>
        </section>
      )}

      {valg.vis.tomming && (
        <section className="card stack">
          <h2 className="h2">Tømmedager</h2>
          <form className="stack" onSubmit={(e) => {
            e.preventDefault();
            const a = tommeTekst.trim();
            if (a.length < 3) { toast('Skriv adressen, f.eks. Vatnaneset 5'); return; }
            endre({ tomme_adresse: a });
          }}>
            <div className="field">Adresse hos BIR
              <div className="inputrad">
                <input value={tommeTekst} onChange={(e) => setTommeTekst(e.target.value)} placeholder="Vatnaneset 5" />
                <button type="submit" className="btn btn-primary btn-sm" disabled={!klar || tommeTekst.trim() === valg.tomme_adresse}>Bruk</button>
              </div>
            </div>
          </form>
          <p className="muted liten">Datoene hentes fra tømmekalenderen på bir.no to ganger i døgnet. Trykk på kortet på skjermen for å se de neste månedene.</p>
        </section>
      )}

      {valg.vis.nyheter && (
        <section className="card stack">
          <h2 className="h2">Nyheter</h2>
          <ul className="bryterliste">
            {NYHETSKILDER.map((k) => (
              <Bryter key={k.id} navn={k.navn} paa={valg.kilder.includes(k.id)} disabled={!klar} onClick={() => veksleKilde(k.id)} />
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}

function Bryter({ navn, info, paa, disabled, onClick }) {
  return (
    <li>
      <span className="vokse">{navn}{info && <><br /><span className="muted liten">{info}</span></>}</span>
      <button type="button" role="switch" aria-checked={paa} aria-label={navn}
        className={paa ? 'bryter bryter-paa' : 'bryter'} disabled={disabled} onClick={onClick}><span /></button>
    </li>
  );
}

function Segment({ verdier, valgt, onChange, tekst = String, disabled }) {
  return (
    <div className="segment" role="radiogroup">
      {verdier.map((v) => (
        <button key={v} type="button" role="radio" aria-checked={valgt === v} disabled={disabled}
          className={valgt === v ? 'seg seg-on' : 'seg'} onClick={() => onChange(v)}>{tekst(v)}</button>
      ))}
    </div>
  );
}

// Levende forhåndsvisning av skjermen, skalert ned til bredden på siden
function Forhandsvisning() {
  const boks = useRef(null);
  const [skala, setSkala] = useState(0.2);
  useEffect(() => {
    const el = boks.current;
    if (!el) return undefined;
    const tilpass = () => setSkala(el.clientWidth / 1920);
    tilpass();
    const ro = new ResizeObserver(tilpass);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div className="skjerm-forhand" ref={boks} style={{ height: 1080 * skala }}>
      <iframe title="Forhåndsvisning av infoskjermen" src="#/skjerm" tabIndex={-1}
        style={{ width: 1920, height: 1080, transform: `scale(${skala})` }} />
    </div>
  );
}
