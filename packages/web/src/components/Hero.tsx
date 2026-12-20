import { t } from '../lib/i18n';
import type { Overview } from '../lib/types';
import { ThermoIcon } from './Icons';

/** "Tonight in Lucknow" — the live numbers that set the stakes, at the top of the volunteer app. */
export function Hero({ data, activeRuns }: { data: Overview; activeRuns: number }) {
  const temps = data.shelters.map((s) => s.priority.minC);
  const coldest = temps.length ? Math.round(Math.min(...temps)) : undefined;
  const guessed = data.shelters.some((s) => s.priority.forecast === 'estimate' || s.priority.forecast === 'stale');
  const ready = data.points.reduce((n, p) => n + p.bundles.reduce((m, b) => m + b.qty, 0), 0);
  const waiting = data.shelters.filter((s) => s.needs.some((n) => n.outstanding > 0)).length;
  const stillNeeded = data.shelters.reduce((n, s) => n + s.needs.reduce((m, x) => m + x.outstanding, 0), 0);
  const delivered = data.shelters.reduce((n, s) => n + s.needs.reduce((m, x) => m + x.delivered, 0), 0);

  return (
    <section className="hero" aria-label={t('Tonight in Lucknow')}>
      <div className="hero-top">
        <div>
          <p className="eyebrow">
            {t('Tonight in Lucknow')}
          </p>
          <p className="hero-title">
            {t('{n} shelters waiting', { n: waiting })} · <span className="grad-text">{t('{n} items still needed', { n: stillNeeded })}</span>
          </p>
          <p className="hero-sub">{t('Claim a bundle, carry it over, warm someone up.')}</p>
        </div>
        {coldest !== undefined && (
          <div className="hero-temp" title={t('Coldest forecast tonight')}>
            <ThermoIcon size={22} />
            {coldest}
            <sup>°C{guessed ? '*' : ''}</sup>
          </div>
        )}
      </div>
      <div className="stats">
        <div className="stat stat-ember">
          <b className="num">{ready}</b>
          <span>{t('items ready')}</span>
        </div>
        <div className="stat stat-frost">
          <b className="num">{activeRuns}</b>
          <span>{t('active runs')}</span>
        </div>
        <div className="stat stat-ok">
          <b className="num">{delivered}</b>
          <span>{t('delivered tonight')}</span>
        </div>
      </div>
    </section>
  );
}
