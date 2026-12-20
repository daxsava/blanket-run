import { ItemTile } from './Icons';
import { t } from '../lib/i18n';
import { itemLabel } from '../lib/labels';
import { dismiss, useOutbox } from '../lib/outbox';
import type { Alternative } from '../lib/types';
import { claimBundle } from '../views/PickupView';

const REASONS: Record<string, string> = {
  ALREADY_CLAIMED: 'Another volunteer claimed this bundle a moment before you.',
  STALE_VERSION: 'This bundle changed since you loaded the page.',
  NOT_FOUND: 'This bundle no longer exists.',
};

/** A rejected claim is not a dead end: show the nearest alternatives the server sent back. */
export function ClaimFailures() {
  const failures = useOutbox().filter((e) => e.status === 'failed' && !e.dismissed);
  if (failures.length === 0) return null;
  const latest = failures[failures.length - 1]!;
  const alternatives: Alternative[] = latest.response?.alternatives ?? [];

  return (
    <section className="banner banner-fail" role="alert">
      <div className="banner-head">
        <strong>{latest.kind === 'claim' ? t('Someone got there first') : t('That did not go through')}</strong>
        <button className="btn btn-small btn-ghost" onClick={() => failures.forEach((f) => dismiss(f.id))} aria-label={t('Dismiss')}>
          ✕
        </button>
      </div>
      <p className="small">{t(REASONS[latest.lastError ?? ''] ?? latest.lastError ?? 'Request failed')}</p>
      {alternatives.length > 0 && (
        <>
          <p className="small muted">{t('Nearest bundles still available:')}</p>
          <ul className="rows">
            {alternatives.map((a) => (
              <li key={a.bundleId} className="row">
                <ItemTile type={a.itemType} size={18} />
                <span className="row-main small">
                  <span className="qty">{a.qty}</span>
                  {itemLabel(a.itemType, a.size)}
                  <span className="sub">
                    {a.pointName.replace(/ Collection Point$/, '')} · {a.distanceKm} km
                  </span>
                </span>
                <button
                  className="btn btn-primary btn-small"
                  onClick={() => {
                    dismiss(latest.id);
                    claimBundle(a, a.pointName);
                  }}
                >
                  {t('Claim this')}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
