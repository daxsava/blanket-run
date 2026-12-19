import { lazy, StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { setLang } from './lib/i18n';
import { AUTH_MODE } from './lib/session';
import './lib/translations';
import { AdminView } from './views/AdminView';
import { ShelterPortal } from './views/ShelterPortal';
import './styles.css';

const path = window.location.pathname.replace(/\/$/, '');
const isPortal = path === '/shelter';
const isAdmin = path === '/admin';

// Opening a different magic link in the same tab only changes the #fragment, which does not reload
// the page. Reload so the page can never keep showing (and saving to) the previous shelter.
if (isPortal) window.addEventListener('hashchange', () => window.location.reload());

// Shelter staff in Lucknow see Hindi first; volunteers follow their phone's language. Either can switch.
if (!localStorage.getItem('br.lang')) setLang(isPortal || navigator.language.startsWith('hi') ? 'hi' : 'en');
else document.documentElement.lang = localStorage.getItem('br.lang')!;

// Coordinators sign in like volunteers when deployed; the API then checks the `coordinators` group.
const CognitoGate = lazy(() => import('./components/CognitoGate'));
const admin =
  AUTH_MODE === 'cognito' ? (
    <Suspense fallback={null}>
      <CognitoGate>{() => <AdminView />}</CognitoGate>
    </Suspense>
  ) : (
    <AdminView />
  );

createRoot(document.getElementById('root')!).render(<StrictMode>{isPortal ? <ShelterPortal /> : isAdmin ? admin : <App />}</StrictMode>);
