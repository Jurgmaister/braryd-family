import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useBildeUrler } from '../data.js';
import Icon from './Icon.jsx';

// Bilder av oppskriften: små bilder i rad, trykk for å se dem store.
// Med onLeggTil/onFjern kan bilder legges til (kamera eller bildebibliotek) og fjernes.
export default function Oppskriftsbilder({ stier = [], onLeggTil, onFjern, laster = false }) {
  const urler = useBildeUrler(stier);
  const [vis, setVis] = useState(null); // indeks som vises stort
  const filvelger = useRef(null);
  if (!stier.length && !onLeggTil) return null;
  return (
    <>
      <div className="bilderad">
        {stier.map((sti, i) => (
          <div key={sti} className="bildeminiatyr" role="button" tabIndex={0} aria-label={`Vis bilde ${i + 1}`}
            onClick={() => setVis(i)} onKeyDown={(e) => { if (e.key === 'Enter') setVis(i); }}>
            {urler[sti] ? <img src={urler[sti]} alt="" loading="lazy" /> : <span className="bilde-laster" />}
            {onFjern && (
              <span className="bilde-fjern" role="button" aria-label="Fjern bildet"
                onClick={(e) => { e.stopPropagation(); if (window.confirm('Fjerne bildet?')) onFjern(sti); }}>
                <Icon name="close" size={14} />
              </span>
            )}
          </div>
        ))}
        {onLeggTil && (
          <button type="button" className="bildeminiatyr bilde-ny" disabled={laster} onClick={() => filvelger.current?.click()}>
            {laster ? <span className="bilde-laster" /> : <><Icon name="camera" size={22} /><span>Legg til bilde</span></>}
          </button>
        )}
        {onLeggTil && (
          <input ref={filvelger} type="file" accept="image/*" multiple hidden
            onChange={(e) => { const filer = [...e.target.files]; e.target.value = ''; if (filer.length) onLeggTil(filer); }} />
        )}
      </div>
      {/* Utenfor panelet, så knappene virker også i «kun innsyn» */}
      {vis != null && createPortal(<Bildevisning stier={stier} urler={urler} start={vis} onClose={() => setVis(null)} />, document.body)}
    </>
  );
}

function Bildevisning({ stier, urler, start, onClose }) {
  const [i, setI] = useState(start);
  const antall = stier.length;
  const gaa = (d) => setI((x) => (x + d + antall) % antall);
  useEffect(() => {
    const tast = (e) => {
      if (e.key === 'Escape') { e.stopPropagation(); onClose(); }
      if (e.key === 'ArrowRight') gaa(1);
      if (e.key === 'ArrowLeft') gaa(-1);
    };
    window.addEventListener('keydown', tast, true);
    return () => window.removeEventListener('keydown', tast, true);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Sveip til siden for neste/forrige bilde
  const sveip = useRef(null);
  const url = urler[stier[i]];
  return (
    <div className="bildevisning" onClick={onClose}
      onTouchStart={(e) => { sveip.current = e.touches.length === 1 ? e.touches[0].clientX : null; }}
      onTouchEnd={(e) => {
        if (sveip.current == null || antall < 2) return;
        const dx = e.changedTouches[0].clientX - sveip.current;
        if (Math.abs(dx) > 60) gaa(dx < 0 ? 1 : -1);
      }}>
      <div className="bildevisning-topp" onClick={(e) => e.stopPropagation()}>
        <span>{antall > 1 ? `${i + 1} av ${antall}` : ''}</span>
        <span className="vokse" />
        {url && <a className="bildevisning-knapp" href={url} target="_blank" rel="noopener" aria-label="Åpne i full størrelse"><Icon name="external" size={20} /></a>}
        <button type="button" className="bildevisning-knapp" onClick={onClose} aria-label="Lukk"><Icon name="close" size={22} /></button>
      </div>
      {url ? <img src={url} alt="Oppskrift" onClick={(e) => e.stopPropagation()} /> : <span className="bilde-laster" />}
      {antall > 1 && (
        <>
          <button type="button" className="bildevisning-pil venstre" aria-label="Forrige" onClick={(e) => { e.stopPropagation(); gaa(-1); }}><Icon name="chevronL" size={26} /></button>
          <button type="button" className="bildevisning-pil hoyre" aria-label="Neste" onClick={(e) => { e.stopPropagation(); gaa(1); }}><Icon name="chevronR" size={26} /></button>
        </>
      )}
    </div>
  );
}
