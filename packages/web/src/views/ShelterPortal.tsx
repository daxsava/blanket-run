/**
 * Shelter magic-link page: /shelter#t=<token>
 * The token lives in the URL fragment, which browsers never send to any server or write to access logs.
 * It is sent to our API in a header only.
 */
import { useCallback, useEffect, useState } from 'react';
import { API_BASE } from '../lib/api';
import { setLang, t, useLang } from '../lib/i18n';
import { itemLabel } from '../lib/labels';
import { HomeIcon, ItemTile, Logo, PeopleIcon, PinIcon } from '../components/Icons';
import { Snow } from '../components/Snow';
import type { ItemType } from '../lib/types';

interface PortalNeed {
  itemType: ItemType;
  size: string;
  requested: number;
  delivered: number;
  outstanding: number;
  version: number;
}
interface PortalView {
  shelter: { shelterId: string; name: string; address: string; people: number };
  needs: PortalNeed[];
}

type SaveState = 'idle' | 'saving' | 'saved' | 'conflict' | 'error';

function tokenFromHash(): string {
  return new URLSearchParams(window.location.hash.slice(1)).get('t') ?? '';
}

export function ShelterPortal() {
  const lang = useLang();
  const [token] = useState(tokenFromHash);
  const [view, setView] = useState<PortalView>();
  const [invalid, setInvalid] = useState(false);
  const [draft, setDraft] = useState<Record<string, number>>({});
  const [people, setPeople] = useState<number>();
  const [save, setSave] = useState<SaveState>('idle');

  const load = useCallback(async () => {
    const res = await fetch(`${API_BASE}/api/portal`, { headers: { 'x-shelter-token': token } });
    if (res.status === 401 || res.status === 404) return setInvalid(true);
    if (res.ok) setView(await res.json());
  }, [token]);

  useEffect(() => {
    if (!token) setInvalid(true);
    else void load();
  }, [token, load]);

  if (invalid) {
    return (
      <main className="portal">
        <section className="card">
          <p>{t('This link is not valid. Please ask the volunteer coordinator for a new link.')}</p>
        </section>
      </main>
    );
  }
  if (!view) return <main className="portal loading">{t('Loading…')}</main>;

  const key = (n: PortalNeed) => `${n.itemType}#${n.size}`;
  const value = (n: PortalNeed) => draft[key(n)] ?? n.outstanding;
  const changed = view.needs.filter((n) => draft[key(n)] !== undefined && draft[key(n)] !== n.outstanding);
  const peopleChanged = people !== undefined && people !== view.shelter.people;
  const dirty = changed.length > 0 || peopleChanged;

  const setValue = (n: PortalNeed, v: number) => {
    setDraft((d) => ({ ...d, [key(n)]: Math.max(0, Math.min(10_000, Math.round(v) || 0)) }));
    setSave('idle');
  };

  async function onSave() {
    if (!view) return;
    setSave('saving');
    try {
      const res = await fetch(`${API_BASE}/api/portal/needs`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-shelter-token': token },
        body: JSON.stringify({
          people: peopleChanged ? people : undefined,
          needs: changed.map((n) => ({ itemType: n.itemType, size: n.size, outstanding: value(n), expectedVersion: n.version })),
        }),
        signal: AbortSignal.timeout(10_000),
      });
      const body = await res.json();
      if (res.ok) {
        setView(body);
        setDraft({});
        setPeople(undefined);
        setSave('saved');
      } else if (res.status === 409) {
        // Show the latest numbers; keep nothing from the stale draft so staff re-check before saving.
        setView(body);
        setDraft({});
        setPeople(undefined);
        setSave('conflict');
      } else {
        setSave('error');
      }
    } catch {
      setSave('error');
    }
  }

  return (
    <div className="app">
      <Snow />
      <header className="topbar">
        <div className="brand">
          <span className="logo">
            <Logo size={34} />
          </span>
          <span>
            {t('Shelter needs')}
            <small>Blanket Run</small>
          </span>
        </div>
        <button className="btn btn-small btn-ghost" onClick={() => setLang(lang === 'en' ? 'hi' : 'en')} aria-label="Language">
          {lang === 'en' ? 'हिंदी' : 'English'}
        </button>
      </header>

      <main className="content portal">
        <section className="hero">
          <div className="portal-hero">
            <span className="empty-icon" style={{ marginBottom: 0 }}>
              <HomeIcon size={28} />
            </span>
            <div>
              <p className="eyebrow">{t('Your shelter')}</p>
              <h2>{view.shelter.name}</h2>
              <p className="addr muted small">
                <PinIcon size={14} /> {view.shelter.address}
              </p>
            </div>
          </div>
          <label htmlFor="people" className="portal-label">
            <PeopleIcon size={16} /> {t('People staying tonight')}
          </label>
          <Stepper id="people" value={people ?? view.shelter.people} onChange={(v) => { setPeople(Math.max(0, v)); setSave('idle'); }} />
        </section>

        <section className="card">
          <h3>{t('How many more do you need tonight?')}</h3>
          <ul className="rows">
            {view.needs.map((n) => (
              <li key={key(n)} className={`row row-need ${draft[key(n)] !== undefined && draft[key(n)] !== n.outstanding ? 'row-dirty' : ''}`}>
                <ItemTile type={n.itemType} />
                <span className="row-main">
                  {itemLabel(n.itemType, n.size)}
                  {n.delivered > 0 && <span className="sub">{t('{n} delivered tonight', { n: n.delivered })}</span>}
                </span>
                <Stepper value={value(n)} onChange={(v) => setValue(n, v)} label={itemLabel(n.itemType, n.size)} />
              </li>
            ))}
          </ul>
        </section>

        {save === 'conflict' && (
          <p className="banner banner-warn" role="alert">
            {t('Someone else updated these needs just now. We loaded the latest numbers — please check and save again.')}
          </p>
        )}
        {save === 'error' && (
          <p className="banner banner-fail" role="alert">
            {t('Could not save. Check your connection and try again.')}
          </p>
        )}

        <div className="portal-save">
          <button className="btn btn-primary btn-block btn-xl" disabled={!dirty || save === 'saving'} onClick={onSave}>
            {save === 'saving' ? t('Saving…') : save === 'saved' && !dirty ? t('Saved ✓') : t('Save changes')}
          </button>
          {dirty && <p className="small muted center">{t('Unsaved changes')}</p>}
        </div>

        <p className="fineprint center">{t('No account needed. Keep this link private — anyone with it can update your needs.')}</p>
      </main>
    </div>
  );
}

function Stepper({ value, onChange, id, label }: { value: number; onChange: (v: number) => void; id?: string; label?: string }) {
  return (
    <span className="stepper">
      <button type="button" className="btn btn-small" onClick={() => onChange(value - 1)} aria-label={`− ${label ?? ''}`} disabled={value <= 0}>
        −
      </button>
      <input
        id={id}
        type="number"
        inputMode="numeric"
        min={0}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        aria-label={label}
      />
      <button type="button" className="btn btn-small" onClick={() => onChange(value + 1)} aria-label={`+ ${label ?? ''}`}>
        +
      </button>
    </span>
  );
}
