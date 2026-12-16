import { useEffect, useMemo, useRef, useState } from 'react';
import { supabase, callFunction } from '../supabase.js';
import { useOppgaver, useMedlemmer, navnFor, fargeFor, lagreOppgave, useRett, tildelteFor, harOppgaven } from '../data.js';
import KunInnsyn from '../components/KunInnsyn.jsx';
import {
  iDag, isoDato, fraIso, leggTilDager, fristTekst, GJENTAKELSE_OPPGAVE, initialer, relativDato,
  gjentakTekst, UKEDAG_KORT, forsteUkedag, kortDato,
} from '../util.js';
import Topbar from '../components/Topbar.jsx';
import Sheet from '../components/Sheet.jsx';
import Icon from '../components/Icon.jsx';
import { toast } from '../components/Toast.jsx';

const FORSLAG = ['Støvsuge', 'Vaske matboks', 'Tømme søppel', 'Tømme oppvaskmaskinen', 'Rydde rommet', 'Bære ut papp og plast', 'Vaske badet', 'Re opp senga'];

export default function Oppgaver({ email }) {
  const { rader, setRader, feil } = useOppgaver();
  const medlemmer = useMedlemmer();
  const [filter, setFilter] = useState('alle');
  const [apen, setApen] = useState(null);
  const [visFerdige, setVisFerdige] = useState(false);
  const [visPause, setVisPause] = useState(false);
  const kan = useRett('oppgaver');
  const kanKrysse = (o) => kan || harOppgaven(o, meg);
  const meg = email.toLowerCase();
  const idag = iDag();
  const ukeslutt = isoDato(leggTilDager(fraIso(idag), 7 - ((fraIso(idag).getDay() + 6) % 7) - 1));

  const synlige = (rader || []).filter((o) => {
    if (filter === 'alle') return true;
    if (filter === 'mine') return harOppgaven(o, meg);
    if (filter === 'ingen') return !tildelteFor(o).length;
    return harOppgaven(o, filter);
  });
  const aapne = synlige.filter((o) => !o.ferdig && !o.pauset);
  const pausede = synlige.filter((o) => !o.ferdig && o.pauset);
  const ferdige = synlige.filter((o) => o.ferdig).sort((a, b) => (b.ferdig_tid || '').localeCompare(a.ferdig_tid || ''));

  const grupper = useMemo(() => {
    const g = { over: [], idag: [], uke: [], senere: [], uten: [] };
    for (const o of aapne) {
      if (!o.frist) g.uten.push(o);
      else if (o.frist < idag) g.over.push(o);
      else if (o.frist === idag) g.idag.push(o);
      else if (o.frist <= ukeslutt) g.uke.push(o);
      else g.senere.push(o);
    }
    return [
      ['over', 'Over fristen', g.over], ['idag', 'I dag', g.idag], ['uke', 'Resten av uken', g.uke],
      ['senere', 'Senere', g.senere], ['uten', 'Uten frist', g.uten],
    ].filter(([, , l]) => l.length);
  }, [aapne, idag, ukeslutt]);

  const mineAntall = (rader || []).filter((o) => !o.ferdig && !o.pauset && harOppgaven(o, meg)).length;

  async function fullfor(o) {
    setRader((l) => l.map((x) => (x.id === o.id ? { ...x, ferdig: true, ferdig_av: meg, ferdig_tid: new Date().toISOString() } : x)));
    const { error } = await supabase.rpc('fullfor_oppgave', { p_id: o.id });
    if (error) toast(error.message);
    else toast(o.gjentakelse !== 'ingen' ? `Bra! Kommer igjen ${gjentakTekst(o)}` : 'Bra jobba! ✔︎');
  }
  async function angre(o) {
    const { error } = await supabase.rpc('angre_oppgave', { p_id: o.id });
    if (error) toast(error.message);
  }

  return (
    <main className="page">
      <Topbar tittel="Oppgaver" under={rader ? `${aapne.length} åpne${mineAntall ? ` · ${mineAntall} på deg` : ''}` : ''}>
        {kan && <button type="button" className="ikonknapp ikonknapp-fylt" onClick={() => setApen({})} aria-label="Ny oppgave"><Icon name="plus" /></button>}
      </Topbar>

      <div className="chips scroll">
        {[['alle', 'Alle'], ['mine', 'Mine'], ...medlemmer.filter((m) => m.email.toLowerCase() !== meg).map((m) => [m.email.toLowerCase(), m.navn]), ['ingen', 'Uten ansvarlig']]
          .map(([id, navn]) => (
            <button key={id} type="button" className={filter === id ? 'chip chip-on' : 'chip'} onClick={() => setFilter(id)}>{navn}</button>
          ))}
      </div>

      {kan && <HurtigOppgave medlemmer={medlemmer} meg={meg} filter={filter} onFlereValg={(utkast) => setApen(utkast)} />}

      {!kan && <KunInnsyn hva="oppgavene (du kan krysse av dine egne)" />}
      {feil && <p className="feil">{feil}</p>}
      {rader == null && <div className="spinner" />}
      {rader && !aapne.length && (
        <div className="tom">
          <p className="stor-tittel">{filter === 'alle' ? 'Ingen oppgaver' : 'Ingenting her'} 🎉</p>
          <p className="muted">Skriv en oppgave i feltet over, velg hvem og frist. Faste oppgaver (som kommer tilbake av seg selv) lager du med «Flere valg» eller +.</p>
        </div>
      )}

      {grupper.map(([id, tittel, liste]) => (
        <section key={id} className="gruppe">
          <h2 className={`gruppe-tittel ${id === 'over' ? 'fare-tekst' : ''}`}>{tittel} ({liste.length})</h2>
          <ul className="card varer">
            {liste.map((o) => (
              <OppgaveRad key={o.id} o={o} medlemmer={medlemmer} idag={idag} kanKrysse={kanKrysse(o)} onFullfor={() => fullfor(o)} onApne={() => setApen(o)} />
            ))}
          </ul>
        </section>
      ))}

      {pausede.length > 0 && (
        <section className="gruppe">
          <button type="button" className="gruppe-tittel kurv-knapp" onClick={() => setVisPause(!visPause)}>
            ⏸ På pause ({pausede.length})
            <span className={visPause ? 'roter' : ''}><Icon name="chevronD" size={18} /></span>
          </button>
          {visPause && (
            <ul className="card varer pauseliste">
              {pausede.map((o) => (
                <OppgaveRad key={o.id} o={o} medlemmer={medlemmer} idag={idag} kanKrysse={kanKrysse(o)} onFullfor={() => fullfor(o)} onApne={() => setApen(o)} />
              ))}
            </ul>
          )}
        </section>
      )}

      {ferdige.length > 0 && (
        <section className="gruppe">
          <button type="button" className="gruppe-tittel kurv-knapp" onClick={() => setVisFerdige(!visFerdige)}>
            ✔︎ Ferdig siste to uker ({ferdige.length})
            <span className={visFerdige ? 'roter' : ''}><Icon name="chevronD" size={18} /></span>
          </button>
          {visFerdige && (
            <ul className="card varer">
              {ferdige.map((o) => (
                <li key={o.id} className="vare vare-kjopt">
                  <button type="button" className="hake" disabled={!kanKrysse(o)} onClick={() => angre(o)} aria-label={`Angre ${o.tittel}`} aria-pressed="true">
                    <Icon name="check" size={16} strokeWidth={2.6} />
                  </button>
                  <span className="vare-tekst">
                    <span className="vare-navn">{o.tittel}</span>
                    <span className="muted liten">{navnFor(medlemmer, o.ferdig_av)} · {relativDato(o.ferdig_tid)}</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <OppgaveSkjema oppgave={apen} medlemmer={medlemmer} meg={meg} kan={kan} onClose={() => setApen(null)} />
    </main>
  );
}

// ---------- Rask registrering: Oppgave · Tildelt til · Frist, rett i listen ----------
function fristValg() {
  const idag = fraIso(iDag());
  const lordag = leggTilDager(idag, (6 - idag.getDay() + 7) % 7 || 7);
  const sondag = leggTilDager(idag, (7 - idag.getDay()) % 7 || 7);
  return [
    ['', 'Ingen frist'], [isoDato(idag), 'I dag'], [isoDato(leggTilDager(idag, 1)), 'I morgen'],
    [isoDato(lordag), 'Lørdag'], [isoDato(sondag), 'Søndag'], [isoDato(leggTilDager(idag, 7)), 'Om en uke'],
  ].filter(([d], i, l) => l.findIndex(([x]) => x === d) === i); // i morgen kan være lørdag
}
const HUSK = 'braryd-hurtigoppgave';

function HurtigOppgave({ medlemmer, meg, filter, onFlereValg }) {
  const husket = (() => { try { return JSON.parse(localStorage.getItem(HUSK) || '{}'); } catch { return {}; } })();
  const [tittel, setTittel] = useState('');
  const [hvem, setHvem] = useState(husket.hvem ?? '');
  const [frist, setFrist] = useState('');
  const [egenDato, setEgenDato] = useState(false);
  const [jobber, setJobber] = useState(false);
  const felt = useRef(null);
  const datoFelt = useRef(null);
  const valg = fristValg();
  const personer = medlemmer.map((m) => ({ e: m.email.toLowerCase(), navn: m.navn }));

  // Filteret på en person: foreslå den personen
  useEffect(() => {
    if (filter === 'mine') setHvem(meg);
    else if (filter === 'ingen') setHvem('');
    else if (filter !== 'alle' && personer.some((p) => p.e === filter)) setHvem(filter);
  }, [filter]); // eslint-disable-line react-hooks/exhaustive-deps

  const utkast = () => ({ tittel: tittel.trim(), tildelte: hvem ? [hvem] : [], frist });

  async function leggTil(e) {
    e?.preventDefault();
    if (!tittel.trim()) { felt.current?.focus(); return; }
    setJobber(true);
    try {
      const lagret = await lagreOppgave({ ...utkast(), gjentakelse: 'ingen', varsel: true, varsel_tid: '07:00' });
      try { localStorage.setItem(HUSK, JSON.stringify({ hvem })); } catch { /* ok */ }
      setTittel('');
      felt.current?.focus();
      if (hvem && hvem !== meg) {
        const svar = await callFunction('oppgave-tildelt', { id: lagret.id, nye: [hvem] }).catch(() => null);
        toast(svar?.sendt ? `Lagt til – ${navnFor(medlemmer, hvem)} har fått varsel` : svar ? `Lagt til – men ${navnFor(medlemmer, hvem)} har ikke varsler slått på` : 'Lagt til');
      } else toast('Lagt til');
    } catch (err) { toast(err.message); } finally { setJobber(false); }
  }

  function velgFrist(v) {
    if (v === 'velg') {
      setEgenDato(true);
      setTimeout(() => { try { datoFelt.current?.showPicker?.(); } catch { datoFelt.current?.focus(); } }, 0);
      return;
    }
    setFrist(v);
  }
  const fristIListen = valg.some(([d]) => d === frist);

  return (
    <form className="card hurtig-oppgave" onSubmit={leggTil}>
      <div className="hurtig-rad">
        <div className="hurtig-topp">
        <label className="hurtig-tittel">
          <span className="sr-only">Oppgave</span>
          <input ref={felt} value={tittel} onChange={(e) => setTittel(e.target.value)} placeholder="Ny oppgave …"
            enterKeyHint="done" autoComplete="off" />
        </label>
        <button type="submit" className="btn btn-primary hurtig-legg" disabled={jobber} aria-label="Legg til oppgave">
          <Icon name="plus" size={20} />
        </button>
        </div>
        <label className="hurtig-hvem">
          <span className="hurtig-etikett">Tildelt til</span>
          <select value={hvem} onChange={(e) => (e.target.value === 'flere' ? onFlereValg({ ...utkast(), tildelte: hvem ? [hvem] : [] }) : setHvem(e.target.value))}>
            <option value="">Hvem som helst</option>
            {personer.map((p) => <option key={p.e} value={p.e}>{p.e === meg ? `${p.navn} (meg)` : p.navn}</option>)}
            <option value="flere">Flere personer …</option>
          </select>
        </label>
        <label className="hurtig-frist">
          <span className="hurtig-etikett">Frist</span>
          {egenDato ? (
            <span className="hurtig-dato">
              <input ref={datoFelt} type="date" value={frist} min={iDag()} onChange={(e) => setFrist(e.target.value)} />
              <button type="button" className="hurtig-dato-av" aria-label="Velg fra listen" onClick={() => { setEgenDato(false); if (!valg.some(([d]) => d === frist)) setFrist(''); }}>
                <Icon name="close" size={14} />
              </button>
            </span>
          ) : (
            <select value={fristIListen ? frist : 'egen'} onChange={(e) => velgFrist(e.target.value)}>
              {valg.map(([d, navn]) => <option key={navn} value={d}>{navn}</option>)}
              {!fristIListen && <option value="egen">{fristTekst(frist)}</option>}
              <option value="velg">Velg dato …</option>
            </select>
          )}
        </label>
      </div>
      <button type="button" className="lenkeknapp hurtig-flere" onClick={() => onFlereValg(utkast())}>
        Flere valg (gjentakelse, påminnelse, notat)
      </button>
    </form>
  );
}

function OppgaveRad({ o, medlemmer, idag, kanKrysse = true, onFullfor, onApne }) {
  const over = o.frist && o.frist < idag;
  const personer = tildelteFor(o);
  return (
    <li className="vare">
      <button type="button" className="hake" disabled={!kanKrysse} onClick={onFullfor} aria-label={`Ferdig: ${o.tittel}`} />
      <button type="button" className="vare-tekst" onClick={onApne}>
        <span className="vare-navn">{o.tittel}</span>
        <span className="oppgave-info">
          {o.pauset && <span className="frist">⏸ pause{o.pauset_til ? ` til ${kortDato(o.pauset_til)}` : ''}</span>}
          {o.gjentakelse !== 'ingen' && <span className="muted liten"><Icon name="refresh" size={12} /> {gjentakTekst(o)}</span>}
          {o.varsel === false && !o.pauset && <span className="muted liten" title="Ingen push-påminnelse"><Icon name="bellOff" size={12} /></span>}
        </span>
      </button>
      <span className={`oppgave-frist ${over ? 'frist-over' : o.frist === idag ? 'frist-idag' : ''}`}>{o.frist ? fristTekst(o.frist) : ''}</span>
      {personer.length ? (
        <span className="hvem-stabel" title={personer.map((e) => navnFor(medlemmer, e)).join(', ')}>
          {personer.slice(0, 3).map((e) => (
            <span key={e} className="hvem" style={{ background: fargeFor(medlemmer, e), color: '#fff' }}>{initialer(navnFor(medlemmer, e))}</span>
          ))}
          {personer.length > 3 && <span className="hvem hvem-tom">+{personer.length - 3}</span>}
        </span>
      ) : <span className="hvem hvem-tom" title="Hvem som helst">?</span>}
    </li>
  );
}

function OppgaveSkjema({ oppgave, medlemmer, meg, kan, onClose }) {
  const [f, setF] = useState({});
  const [jobber, setJobber] = useState(false);
  const [pauseValg, setPauseValg] = useState(false);
  const [pauseTil, setPauseTil] = useState('');
  useEffect(() => {
    setF(oppgave ? {
      gjentakelse: 'ingen', varsel: true, ...oppgave, tildelte: tildelteFor(oppgave),
      frist: oppgave.frist || '', dager: oppgave.dager || [], varsel_tid: String(oppgave.varsel_tid || '07:00').slice(0, 5),
    } : {});
    setPauseValg(false);
  }, [oppgave]);
  if (!oppgave) return null;
  const ny = !oppgave.id;
  const idag = fraIso(iDag());
  const lordag = leggTilDager(idag, (6 - idag.getDay() + 7) % 7 || 7);
  const hurtig = [['I dag', isoDato(idag)], ['I morgen', isoDato(leggTilDager(idag, 1))], ['Lørdag', isoDato(lordag)], ['Om en uke', isoDato(leggTilDager(idag, 7))]];

  async function lagre() {
    if (!f.tittel?.trim()) { toast('Skriv hva som skal gjøres'); return; }
    if (f.gjentakelse === 'ukedager' && !(f.dager || []).length) { toast('Velg minst én ukedag'); return; }
    setJobber(true);
    try {
      const rad = { ...f };
      // Ukedager uten frist (eller frist på feil dag): første valgte dag fra i dag
      if (rad.gjentakelse === 'ukedager' && (!rad.frist || !rad.dager.includes(((fraIso(rad.frist).getDay() + 6) % 7) + 1))) {
        rad.frist = forsteUkedag(rad.dager, rad.frist && rad.frist > iDag() ? rad.frist : iDag());
      }
      const lagret = await lagreOppgave(rad);
      // Varsle bare dem som er lagt til nå (ikke meg selv)
      const foer = ny ? [] : tildelteFor(oppgave);
      const nye = tildelteFor(lagret).filter((e) => !foer.includes(e) && e !== meg);
      if (nye.length) {
        const svar = await callFunction('oppgave-tildelt', { id: lagret.id, nye }).catch(() => null);
        const navn = nye.map((e) => navnFor(medlemmer, e)).join(' og ');
        toast(svar?.sendt ? `Lagret – ${navn} har fått varsel` : svar ? `Lagret – men ${navn} har ikke varsler slått på` : 'Lagret');
      } else toast('Lagret');
      onClose();
    } catch (e) { toast(e.message); } finally { setJobber(false); }
  }

  async function pause(paa) {
    setJobber(true);
    const { error } = await supabase.rpc('pause_oppgave', { p_id: oppgave.id, p_pause: paa, p_til: paa && pauseTil ? pauseTil : null });
    setJobber(false);
    if (error) { toast(error.message.includes('pause_oppgave') ? 'Kjør familie2.sql i Supabase for å bruke pause' : error.message); return; }
    toast(paa ? 'Satt på pause – ingen påminnelser' : 'Startet igjen');
    onClose();
  }

  async function slett() {
    if (!window.confirm(`Slette «${oppgave.tittel}»?`)) return;
    const { error } = await supabase.from('oppgaver').delete().eq('id', oppgave.id);
    if (error) toast(error.message); else onClose();
  }

  return (
    <Sheet open onClose={onClose} lesemodus={!kan} tittel={ny ? 'Ny oppgave' : 'Oppgave'}
      footer={(
        <div className="knapperad">
          {!ny && <button type="button" className="btn btn-ghost fare" onClick={slett} disabled={jobber}><Icon name="trash" size={18} /></button>}
          <button type="button" className="btn btn-primary vokse" onClick={lagre} disabled={jobber}>{ny ? 'Lag oppgave' : 'Lagre'}</button>
        </div>
      )}>
      <div className="stack">
        <label className="field">Hva skal gjøres?
          <input value={f.tittel || ''} onChange={(e) => setF({ ...f, tittel: e.target.value })} placeholder="F.eks. Støvsuge stua" autoFocus={ny} />
        </label>
        {ny && !f.tittel && (
          <div className="chips">
            {FORSLAG.map((t) => <button key={t} type="button" className="chip" onClick={() => setF({ ...f, tittel: t })}>{t}</button>)}
          </div>
        )}
        <div>
          <p className="feltnavn">Hvem</p>
          <div className="chips">
            <button type="button" className={!(f.tildelte || []).length ? 'chip chip-on' : 'chip'} onClick={() => setF({ ...f, tildelte: [] })}>Hvem som helst</button>
            {medlemmer.map((m) => {
              const e = m.email.toLowerCase();
              const valgt = (f.tildelte || []).includes(e);
              return (
              <button key={m.email} type="button" className={valgt ? 'chip chip-on' : 'chip'} aria-pressed={valgt}
                onClick={() => setF({ ...f, tildelte: valgt ? f.tildelte.filter((x) => x !== e) : [...(f.tildelte || []), e] })}>
                <span className="prikk" style={{ background: fargeFor(medlemmer, m.email) }} /> {e === meg ? `${m.navn} (meg)` : m.navn}
              </button>
              );
            })}
          </div>
          {(f.tildelte || []).length > 1 && <p className="muted liten" style={{ marginTop: 6 }}>Alle {f.tildelte.length} får varsel. Når én krysser av, er oppgaven gjort for alle.</p>}
        </div>
        <div>
          <p className="feltnavn">Frist</p>
          <div className="chips">
            {hurtig.map(([navn, dato]) => (
              <button key={navn} type="button" className={f.frist === dato ? 'chip chip-on' : 'chip'} onClick={() => setF({ ...f, frist: dato })}>{navn}</button>
            ))}
            <button type="button" className={!f.frist ? 'chip chip-on' : 'chip'} onClick={() => setF({ ...f, frist: '' })}>Ingen frist</button>
          </div>
          <div className="inputrad" style={{ marginTop: 8 }}>
            <input type="date" value={f.frist || ''} onChange={(e) => setF({ ...f, frist: e.target.value })} />
          </div>
        </div>
        <label className="field">Gjentakelse
          <select value={f.gjentakelse || 'ingen'} onChange={(e) => setF({ ...f, gjentakelse: e.target.value, frist: f.frist || (e.target.value !== 'ingen' && e.target.value !== 'ukedager' ? iDag() : '') })}>
            {GJENTAKELSE_OPPGAVE.map((g) => <option key={g.id} value={g.id}>{g.navn}</option>)}
          </select>
        </label>
        {f.gjentakelse === 'ukedager' && (
          <div className="stack-liten">
            <div className="ukedager">
              {[1, 2, 3, 4, 5, 6, 7].map((d) => {
                const paa = (f.dager || []).includes(d);
                return (
                  <button key={d} type="button" className={paa ? 'ukedag ukedag-on' : 'ukedag'} aria-pressed={paa}
                    onClick={() => setF({ ...f, dager: paa ? f.dager.filter((x) => x !== d) : [...(f.dager || []), d] })}>
                    {UKEDAG_KORT[d]}
                  </button>
                );
              })}
            </div>
            <div className="chips">
              <button type="button" className="chip" onClick={() => setF({ ...f, dager: [1, 2, 3, 4, 5] })}>Hverdager</button>
              <button type="button" className="chip" onClick={() => setF({ ...f, dager: [6, 7] })}>Helg</button>
            </div>
          </div>
        )}
        {f.gjentakelse !== 'ingen' && <p className="muted liten">Når den krysses av, kommer den tilbake med ny frist ({gjentakTekst(f)}).</p>}
        <div className="card innfelt stack-liten">
          <label className="sjekk">
            <input type="checkbox" checked={f.varsel !== false} onChange={(e) => setF({ ...f, varsel: e.target.checked })} />
            <Icon name="bell" size={18} /> Push-påminnelse
          </label>
          {f.varsel !== false && (
            <>
              <div className="inputrad">
                <span className="muted vokse">Klokkeslett på fristdagen</span>
                <input type="time" className="tidfelt" value={f.varsel_tid || '07:00'} onChange={(e) => setF({ ...f, varsel_tid: e.target.value })} />
              </div>
              <p className="muted liten">
                {(f.tildelte || []).length ? `${f.tildelte.map((e) => (e === meg ? 'du' : navnFor(medlemmer, e))).join(', ').replace(/, ([^,]*)$/, ' og $1').replace(/^./, (c) => c.toUpperCase())} får` : 'Hele familien får'} varsel på fristdagen, og igjen dagen etter hvis den ikke er gjort.
                {!f.frist && f.gjentakelse === 'ingen' ? ' Krever en frist.' : ''}
              </p>
            </>
          )}
        </div>
        <label className="field">Notat
          <textarea rows={2} value={f.notat || ''} onChange={(e) => setF({ ...f, notat: e.target.value })} placeholder="Valgfritt" />
        </label>
        {!ny && (
          <div className="card innfelt stack-liten">
            {oppgave.pauset ? (
              <>
                <p><b>⏸ På pause</b>{oppgave.pauset_til ? ` til ${kortDato(oppgave.pauset_til)}` : ''}. Ingen påminnelser sendes.</p>
                <button type="button" className="btn btn-ghost" disabled={jobber} onClick={() => pause(false)}>Start igjen nå</button>
              </>
            ) : pauseValg ? (
              <>
                <p className="feltnavn">Sett på pause</p>
                <div className="inputrad">
                  <span className="muted vokse">Til og med (valgfritt)</span>
                  <input type="date" className="tidfelt" value={pauseTil} min={iDag()} onChange={(e) => setPauseTil(e.target.value)} />
                </div>
                <p className="muted liten">{pauseTil ? `Starter igjen av seg selv ${kortDato(pauseTil)}.` : 'Står på pause til noen starter den igjen.'} Oppgaven og push-varslene stoppes så lenge.</p>
                <div className="knapperad">
                  <button type="button" className="btn btn-ghost" onClick={() => setPauseValg(false)}>Avbryt</button>
                  <button type="button" className="btn btn-primary vokse" disabled={jobber} onClick={() => pause(true)}>Sett på pause</button>
                </div>
              </>
            ) : (
              <button type="button" className="btn btn-ghost" onClick={() => { setPauseTil(''); setPauseValg(true); }}>⏸ Sett på pause</button>
            )}
          </div>
        )}
        {!ny && oppgave.opprettet_av && <p className="muted liten">Laget av {navnFor(medlemmer, oppgave.opprettet_av)}.</p>}
      </div>
    </Sheet>
  );
}
