import { t } from '../lib/i18n';
import type { OutboxEntry } from '../lib/outbox';

export function StatusChip({ entry }: { entry: OutboxEntry }) {
  switch (entry.status) {
    case 'pending':
    case 'sending':
      return (
        <span className="chip chip-pending" title={entry.lastError}>
          <span className="spinner" aria-hidden />
          {entry.attempts > 1 ? t('Retrying… (try {n})', { n: entry.attempts }) : t('Sending…')}
        </span>
      );
    case 'confirmed':
      return <span className="chip chip-ok">✓ {entry.replayed ? t('Confirmed (already saved)') : t('Confirmed')}</span>;
    case 'failed':
      return <span className="chip chip-fail">✕ {t('Failed')}</span>;
  }
}
