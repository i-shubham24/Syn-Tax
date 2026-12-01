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

test('handoffs: scan raises GST-to-TDS items, re-scans do not duplicate, resolve and supplier nature', async () => {
  const app = buildApp();
  await app.ready();
  const csrf = json(await app.inject({ method: 'GET', url: '/api/v1/auth/csrf' })).csrfToken as string;
  const demo = await app.inject({ method: 'POST', url: '/api/v1/auth/demo', headers: { 'x-csrf-token': csrf } });
  assert.equal(demo.statusCode, 200, demo.body);
  const partner = { authorization: `Bearer ${json(demo).accessToken}` };

  // A sample client with a GST registration, and two contractor bills (SAC 9954) from a company.
  const reg = (
    await devDb.db.query<{ firm_id: string; entity_id: string; id: string }>(
      `SELECT r.firm_id, r.entity_id, r.id FROM public.gst_registrations r JOIN public.entities e ON e.id = r.entity_id
        WHERE e.constitution <> 'PROPRIETORSHIP' ORDER BY r.created_at DESC LIMIT 1`,
    )
  ).rows[0];
  assert.ok(reg, 'the demo firm has a GST client');
  for (const [no, day, value] of [
    ['RB/101', '2026-06-12', '45000.00'],
    ['RB/144', '2026-09-03', '85000.00'],
  ] as const) {
    await devDb.db.query(
      `INSERT INTO public.gst_invoices_purchase (firm_id, entity_id, gst_registration_id, vendor_gstin, vendor_trade_name, invoice_num, invoice_date, doc_type, pos_state_code,
         hsn_sac_code, input_type, taxable_value, cgst_amount, sgst_amount, total_invoice_value, return_period)
       VALUES ($1, $2, $3, '03AAFCR5512K1Z9', 'Ranjit Builders Pvt Ltd', $4, $5, 'INV', '03', '995421', 'INPUT_SERVICES', $6, 0, 0, $6, $7)`,
      [reg.firm_id, reg.entity_id, reg.id, no, day, value, day.slice(0, 7)],
    );
  }

  // Without a session the request is refused (CSRF stops a cookie-less POST before auth does).
  assert.ok([401, 403].includes((await app.inject({ method: 'POST', url: '/api/v1/handoffs/scan', payload: { entityId: reg.entity_id, taxYear: '2026-27' } })).statusCode));
  const scan = await app.inject({ method: 'POST', url: '/api/v1/handoffs/scan', headers: partner, payload: { entityId: reg.entity_id, taxYear: '2026-27' } });
  assert.equal(scan.statusCode, 200, scan.body);

  const inbox = json(await app.inject({ method: 'GET', url: '/api/v1/handoffs?to=TDS', headers: partner })).handoffs;
  const item = inbox.find((h: { key: string }) => h.key === `GST_PURCHASE_TDS|${reg.entity_id}|AAFCR5512K|1024|2026-27`);
  assert.ok(item, JSON.stringify(inbox));
  assert.equal(item.amount, 2600); // 2% of 1,30,000
  assert.equal(item.from, 'GST');

  // A second scan updates rather than duplicates.
  await app.inject({ method: 'POST', url: '/api/v1/handoffs/scan', headers: partner, payload: { entityId: reg.entity_id, taxYear: '2026-27' } });
  const again = json(await app.inject({ method: 'GET', url: '/api/v1/handoffs?to=TDS', headers: partner })).handoffs;
  assert.equal(again.filter((h: { key: string }) => h.key === item.key).length, 1);
  const counts = json(await app.inject({ method: 'GET', url: '/api/v1/handoffs/counts', headers: partner })).counts;
  assert.ok(counts.TDS.open >= 1);

  // Supplier view, then dismissing needs a reason.
  const suppliers = json(await app.inject({ method: 'GET', url: `/api/v1/handoffs/supplier-tds?entityId=${reg.entity_id}&taxYear=2026-27`, headers: partner })).suppliers;
  assert.equal(suppliers.find((s: { vendorPan: string }) => s.vendorPan === 'AAFCR5512K').status, 'MISSING');
  assert.equal((await app.inject({ method: 'POST', url: `/api/v1/handoffs/${item.id}`, headers: partner, payload: { status: 'DISMISSED' } })).statusCode, 400);
  const dismissed = await app.inject({ method: 'POST', url: `/api/v1/handoffs/${item.id}`, headers: partner, payload: { status: 'DISMISSED', note: 'Lower deduction certificate on file' } });
  assert.equal(dismissed.statusCode, 200, dismissed.body);
  assert.equal(json(dismissed).handoff.status, 'DISMISSED');

  // A dismissed item is not reopened by a scan.
  await app.inject({ method: 'POST', url: '/api/v1/handoffs/scan', headers: partner, payload: { entityId: reg.entity_id, taxYear: '2026-27' } });
  const after = json(await app.inject({ method: 'GET', url: '/api/v1/handoffs?status=DISMISSED', headers: partner })).handoffs;
  assert.ok(after.some((h: { key: string }) => h.key === item.key));

  // Confirming "no TDS on this supplier" stops the check for them.
  const nature = await app.inject({ method: 'PUT', url: '/api/v1/handoffs/vendor-nature', headers: partner, payload: { entityId: reg.entity_id, vendorPan: 'AAFCR5512K', nature: 'NONE' } });
  assert.equal(nature.statusCode, 200, nature.body);
  const none = json(await app.inject({ method: 'GET', url: `/api/v1/handoffs/supplier-tds?entityId=${reg.entity_id}&taxYear=2026-27`, headers: partner })).suppliers;
  // Still listed, as not required, so the choice can be undone.
  const marked = none.find((s: { vendorPan: string }) => s.vendorPan === 'AAFCR5512K');
  assert.equal(marked.status, 'NOT_REQUIRED');
  assert.equal(marked.markedNone, true);

  // Bank: unmatched tax debits sent from the browser become inbox items, once.
  const bank = { entityId: reg.entity_id, unmatched: [{ line: 4, date: '2026-11-07', narration: 'TDS deposit', kind: 'TDS', amount: 33000 }] };
  assert.equal(json(await app.inject({ method: 'POST', url: '/api/v1/handoffs/bank', headers: partner, payload: bank })).raised, 1);
  assert.equal(json(await app.inject({ method: 'POST', url: '/api/v1/handoffs/bank', headers: partner, payload: bank })).raised, 0);
  const challans = await app.inject({ method: 'GET', url: `/api/v1/handoffs/challans?entityId=${reg.entity_id}&from=2026-04-01&to=2027-03-31`, headers: partner });
  assert.equal(challans.statusCode, 200, challans.body);

  await app.close();
});

test('handoffs: a scan reopens what a scan closed, reads saved-return turnover, and lists closed items', async () => {
  const app = buildApp();
  await app.ready();
  const csrf = json(await app.inject({ method: 'GET', url: '/api/v1/auth/csrf' })).csrfToken as string;
  const partner = { authorization: `Bearer ${json(await app.inject({ method: 'POST', url: '/api/v1/auth/demo', headers: { 'x-csrf-token': csrf } })).accessToken}` };
  const reg = (
    await devDb.db.query<{ firm_id: string; entity_id: string; id: string }>(
      `SELECT r.firm_id, r.entity_id, r.id FROM public.gst_registrations r JOIN public.entities e ON e.id = r.entity_id
        WHERE e.constitution <> 'PROPRIETORSHIP' ORDER BY r.created_at DESC LIMIT 1`,
    )
  ).rows[0];
  const bill = (no: string, value: string) =>
    devDb.db.query(
      `INSERT INTO public.gst_invoices_purchase (firm_id, entity_id, gst_registration_id, vendor_gstin, vendor_trade_name, invoice_num, invoice_date, doc_type, pos_state_code,
         hsn_sac_code, input_type, taxable_value, cgst_amount, sgst_amount, total_invoice_value, return_period)
       VALUES ($1, $2, $3, '03AAKFS7788Q1Z3', 'Sharma & Co', $4, '2026-08-01', 'INV', '03', '998221', 'INPUT_SERVICES', $5, 0, 0, $5, '2026-08')`,
      [reg.firm_id, reg.entity_id, reg.id, no, value],
    );
  await bill('SC/1', '80000.00');
  const scan = () => app.inject({ method: 'POST', url: '/api/v1/handoffs/scan', headers: partner, payload: { entityId: reg.entity_id, taxYear: '2026-27' } });
  await scan();
  const key = `GST_PURCHASE_TDS|${reg.entity_id}|AAKFS7788Q|1027|2026-27`;
  const find = async () => json(await app.inject({ method: 'GET', url: '/api/v1/handoffs?status=ALL', headers: partner })).handoffs.find((h: { key: string }) => h.key === key);
  assert.equal((await find()).status, 'OPEN');

  // The bill is cancelled by a credit note: the scan closes the item itself.
  await devDb.db.query(
    `INSERT INTO public.gst_invoices_purchase (firm_id, entity_id, gst_registration_id, vendor_gstin, vendor_trade_name, invoice_num, invoice_date, doc_type, pos_state_code,
       hsn_sac_code, input_type, taxable_value, total_invoice_value, return_period, original_invoice_ref, original_invoice_date)
     VALUES ($1, $2, $3, '03AAKFS7788Q1Z3', 'Sharma & Co', 'SC/CN1', '2026-08-20', 'CRN', '03', '998221', 'INPUT_SERVICES', 80000, 80000, '2026-08', 'SC/1', '2026-08-01')`,
    [reg.firm_id, reg.entity_id, reg.id],
  );
  await scan();
  const closedItem = await find();
  assert.equal(closedItem.status, 'DONE');
  assert.equal(closedItem.note, 'No longer flagged after the latest data.');

  // A new bill flags the supplier again: the scan reopens its own closed item.
  await bill('SC/2', '90000.00');
  await scan();
  assert.equal((await find()).status, 'OPEN');

  // A person marks it done: a later scan leaves it alone.
  const h = await find();
  await app.inject({ method: 'POST', url: `/api/v1/handoffs/${h.id}`, headers: partner, payload: { status: 'DONE' } });
  await scan();
  assert.equal((await find()).status, 'DONE');

  // Firm-wide scan runs for every client and two tax years.
  const all = await app.inject({ method: 'POST', url: '/api/v1/handoffs/scan-all', headers: partner });
  assert.equal(all.statusCode, 200, all.body);
  assert.equal(json(all).years.length, 2);
  await app.close();
});

test('logout with the body the web app sends revokes the refresh token', async () => {
  const app = buildApp();
  await app.ready();
  const csrfRes = await app.inject({ method: 'GET', url: '/api/v1/auth/csrf' });
  const csrf = json(csrfRes).csrfToken as string;
  const csrfCookie = ([] as string[]).concat(csrfRes.headers['set-cookie'] ?? []).map((c) => c.split(';')[0]);
  const demo = await app.inject({ method: 'POST', url: '/api/v1/auth/demo', headers: { 'x-csrf-token': csrf, cookie: csrfCookie.join('; ') } });
  const sessionCookies = csrfCookie.concat(([] as string[]).concat(demo.headers['set-cookie'] ?? []).map((c) => c.split(';')[0]));
  // The CSRF token is tied to the session, so a signed-in browser fetches a fresh one.
  const fresh = await app.inject({ method: 'GET', url: '/api/v1/auth/csrf', headers: { cookie: sessionCookies.join('; ') } });
  const freshCookies = ([] as string[]).concat(fresh.headers['set-cookie'] ?? []).map((c) => c.split(';')[0]);
  const byName = new Map(sessionCookies.concat(freshCookies).map((c) => [c.split('=')[0], c]));
  const headers = { 'x-csrf-token': json(fresh).csrfToken as string, cookie: [...byName.values()].join('; '), 'content-type': 'application/json' };
  // An empty body with a JSON content type is what the web app used to send: the API refuses it.
  assert.equal((await app.inject({ method: 'POST', url: '/api/v1/auth/logout', headers })).statusCode, 400);
  const out = await app.inject({ method: 'POST', url: '/api/v1/auth/logout', headers, payload: '{}' });
  assert.equal(out.statusCode, 200, out.body);
  const again = await app.inject({ method: 'POST', url: '/api/v1/auth/refresh', headers, payload: '{}' });
  assert.notEqual(again.statusCode, 200, 'the refresh token should be revoked after logout');
  await app.close();
});
