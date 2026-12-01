import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { z } from 'zod';
import {
  bankChallanHandoffs,
  billingHandoffs,
  billingNotInGstr1,
  crossClientTdsCredits,
  gstTurnoverVsItr,
  panFromGstin,
  purchaseTdsHandoffs,
  taxYearOf,
  tdsCreditHandoffs,
  tdsOnPurchases,
  turnoverHandoffs,
  type Handoff,
  type PaymentNature,
} from '@synextax/tax-engine';
import { db } from '../db/pool.js';

/**
 * Handoffs between products: the inbox each product reads, scans that raise findings for a client
 * (or every client) and tax year, and resolving an item. See migrations/0044_suite_handoffs.sql.
 */

const UUID = z.guid();
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const SUITES = ['GST', 'TDS', 'ITR', 'SIGN', 'DESK', 'BILLING', 'BANK'] as const;
const TAX_YEAR = z.string().regex(/^20\d{2}-\d{2}$/);
const NATURES = ['CONTRACTOR', 'RENT_BUILDING', 'RENT_PLANT', 'PROFESSIONAL', 'TECHNICAL', 'COMMISSION', 'NONE'] as const;

const ListQuery = z.object({
  to: z.enum(SUITES).optional(),
  entityId: UUID.optional(),
  /** ACTIVE: open and accepted. ALL: everything, so closed items survive a reload. */
  status: z.enum(['OPEN', 'ACCEPTED', 'DONE', 'DISMISSED', 'ACTIVE', 'ALL']).default('ACTIVE'),
  limit: z.coerce.number().int().min(1).max(500).default(200),
});
const ScanBody = z.object({ entityId: UUID, taxYear: TAX_YEAR });
const ResolveBody = z
  .object({ status: z.enum(['ACCEPTED', 'DONE', 'DISMISSED', 'OPEN']), note: z.string().trim().max(500).optional() })
  .refine((b) => b.status !== 'DISMISSED' || (b.note && b.note.length > 0), { message: 'Say why it is being dismissed.' });
const BankBody = z.object({
  entityId: UUID,
  unmatched: z
    .array(z.object({ line: z.number().int().min(0), date: z.string().regex(ISO_DATE), narration: z.string().max(300), kind: z.enum(['GST', 'TDS', 'INCOME_TAX']), amount: z.number().positive().max(1e12) }))
    .max(500),
});
const NatureBody = z.object({ entityId: UUID, vendorPan: z.string().regex(/^[A-Z]{5}\d{4}[A-Z]$/), nature: z.enum(NATURES) });

/** Tax year "2026-27" -> its first and last day. */
const yearBounds = (ty: string) => {
  const start = Number(ty.slice(0, 4));
  return { from: `${start}-04-01`, to: `${start + 1}-03-31` };
};
/** Returns for a financial year are filed in the next assessment year (1961 Act numbering). */
const assessmentYearFor = (ty: string) => {
  const start = Number(ty.slice(0, 4)) + 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
};

type Row = Record<string, any>;
type Tx = { query: (sql: string, params?: unknown[]) => Promise<{ rows: any[]; rowCount?: number | null }> };

export const toHandoff = (r: Row) => ({
  id: r.id,
  key: r.dedupe_key,
  kind: r.kind,
  from: r.from_suite,
  to: r.to_suite,
  entityId: r.entity_id,
  entityName: r.legal_name,
  period: r.period,
  title: r.title,
  detail: r.detail,
  amount: Number(r.amount),
  href: r.href,
  status: r.status,
  note: r.resolution_note,
  createdAt: r.created_at,
  resolvedAt: r.resolved_at,
});

/** Note written on items a scan closes itself; only those may be reopened by a later scan. */
const AUTO_CLOSED = 'No longer flagged after the latest data.';

/** Deductee rows still in force: a row replaced by a correction (it has a child) is left out. */
const CURRENT_DEDUCTEE = `NOT EXISTS (SELECT 1 FROM public.tds_deductees n WHERE n.parent_record_id = d.id)`;

/** The GST-purchases-to-TDS check for one client and tax year. */
async function purchaseCheck(c: Tx, entity: { id: string; constitution: string }, from: string, to: string, taxYear: string) {
  const purchases = (
    await c.query(
      `SELECT p.id, p.vendor_gstin, coalesce(p.vendor_trade_name, '') AS vendor_name, p.invoice_num, p.invoice_date::text AS invoice_date,
              p.doc_type, p.taxable_value, p.hsn_sac_code
         FROM public.gst_invoices_purchase p
        WHERE p.entity_id = $1 AND p.invoice_date BETWEEN $2 AND $3
          AND NOT EXISTS (SELECT 1 FROM public.gst_invoices_purchase n WHERE n.parent_record_id = p.id)`,
      [entity.id, from, to],
    )
  ).rows;
  const natures = (await c.query(`SELECT vendor_pan, nature FROM public.vendor_tds_natures WHERE entity_id = $1`, [entity.id])).rows;
  const ownDeductions = (
    await c.query(
      `SELECT d.deductee_pan, a.section_code, d.amount_paid
         FROM public.tds_deductees d JOIN public.tds_challan_section_allocations a ON a.id = d.section_allocation_id
        WHERE d.entity_id = $1 AND d.payment_credit_date BETWEEN $2 AND $3 AND ${CURRENT_DEDUCTEE}`,
      [entity.id, from, to],
    )
  ).rows;
  const flags = tdsOnPurchases({
    deductor: { constitution: entity.constitution },
    lines: purchases.map((p: Row) => ({
      id: p.id,
      vendorGstin: p.vendor_gstin,
      vendorName: p.vendor_name || p.vendor_gstin,
      invoiceNo: p.invoice_num,
      invoiceDate: p.invoice_date,
      docType: p.doc_type,
      taxableValue: Number(p.taxable_value),
      hsnSac: p.hsn_sac_code,
    })),
    confirmed: Object.fromEntries(natures.map((n: Row) => [n.vendor_pan, n.nature as PaymentNature | 'NONE'])),
    recorded: ownDeductions.map((d: Row) => ({ pan: d.deductee_pan, sectionCode: d.section_code, amountPaid: Number(d.amount_paid), taxYear })),
  });
  return { flags, purchases };
}

/**
 * Re-checks one client for one tax year and brings its findings up to date. New findings are
 * raised, changed ones updated, and items a scan closed earlier are reopened when the data flags
 * them again. Items a person completed or dismissed are never reopened.
 *
 * TDS credit from other clients is read under the user's visibility, so a user who cannot see
 * every client sees only part of it; only a partner's scan may close those items.
 */
async function scanEntity(c: Tx, entityId: string, taxYear: string, partner: boolean, now: string) {
  const { from, to } = yearBounds(taxYear);
  const entity = (await c.query(`SELECT id, pan, constitution FROM public.entities WHERE id = $1`, [entityId])).rows[0] as { id: string; pan: string; constitution: string } | undefined;
  if (!entity) return null;

  // 1. GST purchase register -> TDS
  const { flags, purchases } = await purchaseCheck(c, entity, from, to, taxYear);
  const found: Handoff[] = purchaseTdsHandoffs(entityId, flags, now);

  // 2. TDS other clients of the firm deducted on this client -> its return
  const onThisClient = (
    await c.query(
      `SELECT d.entity_id AS deductor_entity_id, e.legal_name AS deductor_name, d.deductee_pan, a.section_code, d.amount_paid, d.tds_deducted
         FROM public.tds_deductees d
         JOIN public.tds_challan_section_allocations a ON a.id = d.section_allocation_id
         JOIN public.entities e ON e.id = d.entity_id
        WHERE d.deductee_pan = $1 AND d.entity_id <> $2 AND d.payment_credit_date BETWEEN $3 AND $4 AND ${CURRENT_DEDUCTEE}`,
      [entity.pan, entityId, from, to],
    )
  ).rows;
  found.push(
    ...tdsCreditHandoffs(
      crossClientTdsCredits(
        onThisClient.map((d: Row) => ({
          deductorEntityId: d.deductor_entity_id,
          deductorName: d.deductor_name,
          deducteePan: d.deductee_pan,
          sectionCode: d.section_code,
          amountPaid: Number(d.amount_paid),
          tdsDeducted: Number(d.tds_deducted),
          taxYear,
        })),
        [{ id: entityId, pan: entity.pan }],
      ),
      now,
    ),
  );

  // 3. GST turnover for the year -> the return. Saved returns keep the page's figures under input.values.
  const months = (
    await c.query(
      `SELECT r.gstin, s.return_period AS period,
              sum(CASE WHEN s.doc_type = 'CRN' THEN -s.taxable_value ELSE s.taxable_value END) AS outward,
              sum(CASE WHEN substr(s.customer_gstin, 3, 10) = $2 THEN (CASE WHEN s.doc_type = 'CRN' THEN -s.taxable_value ELSE s.taxable_value END) ELSE 0 END) AS own_branch
         FROM public.gst_invoices_sales s JOIN public.gst_registrations r ON r.id = s.gst_registration_id
        WHERE s.entity_id = $1 AND s.invoice_date BETWEEN $3 AND $4
        GROUP BY r.gstin, s.return_period`,
      [entityId, entity.pan, from, to],
    )
  ).rows;
  if (months.length) {
    const fig = (k: string) => `coalesce(NULLIF(input->'values'->>'${k}', '')::numeric, 0)`;
    const itr = (
      await c.query(
        `SELECT ${fig('business.digitalTurnover')} + ${fig('business.otherTurnover')} + ${fig('business.professionalReceipts')} AS turnover
           FROM public.itr_returns WHERE entity_id = $1 AND assessment_year = $2`,
        [entityId, assessmentYearFor(taxYear)],
      )
    ).rows[0];
    const check = gstTurnoverVsItr({
      taxYear,
      months: months.map((m: Row) => ({ gstin: m.gstin, period: m.period, outwardValue: Number(m.outward), ownBranchValue: Number(m.own_branch) })),
      itrTurnover: itr && Number(itr.turnover) > 0 ? Number(itr.turnover) : null,
    });
    found.push(...turnoverHandoffs(entityId, check, now));
  }

  // 4. Billing -> GSTR-1: invoices raised after the last send to the sales register
  const docs = (
    await c.query(
      `SELECT id, doc_date::text AS doc_date, doc_type, taxable_value, status, created_at FROM public.billing_documents
        WHERE entity_id = $1 AND doc_date BETWEEN $2 AND $3`,
      [entityId, from, to],
    )
  ).rows;
  if (docs.length) {
    const sends = (await c.query(`SELECT return_period, created_at, superseded FROM public.billing_gstr1_pushes WHERE entity_id = $1`, [entityId])).rows;
    found.push(
      ...billingHandoffs(
        entityId,
        billingNotInGstr1(
          docs.map((d: Row) => ({ id: d.id, docDate: d.doc_date, docType: d.doc_type, taxableValue: Number(d.taxable_value), status: d.status, createdAt: new Date(d.created_at).toISOString() })),
          sends.map((x: Row) => ({ period: x.return_period, at: new Date(x.created_at).toISOString(), superseded: x.superseded })),
        ),
        now,
      ),
    );
  }

  // Raise or update what was found; reopen what a scan closed earlier, never what a person closed.
  for (const h of found) {
    await c.query(
      `INSERT INTO public.suite_handoffs (firm_id, entity_id, kind, from_suite, to_suite, dedupe_key, period, title, detail, amount, href, created_by)
       VALUES (app.current_firm_id(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, app.current_user_id())
       ON CONFLICT (firm_id, dedupe_key) DO UPDATE
         SET title = EXCLUDED.title, detail = EXCLUDED.detail, amount = EXCLUDED.amount, href = EXCLUDED.href,
             status = CASE WHEN public.suite_handoffs.status = 'DONE' THEN 'OPEN' ELSE public.suite_handoffs.status END,
             resolution_note = CASE WHEN public.suite_handoffs.status = 'DONE' THEN NULL ELSE public.suite_handoffs.resolution_note END,
             resolved_at = CASE WHEN public.suite_handoffs.status = 'DONE' THEN NULL ELSE public.suite_handoffs.resolved_at END,
             resolved_by = CASE WHEN public.suite_handoffs.status = 'DONE' THEN NULL ELSE public.suite_handoffs.resolved_by END
       WHERE public.suite_handoffs.status IN ('OPEN','ACCEPTED')
          OR (public.suite_handoffs.status = 'DONE' AND public.suite_handoffs.resolution_note = $11)`,
      [h.entityId, h.kind, h.from, h.to, h.key, h.period, h.title.slice(0, 240), h.detail, h.amount, h.href, AUTO_CLOSED],
    );
  }
  // Close open or accepted items of the kinds this scan covers that the data no longer supports.
  const kinds = partner ? ['GST_PURCHASE_TDS', 'TDS_CREDIT_ITR', 'GST_TURNOVER_ITR'] : ['GST_PURCHASE_TDS', 'GST_TURNOVER_ITR'];
  const closed =
    (
      await c.query(
        `UPDATE public.suite_handoffs
            SET status = 'DONE', resolution_note = $6, resolved_at = now(), resolved_by = app.current_user_id()
          WHERE entity_id = $1 AND status IN ('OPEN','ACCEPTED')
            AND ((kind = ANY($7::text[]) AND period = $2) OR (kind = 'BILLING_GSTR1' AND period BETWEEN $4 AND $5))
            AND NOT (dedupe_key = ANY($3::text[]))`,
        [entityId, taxYear, found.map((h) => h.key), from.slice(0, 7), to.slice(0, 7), AUTO_CLOSED, kinds],
      )
    ).rowCount ?? 0;
  return { raised: found.length, closed, suppliersChecked: new Set(purchases.map((p: Row) => panFromGstin(p.vendor_gstin))).size };
}

export async function handoffsRoutes(fastify: FastifyInstance) {
  fastify.addHook('preHandler', async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      await request.jwtVerify();
    } catch {
      return reply.status(401).send({ error: 'Unauthorized' });
    }
  });
  const ctx = (req: FastifyRequest) => ({ firmId: req.user.firmId, userId: req.user.userId, actorKind: 'USER' as const, ip: req.ip, requestId: req.id, userAgent: req.headers['user-agent'] });

  fastify.get('/', async (request, reply) => {
    const q = ListQuery.safeParse(request.query ?? {});
    if (!q.success) return reply.status(400).send({ error: 'Invalid query' });
    const { to, entityId, status, limit } = q.data;
    const rows = await db.withTenantTransaction(ctx(request), async (c) =>
      (
        await c.query(
          `SELECT h.*, e.legal_name FROM public.suite_handoffs h JOIN public.entities e ON e.id = h.entity_id
            WHERE ($1::text IS NULL OR h.to_suite = $1)
              AND ($2::uuid IS NULL OR h.entity_id = $2)
              AND (CASE WHEN $3 = 'ALL' THEN true WHEN $3 = 'ACTIVE' THEN h.status IN ('OPEN','ACCEPTED') ELSE h.status = $3 END)
            ORDER BY (h.status IN ('OPEN','ACCEPTED')) DESC, h.amount DESC, h.created_at DESC
            LIMIT $4`,
          [to ?? null, entityId ?? null, status, limit],
        )
      ).rows,
    );
    return reply.send({ handoffs: rows.map(toHandoff) });
  });

  /** Counts per receiving product, for the sidebar and product homes. */
  fastify.get('/counts', async (request, reply) => {
    const rows = await db.withTenantTransaction(ctx(request), async (c) =>
      (await c.query(`SELECT to_suite, count(*)::int AS n, coalesce(sum(amount),0)::numeric AS amount FROM public.suite_handoffs WHERE status = 'OPEN' GROUP BY to_suite`)).rows,
    );
    return reply.send({ counts: Object.fromEntries(rows.map((r: Row) => [r.to_suite, { open: r.n, amount: Number(r.amount) }])) });
  });

  /** Re-checks one client for one tax year. */
  fastify.post('/scan', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (request, reply) => {
    const b = ScanBody.safeParse(request.body ?? {});
    if (!b.success) return reply.status(400).send({ error: 'Invalid' });
    const now = new Date().toISOString();
    const result = await db.withTenantTransaction(ctx(request), (c) => scanEntity(c, b.data.entityId, b.data.taxYear, request.user.role === 'PARTNER', now));
    if (!result) return reply.status(404).send({ error: 'Client not found' });
    return reply.send(result);
  });

  /**
   * Re-checks every client the user can see, for this tax year and the one before (last year's
   * returns are still being prepared). The workspace calls it once when it loads, so live firms
   * get their inbox without anyone running a scan by hand.
   */
  fastify.post('/scan-all', { config: { rateLimit: { max: 6, timeWindow: '1 minute' } } }, async (request, reply) => {
    const now = new Date().toISOString();
    const current = taxYearOf(now.slice(0, 10));
    const start = Number(current.slice(0, 4));
    const years = [`${start - 1}-${String(start % 100).padStart(2, '0')}`, current];
    const out = await db.withTenantTransaction(ctx(request), async (c) => {
      const ids = (await c.query(`SELECT id FROM public.entities ORDER BY created_at LIMIT 500`)).rows.map((r: Row) => r.id as string);
      let raised = 0;
      let closed = 0;
      for (const id of ids) {
        for (const y of years) {
          const r = await scanEntity(c, id, y, request.user.role === 'PARTNER', now);
          raised += r?.raised ?? 0;
          closed += r?.closed ?? 0;
        }
      }
      return { clients: ids.length, years, raised, closed };
    });
    return reply.send(out);
  });

  fastify.post('/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const b = ResolveBody.safeParse(request.body ?? {});
    if (!UUID.safeParse(id).success) return reply.status(400).send({ error: 'Invalid' });
    if (!b.success) return reply.status(400).send({ error: b.error.issues[0]?.message ?? 'Invalid' });
    const done = b.data.status === 'DONE' || b.data.status === 'DISMISSED';
    const row = await db.withTenantTransaction(ctx(request), async (c) =>
      (
        await c.query(
          `UPDATE public.suite_handoffs
              SET status = $2::varchar, resolution_note = CASE WHEN $2::varchar = 'OPEN' THEN NULL ELSE coalesce($3::varchar, resolution_note) END,
                  resolved_at = CASE WHEN $4 THEN now() ELSE NULL END,
                  resolved_by = CASE WHEN $4 THEN app.current_user_id() ELSE NULL END
            WHERE id = $1 RETURNING *`,
          [id, b.data.status, b.data.note ?? null, done],
        )
      ).rows[0],
    );
    return row ? reply.send({ handoff: toHandoff(row) }) : reply.status(404).send({ error: 'Not found' });
  });

  /**
   * Tax payments recorded for a client between two dates, for matching against a bank statement in
   * the browser:
   *   TDS         the TDS challans (CIN, or BSR code and challan number)
   *   GST         the cash paid in each GSTR-3B, dated when the return was filed
   *   INCOME_TAX  advance and self-assessment tax entered in the client's saved returns
   * `checked` lists the kinds this firm has any record of; the page shows the rest as not checked.
   */
  fastify.get('/challans', async (request, reply) => {
    const q = z.object({ entityId: UUID, from: z.string().regex(ISO_DATE), to: z.string().regex(ISO_DATE) }).safeParse(request.query ?? {});
    if (!q.success) return reply.status(400).send({ error: 'Invalid' });
    const { entityId, from, to } = q.data;
    const out = await db.withTenantTransaction(ctx(request), async (c) => {
      const tds = (
        await c.query(
          `SELECT id, deposit_date::text AS date, total_challan_amount AS amount, coalesce(csi_cin, bsr_code || challan_no::text) AS reference
             FROM public.tds_challans WHERE entity_id = $1 AND deposit_date BETWEEN $2 AND $3`,
          [entityId, from, to],
        )
      ).rows.map((r: Row) => ({ id: r.id, kind: 'TDS', date: r.date, amount: Number(r.amount), reference: r.reference }));
      const gst = (
        await c.query(
          `SELECT id, (filed_at AT TIME ZONE 'Asia/Kolkata')::date::text AS date, net_cash_paid AS amount, arn AS reference
             FROM public.gst_filings
            WHERE entity_id = $1 AND return_type = 'GSTR3B' AND net_cash_paid > 0 AND filed_at IS NOT NULL
              AND (filed_at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN ($2::date - 10) AND ($3::date + 10)`,
          [entityId, from, to],
        )
      ).rows.map((r: Row) => ({ id: r.id, kind: 'GST', date: r.date, amount: Number(r.amount), reference: r.reference }));
      // Saved returns keep their dated tax payments in input.payments: [{ date, amount, bsr?, serial? }].
      const itr = (
        await c.query(
          `SELECT r.id || ':' || (p.ord - 1) AS id, p.item->>'date' AS date, (p.item->>'amount')::numeric AS amount,
                  coalesce(p.item->>'bsr', '') || coalesce(p.item->>'serial', '') AS reference
             FROM public.itr_returns r,
                  jsonb_array_elements(coalesce(r.input->'payments', '[]'::jsonb)) WITH ORDINALITY AS p(item, ord)
            WHERE r.entity_id = $1 AND (p.item->>'date') BETWEEN $2 AND $3`,
          [entityId, from, to],
        )
      ).rows.map((r: Row) => ({ id: r.id, kind: 'INCOME_TAX', date: r.date, amount: Number(r.amount), reference: r.reference || null }));
      const kinds = await c.query(
        `SELECT EXISTS (SELECT 1 FROM public.tds_challans WHERE entity_id = $1) AS tds,
                EXISTS (SELECT 1 FROM public.gst_filings WHERE entity_id = $1 AND return_type = 'GSTR3B' AND filed_at IS NOT NULL) AS gst,
                EXISTS (SELECT 1 FROM public.itr_returns WHERE entity_id = $1) AS itr`,
        [entityId],
      );
      const k = kinds.rows[0] as { tds: boolean; gst: boolean; itr: boolean };
      return { challans: [...tds, ...gst, ...itr], checked: [k.tds && 'TDS', k.gst && 'GST', k.itr && 'INCOME_TAX'].filter(Boolean) };
    });
    return reply.send(out);
  });

  /**
   * Bank -> challans. Statements are read in the browser and never stored, so the page sends only
   * the tax debits it could not match; each becomes an inbox item for the product that owns the tax.
   */
  fastify.post('/bank', async (request, reply) => {
    const b = BankBody.safeParse(request.body ?? {});
    if (!b.success) return reply.status(400).send({ error: 'Invalid' });
    const items = bankChallanHandoffs(b.data.entityId, b.data.unmatched.map((m) => ({ ...m, status: 'UNMATCHED' as const, challanId: null, how: null })));
    const raised = await db.withTenantTransaction(ctx(request), async (c) => {
      let n = 0;
      for (const h of items) {
        n +=
          (
            await c.query(
              `INSERT INTO public.suite_handoffs (firm_id, entity_id, kind, from_suite, to_suite, dedupe_key, period, title, detail, amount, href, created_by)
               VALUES (app.current_firm_id(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, app.current_user_id())
               ON CONFLICT (firm_id, dedupe_key) DO NOTHING`,
              [h.entityId, h.kind, h.from, h.to, h.key, h.period, h.title.slice(0, 240), h.detail, h.amount, h.href],
            )
          ).rowCount ?? 0;
      }
      return n;
    });
    return reply.send({ raised });
  });

  /** Supplier-by-supplier TDS check behind the GST-to-TDS items, for the purchase register. */
  fastify.get('/supplier-tds', async (request, reply) => {
    const q = ScanBody.safeParse(request.query ?? {});
    if (!q.success) return reply.status(400).send({ error: 'Invalid' });
    const { from, to } = yearBounds(q.data.taxYear);
    const out = await db.withTenantTransaction(ctx(request), async (c) => {
      const entity = (await c.query(`SELECT id, constitution FROM public.entities WHERE id = $1`, [q.data.entityId])).rows[0] as { id: string; constitution: string } | undefined;
      return entity ? (await purchaseCheck(c, entity, from, to, q.data.taxYear)).flags : null;
    });
    return out ? reply.send({ suppliers: out }) : reply.status(404).send({ error: 'Client not found' });
  });

  /** Remembers a supplier's nature for TDS so the purchase check stops guessing for this client. */
  fastify.put('/vendor-nature', async (request, reply) => {
    const b = NatureBody.safeParse(request.body ?? {});
    if (!b.success) return reply.status(400).send({ error: 'Invalid' });
    await db.withTenantTransaction(ctx(request), (c) =>
      c.query(
        `INSERT INTO public.vendor_tds_natures (firm_id, entity_id, vendor_pan, nature, decided_by)
         VALUES (app.current_firm_id(), $1, $2, $3, app.current_user_id())
         ON CONFLICT (firm_id, entity_id, vendor_pan) DO UPDATE SET nature = EXCLUDED.nature, decided_by = EXCLUDED.decided_by`,
        [b.data.entityId, b.data.vendorPan, b.data.nature],
      ),
    );
    return reply.send({ ok: true });
  });
}
