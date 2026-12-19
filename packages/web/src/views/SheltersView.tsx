import { t } from '../lib/i18n';
import { itemIcon, itemLabel, timeAgo } from '../lib/labels';
import type { Overview } from '../lib/types';

export function SheltersView({ data }: { data: Overview }) {
  const now = Date.parse(data.serverTime);
  const shelters = data.shelters
    .map((s) => ({ ...s, open: s.needs.filter((n) => n.outstanding > 0) }))
    .sort((a, b) => b.open.reduce((n, x) => n + x.outstanding, 0) - a.open.reduce((n, x) => n + x.outstanding, 0));

  return (
    <div className="stack">
      {shelters.map((s) => (
        <section key={s.shelterId} className="card">
          <header className="card-head">
            <div>
              <h2>{s.name}</h2>
              <p className="muted small">{s.address}</p>
            </div>
            <span className="pill">{t('{n} people', { n: s.people })}</span>
          </header>
          {s.open.length === 0 ? (
            <p className="muted">{t('All needs met for tonight.')} ✓</p>
          ) : (
            <ul className="rows">
              {s.open.map((n) => (
                <li key={`${n.itemType}-${n.size}`} className="row">
                  <span className="row-icon" aria-hidden>
                    {itemIcon(n.itemType)}
                  </span>
                  <span className="row-main">
                    <strong>{n.outstanding}</strong> {itemLabel(n.itemType, n.size)}
                    {n.delivered > 0 && <span className="muted small"> · {t('{n} delivered', { n: n.delivered })}</span>}
                  </span>
                  <span className="muted small">{t('waiting {t}', { t: timeAgo(n.openedAt, now) })}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      ))}
    </div>
  );
}
