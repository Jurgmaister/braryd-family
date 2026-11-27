import { useEffect, useState } from 'react';
import { isConfigured } from './config.js';
import { supabase } from './supabase.js';
import { useSession, useHandleliste, useOppgaver, settMinEpost, tildelteFor } from './data.js';
import { fornyAbonnement } from './push.js';
import { iDag } from './util.js';
import Login from './pages/Login.jsx';
import Uke from './pages/Uke.jsx';
import Handleliste from './pages/Handleliste.jsx';
import Priser from './pages/Priser.jsx';
import Middager from './pages/Middager.jsx';
import Innstillinger from './pages/Innstillinger.jsx';
import Oppgaver from './pages/Oppgaver.jsx';
import Kalender from './pages/Kalender.jsx';
import Admin from './pages/Admin.jsx';
import Skjerm from './pages/Skjerm.jsx';
import SkjermOppsett from './pages/SkjermOppsett.jsx';
import TabBar from './components/TabBar.jsx';
import Toast from './components/Toast.jsx';

function parseRoute() {
  return window.location.hash.replace(/^#\/?/, '').split('?')[0].split('/').filter(Boolean);
}

export default function App() {
  const [route, setRoute] = useState(parseRoute);
  useEffect(() => {
    const onHash = () => { setRoute(parseRoute()); window.scrollTo(0, 0); };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  if (!isConfigured) {
    return (
      <main className="page">
        <h1 className="h1">BraRyd</h1>
        <p className="muted">Appen er ikke koblet til databasen ennå. Fyll inn .env.production (se OPPSETT.md) og bygg på nytt.</p>
      </main>
    );
  }
  return <Innlogget route={route} />;
}

function Innlogget({ route }) {
  const session = useSession();
  const [medlem, setMedlem] = useState(undefined);

  useEffect(() => {
    if (!session) { setMedlem(undefined); return; }
    supabase.rpc('er_medlem').then(({ data }) => setMedlem(data === true));
  }, [session]);

  if (session === undefined || (session && medlem === undefined)) {
    return <main className="page laster"><div className="spinner" aria-label="Laster" /></main>;
  }
  if (!session) return <Login />;
  if (!medlem) {
    return (
      <main className="page narrow">
        <h1 className="h1">Nesten inne</h1>
        <p className="muted">{session.user.email} er ikke lagt til som familiemedlem ennå. Be Jørgen legge deg til i Supabase (se OPPSETT.md, steg 1).</p>
        <button className="btn btn-ghost" type="button" onClick={() => supabase.auth.signOut()}>Logg ut</button>
      </main>
    );
  }
  return <Skall route={route} email={session.user.email} />;
}

function Skall({ route, email }) {
  settMinEpost(email);
  const liste = useHandleliste();
  const { rader: oppgaver } = useOppgaver();
  const [seksjon] = route;
  const antall = (liste.varer || []).filter((v) => !v.kjopt).length;
  const idag = iDag();
  const meg = email.toLowerCase();
  const antallOppgaver = (oppgaver || []).filter((o) => !o.ferdig && !o.pauset && o.frist && o.frist <= idag
    && (!tildelteFor(o).length || tildelteFor(o).includes(meg))).length;

  useEffect(() => { fornyAbonnement(); }, []);

  // Skjermvisning for TV/nettbrett: hele skjermen, uten fanemeny
  if (seksjon === 'skjerm') return <Skjerm />;

  let side;
  let aktiv = seksjon || 'kalender';
  if (seksjon === 'handle') side = <Handleliste liste={liste} />;
  else if (seksjon === 'tilbud') side = <Priser liste={liste} />;
  else if (seksjon === 'middag' || seksjon === 'uke') { side = <Uke />; aktiv = 'uke'; }
  else if (seksjon === 'middager') { side = <Middager />; aktiv = 'uke'; }
  else if (seksjon === 'oppgaver') side = <Oppgaver email={email} />;
  else if (seksjon === 'innstillinger') side = <Innstillinger email={email} />;
  else if (seksjon === 'admin') { side = <Admin />; aktiv = 'innstillinger'; }
  else if (seksjon === 'infoskjerm') { side = <SkjermOppsett />; aktiv = 'innstillinger'; }
  else { side = <Kalender email={email} />; aktiv = 'kalender'; }

  return (
    <div className="app">
      <div className="app-content">{side}</div>
      <TabBar active={aktiv} antallHandle={antall} antallOppgaver={antallOppgaver} />
      <Toast />
    </div>
  );
}
