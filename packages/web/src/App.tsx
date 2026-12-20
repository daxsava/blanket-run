import { lazy, Suspense, useEffect, useState } from 'react';
import { ClaimFailures } from './components/ClaimFailures';
import { Hero } from './components/Hero';
import { BoxIcon, HomeIcon, Logo, RouteIcon } from './components/Icons';
import { Snow } from './components/Snow';
import { usePoll } from './lib/api';
import { setLang, t, useLang } from './lib/i18n';
import { setFlaky, useFlaky, useOutbox } from './lib/outbox';
import { AUTH_MODE, getSession, signOut, type Session } from './lib/session';
import type { Claim, Overview } from './lib/types';
import { MyRunsView } from './views/MyRunsView';
import { PickupView } from './views/PickupView';
import { SheltersView } from './views/SheltersView';
import { SignIn } from './views/SignIn';

type Tab = 'pickup' | 'shelters' | 'runs';

const CognitoGate = lazy(() => import('./components/CognitoGate'));

export function App() {
  if (AUTH_MODE === 'cognito') {
    return (
      <Suspense fallback={null}>
        <CognitoGate>{(session, signOut) => <Home session={session} onSignOut={signOut} />}</CognitoGate>
      </Suspense>
    );
  }
  return <LocalApp />;
}

function LocalApp() {
  const [session, setSession] = useState<Session | null>(getSession);
  if (!session) return <SignIn onSignedIn={setSession} />;
  return (
    <Home
      session={session}
      onSignOut={() => {
        signOut();
        setSession(null);
      }}
    />
  );
}

function useOnline() {
  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return online;
}

function Home({ session, onSignOut }: { session: Session; onSignOut: () => void }) {
  useLang(); // re-render on language change
  const [tab, setTab] = useState<Tab>('pickup');
  const overview = usePoll<Overview>('/api/overview', 8000);
  // Poll faster while something is on the road, so a reroute suggestion shows up within seconds.
  const [onRoad, setOnRoad] = useState(false);
  const mine = usePoll<{ claims: Claim[] }>('/api/me/claims', onRoad ? 3000 : 8000);
  const outbox = useOutbox();
  const flaky = useFlaky();
  const online = useOnline();
  const lang = useLang();

  const claims = mine.data?.claims ?? [];
  useEffect(() => setOnRoad(claims.some((c) => c.status === 'PICKED_UP')), [claims]);

  // A new reroute suggestion pulls the volunteer to "My runs".
  const latestReroute = claims.map((c) => c.reroute?.createdAt ?? '').sort().pop() ?? '';
  const [seenReroute, setSeenReroute] = useState(latestReroute);
  useEffect(() => {
    if (latestReroute && latestReroute !== seenReroute) {
      setTab('runs');
      setSeenReroute(latestReroute);
    }
  }, [latestReroute, seenReroute]);
  const activeCount = claims.filter((c) => c.status === 'CLAIMED' || c.status === 'PICKED_UP').length;
  const pendingCount = outbox.filter((e) => e.status === 'pending' || e.status === 'sending').length;

  // Jump to "My runs" when a claim is confirmed so the volunteer sees the countdown.
  const [lastSeen, setLastSeen] = useState(() => outbox.filter((e) => e.kind === 'claim' && e.status === 'confirmed').length);
  useEffect(() => {
    const confirmed = outbox.filter((e) => e.kind === 'claim' && e.status === 'confirmed').length;
    if (confirmed > lastSeen) setTab('runs');
    setLastSeen(confirmed);
  }, [outbox, lastSeen]);

  return (
    <div className="app">
      <Snow />
      <header className="topbar">
        <div className="brand">
          <span className="logo">
            <Logo size={34} />
          </span>
          <span>
            Blanket Run
            <small>{t('Lucknow volunteers')}</small>
          </span>
        </div>
        <div className="topbar-actions">
          <span className={`net ${online ? (flaky ? 'net-flaky' : 'net-ok') : 'net-off'}`} title={t('Connection')}>
            {online ? (flaky ? t('Flaky') : t('Online')) : t('Offline')}
            {pendingCount > 0 && ` · ${pendingCount}`}
          </span>
          <button className="btn btn-small btn-ghost" onClick={() => setLang(lang === 'en' ? 'hi' : 'en')} aria-label="Language">
            {lang === 'en' ? 'हिं' : 'EN'}
          </button>
        </div>
      </header>

      <main className="content">
        <ClaimFailures />
        {overview.error && !overview.data && <p className="banner banner-warn">{t('Cannot reach the server. Retrying…')}</p>}
        {!overview.data ? (
          <div className="loading">{t('Loading…')}</div>
        ) : tab === 'pickup' ? (
          <div className="stack">
            <Hero data={overview.data} activeRuns={activeCount} />
            <PickupView data={overview.data} />
          </div>
        ) : tab === 'shelters' ? (
          <SheltersView data={overview.data} />
        ) : (
          <MyRunsView data={overview.data} claims={claims} />
        )}

        <footer className="footer small muted">
          <span>
            {t('Signed in as {name}', { name: session.name })} ·{' '}
            <button className="link" onClick={onSignOut}>
              {t('Sign out')}
            </button>
          </span>
          <label className="toggle">
            <input type="checkbox" checked={flaky} onChange={(e) => setFlaky(e.target.checked)} />
            {t('Simulate bad network')}
          </label>
        </footer>
      </main>

      <nav className="tabbar">
        {(
          [
            ['pickup', BoxIcon, t('Pick up')],
            ['shelters', HomeIcon, t('Shelters')],
            ['runs', RouteIcon, t('My runs')],
          ] as const
        ).map(([id, Icon, label]) => (
          <button key={id} className={`tab ${tab === id ? 'tab-active' : ''}`} onClick={() => setTab(id)} aria-current={tab === id ? 'page' : undefined}>
            <Icon size={22} />
            <span>{label}</span>
            {id === 'runs' && activeCount > 0 && <span className="badge">{activeCount}</span>}
          </button>
        ))}
      </nav>
    </div>
  );
}
