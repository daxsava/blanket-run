import { useEffect, useState } from 'react';
import { ArrowIcon, ItemTile, RouteIcon } from '../components/Icons';
import { Ring } from '../components/Ring';
import { StatusChip } from '../components/StatusChip';
import { useNow } from '../lib/api';
import { t } from '../lib/i18n';
import { countdown, itemLabel, priorityReason } from '../lib/labels';
import { clearHistory, enqueue, retryNow, useOutbox, type OutboxEntry } from '../lib/outbox';
import type { Claim, Overview } from '../lib/types';

const ACTIVE = new Set(['CLAIMED', 'PICKED_UP']);

export function MyRunsView({ data, claims }: { data: Overview; claims: Claim[] }) {
  const outbox = useOutbox();
  const now = useNow();
  const active = claims.filter((c) => ACTIVE.has(c.status));
  const history = claims.filter((c) => !ACTIVE.has(c.status)).slice(0, 10);
  const pointName = (id: string) => data.points.find((p) => p.pointId === id)?.name ?? id;
  const pendingFor = (claimId: string) =>
    outbox.find((e) => e.meta?.claimId === claimId && (e.status === 'pending' || e.status === 'sending'));

  return (
    <div className="stack">
      <ExpiredNotice claims={claims} pointName={pointName} now={now} />

      {active.length === 0 && (
        <section className="card empty">
          <span className="empty-icon">
            <RouteIcon size={28} />
          </span>
          <p>{t('No active runs. Claim a bundle from the Pick up tab.')}</p>
        </section>
      )}

      {active.map((c) => (
        <ActiveRun key={c.claimId} claim={c} data={data} now={now} pointName={pointName(c.pointId)} pending={pendingFor(c.claimId)} />
      ))}

      <SyncQueue entries={outbox} />

      {history.length > 0 && (
        <section className="card">
          <h3>{t('Earlier runs')}</h3>
          <ul className="rows">
            {history.map((c) => (
              <li key={c.claimId} className="row">
                <ItemTile type={c.itemType} size={18} />
                <span className="row-main small">
                  {c.qty} × {itemLabel(c.itemType, c.size)} · {pointName(c.pointId)}
                </span>
                <span className={`tag tag-${c.status.toLowerCase()}`}>{t(c.status)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function ActiveRun({ claim: c, data, now, pointName, pending }: { claim: Claim; data: Overview; now: number; pointName: string; pending?: OutboxEntry }) {
  // Shelters that still need this exact item come first, most urgent (cold, people, waiting) at the top.
  const options = data.shelters
    .map((s) => ({ s, need: s.needs.find((n) => n.itemType === c.itemType && n.size === c.size)?.outstanding ?? 0 }))
    .sort((a, b) => Number(b.need > 0) - Number(a.need > 0) || b.s.priority.score - a.s.priority.score || b.need - a.need);
  const [shelterId, setShelterId] = useState(c.shelterId ?? options[0]?.s.shelterId ?? '');
  // Follow the server when the destination changes (e.g. after accepting a reroute).
  useEffect(() => {
    if (c.shelterId) setShelterId(c.shelterId);
  }, [c.shelterId]);
  const label = `${c.qty} × ${itemLabel(c.itemType, c.size)}`;
  const expired = c.status === 'CLAIMED' && Date.parse(c.expiresAt) <= now;
  const left = Math.max(0, Date.parse(c.expiresAt) - now);
  const total = Math.max(1, Date.parse(c.expiresAt) - Date.parse(c.createdAt));
  const low = c.status === 'CLAIMED' && !expired && left < Math.min(5 * 60_000, total / 4);

  return (
    <section className="card card-active">
      <div className="run-head">
        {c.status === 'CLAIMED' ? (
          <Ring value={expired ? 0 : left / total} size={92} stroke={7} tone={expired || low ? 'danger' : 'ember'}>
            <b className={`num ${low ? 'timer-low' : ''}`}>{expired ? '0:00' : countdown(c.expiresAt, now)}</b>
            <span>{expired ? t('Expired') : t('to pick up')}</span>
          </Ring>
        ) : (
          <Ring value={1} size={92} stroke={7} tone="frost">
            <RouteIcon size={30} />
          </Ring>
        )}
        <div className="grow">
          <p className="eyebrow">{c.status === 'CLAIMED' ? t('Claimed — go pick it up') : t('On the road')}</p>
          <h2>{label}</h2>
          <p className="muted small">{t('from {place}', { place: pointName })}</p>
        </div>
      </div>
      <div className="track" aria-hidden>
        <div className="done">{t('Claimed')}</div>
        <div className={c.status === 'PICKED_UP' ? 'done' : 'now'}>{t('Picked up')}</div>
        <div className={c.status === 'PICKED_UP' ? 'now' : ''}>{t('Delivered')}</div>
      </div>

      <label className="small muted" htmlFor={`dest-${c.claimId}`}>
        {t('Deliver to')}
      </label>
      <select id={`dest-${c.claimId}`} value={shelterId} onChange={(e) => setShelterId(e.target.value)} disabled={Boolean(pending)}>
        {options.map(({ s, need }) => (
          <option key={s.shelterId} value={s.shelterId}>
            {s.name} {need > 0 ? `— ${t('needs {n}', { n: need })} · ${Math.round(s.priority.minC)}°C` : ''}
          </option>
        ))}
      </select>

      {pending ? (
        <div className="actions">
          <StatusChip entry={pending} />
        </div>
      ) : c.status === 'CLAIMED' ? (
        <div className="actions">
          <button
            className="btn btn-primary"
            disabled={expired}
            onClick={() => enqueue('pickup', `${t('Picked up')} ${label}`, `/api/claims/${c.claimId}/pickup`, { shelterId }, { claimId: c.claimId })}
          >
            {t('I picked it up')}
          </button>
          <button className="btn btn-ghost" onClick={() => enqueue('cancel', `${t('Cancel')} ${label}`, `/api/claims/${c.claimId}/cancel`, {}, { claimId: c.claimId })}>
            {t('Cancel')}
          </button>
        </div>
      ) : (
        <>
        {c.reroute && <RerouteCard claim={c} label={label} data={data} />}
        <div className="actions">
          <button
            className="btn btn-primary btn-block btn-xl"
            onClick={() => enqueue('deliver', `${t('Delivered')} ${label}`, `/api/claims/${c.claimId}/deliver`, { shelterId }, { claimId: c.claimId })}
          >
            {t('Delivered')} ✓
          </button>
        </div>
        </>
      )}
    </section>
  );
}

function SyncQueue({ entries }: { entries: OutboxEntry[] }) {
  if (entries.length === 0) return null;
  const pending = entries.some((e) => e.status === 'pending');
  return (
    <section className="card">
      <header className="card-head">
        <h3>{t('Sync status')}</h3>
        <div className="row-gap">
          {pending && (
            <button className="btn btn-small" onClick={retryNow}>
              {t('Retry now')}
            </button>
          )}
          <button className="btn btn-small btn-ghost" onClick={clearHistory}>
            {t('Clear')}
          </button>
        </div>
      </header>
      <ul className="rows">
        {entries
          .slice()
          .reverse()
          .slice(0, 8)
          .map((e) => (
            <li key={e.id} className="row row-sync">
              <span className="row-main small">
                {e.label}
                {e.lastError && e.status !== 'confirmed' && <span className="sync-error">{t(e.lastError)}</span>}
              </span>
              <StatusChip entry={e} />
            </li>
          ))}
      </ul>
      <p className="fineprint">{t('Every action keeps the same key on every retry, so nothing is ever counted twice.')}</p>
    </section>
  );
}

const DISMISSED_KEY = 'br.expiredSeen';

/** Tell the volunteer plainly when one of their claims timed out and went back to stock. */
function ExpiredNotice({ claims, pointName, now }: { claims: Claim[]; pointName: (id: string) => string; now: number }) {
  const [seen, setSeen] = useState<string[]>(() => JSON.parse(localStorage.getItem(DISMISSED_KEY) ?? '[]'));
  const recent = claims.filter(
    (c) => c.status === 'EXPIRED' && !seen.includes(c.claimId) && now - Date.parse(c.updatedAt ?? c.expiresAt) < 60 * 60_000,
  );
  if (recent.length === 0) return null;
  const dismiss = () => {
    const next = [...seen, ...recent.map((c) => c.claimId)].slice(-50);
    localStorage.setItem(DISMISSED_KEY, JSON.stringify(next));
    setSeen(next);
  };
  return (
    <section className="banner banner-warn" role="status">
      <div className="banner-head">
        <strong>{t('Claim expired')}</strong>
        <button className="btn btn-small btn-ghost" onClick={dismiss} aria-label={t('Dismiss')}>
          ✕
        </button>
      </div>
      {recent.map((c) => (
        <p key={c.claimId} className="small">
          {t('{item} from {place} was not picked up in time and went back to stock for other volunteers.', {
            item: `${c.qty} × ${itemLabel(c.itemType, c.size)}`,
            place: pointName(c.pointId),
          })}
        </p>
      ))}
    </section>
  );
}

/** A shelter lowered its need while this load is on the road: suggest where it helps most. */
function RerouteCard({ claim: c, label, data }: { claim: Claim; label: string; data: Overview }) {
  const r = c.reroute!;
  const dest = data.shelters.find((s) => s.shelterId === r.toShelterId);
  useEffect(() => {
    navigator.vibrate?.([120, 80, 120]);
  }, [r.createdAt]);
  const dismiss = () => enqueue('dismiss', `${t('Keep going')} · ${label}`, `/api/claims/${c.claimId}/reroute-dismiss`, {}, { claimId: c.claimId });

  if (!r.toShelterId) {
    return (
      <div className="reroute reroute-info" role="status">
        <p className="small">
          {t('{from} now needs {n} fewer, and no other shelter needs this right now. Deliver anyway — extras will be used.', {
            from: r.fromShelterName,
            n: r.surplus,
          })}
        </p>
        <div className="actions">
          <button className="btn btn-small" onClick={dismiss}>
            {t('OK')}
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className="reroute" role="alert">
      <p className="eyebrow">{t('Reroute suggested')}</p>
      <p className="small">{t('{from} now needs {n} fewer.', { from: r.fromShelterName, n: r.surplus })}</p>
      <div className="route">
        <div className="route-end route-from">
          <b>{r.fromShelterName.replace(/^(Rain Basera|Night Shelter),?\s*/i, '')}</b>
          {t('needs {n} fewer', { n: r.surplus })}
        </div>
        <div className="route-mid">
          <ArrowIcon size={22} />
          {t('{km} km', { km: r.distanceKm ?? 0 })}
        </div>
        <div className="route-end route-to">
          <b>{(r.toShelterName ?? '').replace(/^(Rain Basera|Night Shelter),?\s*/i, '')}</b>
          {t('still needs {need}', { need: r.toNeed ?? 0 })}
        </div>
      </div>
      {dest && <p className="small muted">{priorityReason(dest.priority)}</p>}
      <div className="actions">
        <button
          className="btn btn-primary"
          onClick={() =>
            enqueue('reroute', `${t('Reroute to {to}', { to: r.toShelterName ?? '' })} · ${label}`, `/api/claims/${c.claimId}/reroute`, { shelterId: r.toShelterId }, { claimId: c.claimId })
          }
        >
          {t('Go to {to}', { to: r.toShelterName ?? '' })}
        </button>
        <button className="btn btn-ghost" onClick={dismiss}>
          {t('Keep going')}
        </button>
      </div>
    </div>
  );
}
