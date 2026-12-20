import { ClockIcon, ItemTile, PeopleIcon, PinIcon, ThermoIcon } from '../components/Icons';
import { Ring } from '../components/Ring';
import { t } from '../lib/i18n';
import { itemLabel, timeAgo, topDriver } from '../lib/labels';
import type { Overview, Priority } from '../lib/types';

/** Why this shelter ranks where it does, as three chips: cold, people, waiting. */
function ReasonChips({ p }: { p: Priority }) {
  const guess = p.forecast === 'estimate' || p.forecast === 'stale' ? '*' : '';
  const wait = p.waitingMinutes < 60 ? t('{m}m', { m: p.waitingMinutes }) : t('{h}h', { h: Math.floor(p.waitingMinutes / 60) });
  return (
    <div className="why">
      <span className="pill pill-frost">
        <ThermoIcon size={14} />
        {t('{c}°C tonight', { c: Math.round(p.minC) })}
        {guess}
      </span>
      <span className="pill">
        <PeopleIcon size={14} />
        {t('{n} people', { n: p.people })}
      </span>
      {p.outstanding > 0 && (
        <span className="pill pill-ember">
          <ClockIcon size={14} />
          {t('waiting {t}', { t: wait })}
        </span>
      )}
    </div>
  );
}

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
        <section className="hero">
          <div className="hero-top">
            <div>
              <p className="eyebrow">{t('Who needs it most')}</p>
              <p className="hero-title">{t('Ranked by tonight’s cold, people and waiting time')}</p>
              {guessed && <p className="hero-sub">* {t('estimate, forecast unavailable')}</p>}
            </div>
            <div className="hero-temp">
              {coldest}
              <sup>°C</sup>
            </div>
          </div>
        </section>
      )}
      {shelters.map((s) => (
        <section key={s.shelterId} className={`card ${s.priority.score >= 60 ? 'card-urgent' : ''}`}>
          <header className="card-head">
            <div>
              <h2 className="shelter-title">
                <span className={`rank rank-${s.rank}`}>{s.rank}</span>
                {s.name}
              </h2>
              <p className="addr">
                <PinIcon size={14} />
                {s.address}
              </p>
            </div>
            {s.priority.score > 0 && (
              <div className="urgency" title={t('Urgency score')}>
                <Ring value={s.priority.score / 100} size={64} stroke={6} tone={s.priority.score >= 60 ? 'danger' : 'ember'}>
                  <b className="num">{s.priority.score}</b>
                </Ring>
                <span className="small">{topDriver(s.priority, shelters.map((x) => x.priority)) ?? t('Urgency score')}</span>
              </div>
            )}
          </header>
          <ReasonChips p={s.priority} />
          {s.open.length === 0 ? (
            <p className="muted">✓ {t('All needs met for tonight.')}</p>
          ) : (
            <ul className="rows">
              {s.open.map((n) => (
                <li key={`${n.itemType}-${n.size}`} className="row">
                  <ItemTile type={n.itemType} size={20} />
                  <span className="row-main">
                    <span className="qty">{n.outstanding}</span>
                    {itemLabel(n.itemType, n.size)}
                    {n.delivered > 0 && <span className="sub">{t('{n} delivered', { n: n.delivered })}</span>}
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
