import { t } from '../lib/i18n';
import { itemIcon, itemLabel, priorityReason, timeAgo, topDriver } from '../lib/labels';
import type { Overview } from '../lib/types';

export function SheltersView({ data }: { data: Overview }) {
  const now = Date.parse(data.serverTime);
  // Already ranked by the server: tonight's cold, people, waiting time.
  const shelters = [...data.shelters]
    .sort((a, b) => a.rank - b.rank)
    .map((s) => ({ ...s, open: s.needs.filter((n) => n.outstanding > 0) }));
  const temps = shelters.map((s) => s.priority.minC);
  const coldest = temps.length ? Math.round(Math.min(...temps)) : undefined;
  const guessed = shelters.some((s) => s.priority.forecast === 'estimate' || s.priority.forecast === 'stale');

  return (
    <div className="stack">
      {coldest !== undefined && (
        <p className="forecast">
          🌡️ {t('Lucknow tonight: down to {c}°C', { c: coldest })}
          <span className="muted small"> · {t('most urgent first')}</span>
          {guessed && <span className="muted small"> · * {t('estimate, forecast unavailable')}</span>}
        </p>
      )}
      {shelters.map((s) => (
        <section key={s.shelterId} className={`card ${s.priority.score >= 60 ? 'card-urgent' : ''}`}>
          <header className="card-head">
            <div>
              <h2>
                <span className="rank">#{s.rank}</span> {s.name}
              </h2>
              <p className="muted small">{s.address}</p>
            </div>
            {s.priority.score > 0 && (
              <div className="urgency" title={t('Urgency score')}>
                <strong>{s.priority.score}</strong>
                <span className="small">{topDriver(s.priority, shelters.map((x) => x.priority))}</span>
              </div>
            )}
          </header>
          <p className="why small">{priorityReason(s.priority)}</p>
          <div className="meter" aria-hidden>
            <span style={{ width: `${s.priority.score}%` }} />
          </div>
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
