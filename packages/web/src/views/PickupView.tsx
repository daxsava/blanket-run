import { StatusChip } from '../components/StatusChip';
import { t } from '../lib/i18n';
import { itemIcon, itemLabel } from '../lib/labels';
import { enqueue, useOutbox } from '../lib/outbox';
import type { Bundle, Overview } from '../lib/types';

export function claimBundle(b: Pick<Bundle, 'bundleId' | 'pointId' | 'itemType' | 'size' | 'qty' | 'version'>, pointName: string) {
  enqueue(
    'claim',
    `${b.qty} × ${itemLabel(b.itemType, b.size)} @ ${pointName}`,
    '/api/claims',
    { pointId: b.pointId, bundleId: b.bundleId, expectedVersion: b.version },
    { bundleId: b.bundleId },
  );
}

export function PickupView({ data }: { data: Overview }) {
  const outbox = useOutbox();
  const pendingFor = (bundleId: string) =>
    outbox.find((e) => e.kind === 'claim' && e.meta?.bundleId === bundleId && (e.status === 'pending' || e.status === 'sending'));

  return (
    <div className="stack">
      {data.points.map((p) => {
        const total = p.bundles.reduce((n, b) => n + b.qty, 0);
        return (
          <section key={p.pointId} className="card">
            <header className="card-head">
              <div>
                <h2>{p.name}</h2>
                <p className="muted small">{p.address}</p>
              </div>
              <span className="pill">{t('{n} items ready', { n: total })}</span>
            </header>
            {p.bundles.length === 0 ? (
              <p className="muted">{t('Nothing left to claim here right now.')}</p>
            ) : (
              <ul className="rows">
                {p.bundles
                  .slice()
                  .sort((a, b) => a.itemType.localeCompare(b.itemType) || a.size.localeCompare(b.size))
                  .map((b) => {
                    const pending = pendingFor(b.bundleId);
                    return (
                      <li key={b.bundleId} className="row">
                        <span className="row-icon" aria-hidden>
                          {itemIcon(b.itemType)}
                        </span>
                        <span className="row-main">
                          <strong>{b.qty} ×</strong> {itemLabel(b.itemType, b.size)}
                        </span>
                        {pending ? (
                          <StatusChip entry={pending} />
                        ) : (
                          <button className="btn btn-primary" onClick={() => claimBundle(b, p.name)}>
                            {t('Claim')}
                          </button>
                        )}
                      </li>
                    );
                  })}
              </ul>
            )}
          </section>
        );
      })}
    </div>
  );
}
