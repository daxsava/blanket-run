import { createDb, ensureTable } from '@blanketrun/core';

const db = createDb();
await ensureTable(db);
console.log(`Table ${db.table} is ready.`);
