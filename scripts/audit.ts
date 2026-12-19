import { createDb, runAudit } from '@blanketrun/core';

const report = await runAudit(createDb());
console.table(
  report.rows.map((r) => ({
    point: r.pointName,
    item: `${r.itemType}/${r.size}`,
    onHand: r.counter.onHand,
    claimed: r.counter.claimed,
    inTransit: r.counter.inTransit,
    delivered: r.counter.delivered,
    events: r.events,
    ok: r.ok ? '✓' : '✗ MISMATCH',
  })),
);
console.log(report.ok ? `Audit OK — ${report.totalEvents} events replayed.` : 'AUDIT FAILED');
process.exit(report.ok ? 0 : 1);
