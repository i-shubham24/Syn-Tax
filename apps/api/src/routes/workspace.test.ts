import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startDevDatabase } from '@synextax/db';
import { buildApp } from '../app.js';

// Real PostgreSQL 17 (PGlite) with all migrations, as in app.test.ts.
let devDb: Awaited<ReturnType<typeof startDevDatabase>>;
before(async () => {
  process.env.NODE_ENV = 'test';
  devDb = await startDevDatabase({ port: 0 });
  Object.assign(process.env, {
    NODE_ENV: 'test',
    POSTGRES_HOST: devDb.host,
    POSTGRES_PORT: String(devDb.port),
    POSTGRES_USER: 'postgres',
    POSTGRES_PASSWORD: 'postgres',
    POSTGRES_DB: 'postgres',
    POSTGRES_POOL_MAX: '1',
  });
});
after(async () => {
  const { db } = await import('../db/pool.js');
  await db.close();
  await devDb.stop();
});

const json = (r: { body: string }) => JSON.parse(r.body);

test('workspace snapshot: the firm’s own rows in the web shape, nothing invented', async () => {
  const app = buildApp();
  await app.ready();

  assert.equal((await app.inject({ method: 'GET', url: '/api/v1/workspace/snapshot' })).statusCode, 401);

  const csrf = json(await app.inject({ method: 'GET', url: '/api/v1/auth/csrf' })).csrfToken as string;
  const demo = await app.inject({ method: 'POST', url: '/api/v1/auth/demo', headers: { 'x-csrf-token': csrf } });
  assert.equal(demo.statusCode, 200, demo.body);
  const auth = { authorization: `Bearer ${json(demo).accessToken}` };

  const res = await app.inject({ method: 'GET', url: '/api/v1/workspace/snapshot', headers: auth });
  assert.equal(res.statusCode, 200, res.body);
  const s = json(res);

  // Every field the web's WorkspaceSnapshot reads is present.
  for (const k of ['firm', 'staff', 'groups', 'entities', 'filings', 'openReturns', 'filedStatements', 'ims', 'notifications', 'activePeriod', 'outflow', 'velocity', 'composition', 'handoffs']) {
    assert.ok(k in s, `snapshot has ${k}`);
  }
  assert.match(s.activePeriod, /^\d{4}-(0[1-9]|1[0-2])$/);
  assert.equal(s.outflow.length, 12);
  assert.ok(s.staff.some((m: { role: string }) => m.role === 'PARTNER'));

  // The two seeded sample clients, PAN masked.
  const textile = s.entities.find((e: { gstins: unknown[] }) => e.gstins.length > 0);
  const trading = s.entities.find((e: { tans: unknown[] }) => e.tans.length > 0);
  assert.ok(textile && trading, 'a GST client and a TDS client');
  for (const e of s.entities) assert.match(e.pan, /^XXXXX\d{4}[A-Z]$/);

  // No made-up certificates, tokens or alerts.
  assert.ok(s.entities.every((e: { dscs: unknown[] }) => e.dscs.length === 0));
  assert.equal(trading.tans[0].lastToken, '');
  assert.deepEqual(s.notifications, []);

  // Five obligations per client, read from the seeded rows.
  assert.equal(s.filings.length, s.entities.length * 5);
  const cell = (entityId: string, ob: string) => s.filings.find((c: { entityId: string; obligation: string }) => c.entityId === entityId && c.obligation === ob);
  assert.equal(cell(textile.id, 'GSTR1').state, 'VALIDATED');
  assert.equal(cell(textile.id, 'GSTR3B').state, 'DRAFT');
  assert.ok(cell(textile.id, 'GSTR3B').amount > 0, '3B carries the output tax');
  assert.equal(cell(textile.id, 'IMS_2B').state, 'VALIDATED', 'documents without an IMS action remain');
  assert.equal(cell(textile.id, 'TDS_CHALLAN').state, 'NA', 'no TAN, no TDS');
  assert.equal(cell(trading.id, 'GSTR1').state, 'NA', 'no GSTIN, no GST');
  assert.equal(cell(trading.id, 'TDS_CHALLAN').state, 'FILED', 'deposited by the 7th of the next month');
  assert.ok(cell(trading.id, 'TDS_CHALLAN').amount > 0);
  assert.equal(cell(trading.id, 'TDS_RETURN').state, 'DRAFT');
  assert.match(cell(trading.id, 'TDS_RETURN').periodLabel, /^Q[1-4] TY \d{4}-\d{2}$/);

  // IMS documents from the 2B for the active period.
  assert.ok(s.ims.length >= 4);
  assert.ok(s.ims.some((i: { action: string }) => i.action === 'P'));
  assert.ok(s.composition.some((c: { key: string }) => c.key === 'TDS deposited'));

  // Progress moves the matrix: reconcile the GSTR-1 and read it back. (Filing itself is guarded by the
  // maker-checker trigger, so a direct update to FILED is refused.)
  await devDb.db.query(
    `UPDATE public.gst_filings SET workflow_status = 'RECONCILED' WHERE entity_id = $1 AND return_type = 'GSTR1' AND return_period = $2`,
    [textile.id, s.activePeriod],
  );
  const after = json(await app.inject({ method: 'GET', url: '/api/v1/workspace/snapshot', headers: auth }));
  assert.equal(after.filings.find((c: { entityId: string; obligation: string }) => c.entityId === textile.id && c.obligation === 'GSTR1').state, 'RECONCILED');

  await app.close();
});
