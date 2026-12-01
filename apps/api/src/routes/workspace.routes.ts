import { FastifyInstance, FastifyPluginOptions, FastifyRequest, FastifyReply } from 'fastify';
import { maskPan } from '@synextax/tax-engine';
import { db } from '../db/pool.js';
import { activeGstPeriod } from '../modules/tenancy/trialBootstrapper.js';
import { publicMessage } from '../plugins/publicError.js';
import { toHandoff } from './handoffs.routes.js';

/**
 * GET /api/v1/workspace/snapshot
 *
 * The firm's real workspace in the shape the web app's WorkspaceSnapshot uses
 * (apps/web/src/workspace/types.ts), so the Control Tower, radar, matrix and every
 * workspace screen run on the firm's own rows. Row-level security scopes it: a partner
 * sees the firm, staff see only their assigned clients.
 *
 * Nothing here is invented. Where SynTax does not store something yet, the field is empty
 * or zero and says so in a comment: notifications (no store yet) and TRACES defaults on
 * filed statements (not downloaded without a TRACES route).
 */

type Row = Record<string, any>;
type FilingState = 'NA' | 'DRAFT' | 'VALIDATED' | 'RECONCILED' | 'CLIENT_APPROVED' | 'PORTAL_SAVED' | 'FILED';
type Obligation = 'GSTR1' | 'IMS_2B' | 'GSTR3B' | 'TDS_CHALLAN' | 'TDS_RETURN';

/** Least progressed first: a client with two GSTINs is only as far along as its slowest one. */
const PROGRESS: FilingState[] = ['DRAFT', 'VALIDATED', 'RECONCILED', 'CLIENT_APPROVED', 'PORTAL_SAVED', 'FILED'];
const toState = (s: string): FilingState => (s === 'CLOSED' ? 'FILED' : (s as FilingState));
const slowest = (states: FilingState[]): FilingState =>
  states.reduce((a, b) => (PROGRESS.indexOf(b) < PROGRESS.indexOf(a) ? b : a), 'FILED' as FilingState);

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthLabel = (period: string) => `${MONTHS[Number(period.slice(5, 7)) - 1]} ${period.slice(0, 4)}`;
const tyLabel = (startYear: number) => `TY ${startYear}-${String((startYear + 1) % 100).padStart(2, '0')}`;

/** TDS quarter and tax year (by its starting year) that contain a GST month. */
function quarterOf(period: string): { taxYear: number; quarter: 'Q1' | 'Q2' | 'Q3' | 'Q4' } {
  const y = Number(period.slice(0, 4));
  const m = Number(period.slice(5, 7));
  return { taxYear: m >= 4 ? y : y - 1, quarter: m >= 4 && m <= 6 ? 'Q1' : m >= 7 && m <= 9 ? 'Q2' : m >= 10 ? 'Q3' : 'Q4' };
}

/**
 * Deposit window for a month's TDS: after the 7th of that month (the previous month's deadline)
 * up to the 7th of the next month, or 30 April for March (Rule 218 under the 2025 Act).
 */
function depositWindow(period: string): { from: string; to: string } {
  const y = Number(period.slice(0, 4));
  const m = Number(period.slice(5, 7));
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
  return { from: `${period}-08`, to: m === 3 ? `${y}-04-30` : `${next}-07` };
}

const initials = (name: string) =>
  name
    .replace(/^CA\s+/i, '')
    .split(/\s+/)
    .filter((p) => /^[A-Za-z]/.test(p))
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase() || 'ST';

const regType = (t: string) =>
  t.startsWith('COMPOSITION') ? 'COMPOSITION' : t === 'ISD' ? 'ISD' : t.startsWith('SEZ') ? 'SEZ_UNIT' : t === 'TDS_DEDUCTOR' || t === 'TCS_COLLECTOR' ? 'TDS_DEDUCTOR' : 'REGULAR';
const filingCategory = (c: string) => (c.startsWith('COMPOSITION') ? 'COMPOSITION' : c === 'ISD' ? 'ISD' : c === 'QRMP' ? 'QRMP' : 'REGULAR_MONTHLY');
/** PROVISIONAL and UNKNOWN are shown as active: the radar alarms only on a status the portal confirmed. */
const portalStatus = (s: string) => (['SUSPENDED', 'CANCELLED', 'CANCELLATION_PENDING'].includes(s) ? s : 'ACTIVE');
const tokenState = (s: string) => (s === 'ACTIVE' || s === 'EXPIRED' || s === 'REVOKED' ? s : 'NOT_ENABLED');
const isQuarterEnd = (period: string) => ['03', '06', '09', '12'].includes(period.slice(5, 7));

export async function workspaceRoutes(fastify: FastifyInstance, _opts: FastifyPluginOptions) {
  fastify.addHook('preHandler', async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      await request.jwtVerify();
    } catch {
      return reply.status(401).send({ error: 'Unauthorized', message: 'Valid JWT session token required' });
    }
  });

  const getCtx = (req: FastifyRequest) => {
    const user = req.user as { firmId: string; userId: string; role: string };
    return { firmId: user.firmId, userId: user.userId, actorKind: 'USER' as const, ip: req.ip, userAgent: req.headers['user-agent'] };
  };

  fastify.get('/snapshot', async (request: FastifyRequest, reply: FastifyReply) => {
    const user = request.user as { firmId: string; userId: string; role: string };
    const period = activeGstPeriod();
    const { taxYear, quarter } = quarterOf(period);
    const window = depositWindow(period);
    const fyStart = Number(period.slice(5, 7)) >= 4 ? Number(period.slice(0, 4)) : Number(period.slice(0, 4)) - 1;
    const istNow = new Date(Date.now() + 5.5 * 3_600_000);
    const thisMonth = istNow.toISOString().slice(0, 7);
    const daysThisMonth = new Date(Date.UTC(istNow.getUTCFullYear(), istNow.getUTCMonth() + 1, 0)).getUTCDate();

    try {
      const snapshot = await db.withTenantTransaction(getCtx(request), async (client) => {
        const q = async (sql: string, params: unknown[] = []) => (await client.query(sql, params)).rows as Row[];

        const [firm] = await q(
          `SELECT id, legal_name, trade_name, icai_frn, enabled_suites FROM public.firms WHERE id = app.current_firm_id()`,
        );

        const staffRows = await q(
          `SELECT id, display_name, role FROM public.users
            WHERE firm_id = app.current_firm_id() AND status = 'ACTIVE' AND role <> 'CLIENT'
            ORDER BY CASE role WHEN 'PARTNER' THEN 0 WHEN 'MANAGER' THEN 1 ELSE 2 END, created_at`,
        );
        const staff = staffRows.map((s) => ({ id: s.id, name: s.display_name, initials: initials(s.display_name), role: s.role }));
        const fallbackOwner = staffRows.find((s) => s.role === 'PARTNER')?.id ?? user.userId;

        const groups = (
          await q(`SELECT id, name FROM public.client_groups WHERE firm_id = app.current_firm_id() AND status = 'ACTIVE' ORDER BY name`)
        ).map((g) => ({ id: g.id, name: g.name }));

        const entityRows = await q(
          `SELECT id, client_group_id, legal_name, trade_name, pan, constitution FROM public.entities
            WHERE firm_id = app.current_firm_id() AND status = 'ACTIVE' ORDER BY legal_name`,
        );

        // Who prepares each client: an entity assignment beats a group one; staff and managers before partners.
        const assignments = await q(
          `SELECT a.entity_id, a.client_group_id, a.user_id FROM public.user_client_assignments a
             JOIN public.users u ON u.firm_id = a.firm_id AND u.id = a.user_id
            WHERE a.firm_id = app.current_firm_id() AND a.revoked_at IS NULL AND a.access_level IN ('PREPARE','REVIEW') AND u.status = 'ACTIVE'
            ORDER BY CASE u.role WHEN 'STAFF' THEN 0 WHEN 'MANAGER' THEN 1 ELSE 2 END, a.assigned_at`,
        );
        const ownerOf = (e: Row) =>
          assignments.find((a) => a.entity_id === e.id)?.user_id ?? assignments.find((a) => a.client_group_id === e.client_group_id)?.user_id ?? fallbackOwner;

        const regs = await q(
          `SELECT id, entity_id, gstin, state_code, registration_type, filing_category, portal_registration_status, api_access_status,
                  einvoice_applicable, lut_arn, lut_valid_to::text AS lut_valid_to, cancellation_status, cancellation_arn
             FROM public.gst_registrations WHERE firm_id = app.current_firm_id() AND status = 'ACTIVE' ORDER BY created_at`,
        );
        const tans = await q(
          `SELECT t.id, t.entity_id, t.tan, t.branch_name, last.quarter, last.tax_year, last.latest_accepted_token_15digit AS token
             FROM public.tan_registrations t
             LEFT JOIN LATERAL (
               SELECT r.quarter, r.tax_year, r.latest_accepted_token_15digit FROM public.tds_returns r
                WHERE r.firm_id = t.firm_id AND r.tan_registration_id = t.id AND r.workflow_status IN ('FILED','CLOSED')
                ORDER BY r.tax_year DESC, r.quarter DESC, r.correction_no DESC LIMIT 1
             ) last ON true
            WHERE t.firm_id = app.current_firm_id() AND t.status = 'ACTIVE'`,
        );
        const dscs = await q(
          `SELECT id, entity_id, holder_name, valid_to::date::text AS valid_to, token_fips_profile, custody FROM public.dsc_inventory
            WHERE firm_id = app.current_firm_id() AND status = 'ACTIVE'`,
        );

        // Credit for the active period by reconciliation outcome (tax only, not taxable value).
        const credit = await q(
          `SELECT entity_id,
                  COALESCE(SUM(igst_amount + cgst_amount + sgst_amount + cess_amount) FILTER (WHERE recon_status IN ('EXACT_MATCH','FUZZY_MATCH','PROBABLE_MATCH','MANUAL_MATCH')), 0) AS reconciled,
                  COALESCE(SUM(igst_amount + cgst_amount + sgst_amount + cess_amount) FILTER (WHERE recon_status IN ('MISMATCH_VALUE','MISMATCH_DOCTYPE','VENDOR_NOT_IN_2B','PURCHASE_NOT_IN_PR')), 0) AS at_risk
             FROM public.gst_invoices_purchase WHERE firm_id = app.current_firm_id() AND return_period = $1 GROUP BY entity_id`,
          [period],
        );
        const creditOf = new Map(credit.map((c) => [c.entity_id, c]));

        const entities = entityRows.map((e) => {
          const eRegs = regs.filter((r) => r.entity_id === e.id);
          return {
            id: e.id,
            groupId: e.client_group_id,
            legalName: e.legal_name,
            tradeName: e.trade_name ?? undefined,
            // Masked like every other list; the full PAN comes only through the logged unmask route.
            pan: maskPan(e.pan),
            constitution: e.constitution,
            assignedTo: ownerOf(e),
            gstins: eRegs.map((r) => ({
              gstin: r.gstin,
              stateCode: r.state_code,
              type: regType(r.registration_type),
              filingCategory: filingCategory(r.filing_category),
              portalStatus: portalStatus(r.portal_registration_status),
              token: { state: tokenState(r.api_access_status), expiresAt: null },
              lutArn: r.lut_arn,
              lutValidTo: r.lut_valid_to,
              cancellationStatus: r.cancellation_status ?? 'NONE',
              cancellationArn: r.cancellation_arn,
            })),
            tans: tans
              .filter((t) => t.entity_id === e.id)
              .map((t) => ({
                tan: t.tan,
                branch: t.branch_name ?? '',
                lastFiledQuarter: t.quarter ? `${t.quarter} ${tyLabel(Number(t.tax_year))}` : '',
                lastToken: t.token ?? '',
              })),
            dscs: dscs
              .filter((d) => d.entity_id === e.id)
              .map((d) => ({ id: d.id, holder: d.holder_name, validTo: d.valid_to, fips: d.token_fips_profile, custody: d.custody === 'FIRM_OFFICE' ? 'OFFICE' : 'CLIENT' })),
            itcReconciled: Number(creditOf.get(e.id)?.reconciled ?? 0),
            pendingMismatch: Number(creditOf.get(e.id)?.at_risk ?? 0),
            // e-invoicing is mandatory above Rs 5 Cr AATO, so the flag is the firm's own record of it.
            aatoAbove5Cr: eRegs.some((r) => r.einvoice_applicable),
          };
        });

        // ------------------------------------------------------------- filing matrix
        const gstFilings = await q(
          `SELECT entity_id, gst_registration_id, return_type, workflow_status, gross_tax_liability, updated_at
             FROM public.gst_filings WHERE firm_id = app.current_firm_id() AND return_period = $1 AND return_type IN ('GSTR1','GSTR3B')`,
          [period],
        );
        const twoB = await q(
          `SELECT b.id, b.entity_id, b.gst_registration_id, r.gstin, b.supplier_gstin, b.supplier_trade_name, b.taxable_value,
                  b.itc_ineligibility_reason, b.ims_action_status, b.updated_at
             FROM public.gst_2b_records b JOIN public.gst_registrations r ON r.firm_id = b.firm_id AND r.id = b.gst_registration_id
            WHERE b.firm_id = app.current_firm_id() AND b.return_period = $1
            ORDER BY b.taxable_value DESC LIMIT 2000`,
          [period],
        );
        const challans = await q(
          `SELECT entity_id, COALESCE(SUM(total_challan_amount), 0) AS amount, MAX(updated_at) AS updated_at
             FROM public.tds_challans WHERE firm_id = app.current_firm_id() AND status = 'ACTIVE' AND deposit_date BETWEEN $1::date AND $2::date
            GROUP BY entity_id`,
          [window.from, window.to],
        );
        const tdsReturns = await q(
          `SELECT entity_id, workflow_status, total_tax_deposited, updated_at FROM public.tds_returns
            WHERE firm_id = app.current_firm_id() AND tax_year = $1 AND quarter = $2 AND return_type = 'ORIGINAL'`,
          [taxYear, quarter],
        );

        const quarterLabel = `${quarter} ${tyLabel(taxYear)}`;
        const filings: Row[] = [];
        for (const e of entityRows) {
          const owner = ownerOf(e);
          const eRegs = regs.filter((r) => r.entity_id === e.id);
          // No row behind a due cell means no one has started it: it is sent as a draft marked notStarted, with no time.
          const cell = (obligation: Obligation, state: FilingState, updatedAt: Date | string | null, amount?: number, label = monthLabel(period)) =>
            filings.push({
              entityId: e.id,
              obligation,
              periodLabel: label,
              state,
              updatedAt: updatedAt ? new Date(updatedAt).toISOString() : '',
              assignee: owner,
              amount: amount || undefined,
              notStarted: state === 'DRAFT' && !updatedAt ? true : undefined,
            });

          // GSTR-1 and GSTR-3B: composition and ISD registrations file other returns; QRMP files these only at quarter end.
          const returnRegs = eRegs.filter(
            (r) => !['COMPOSITION_10_1', 'COMPOSITION_10_2A', 'ISD'].includes(r.filing_category) && !(r.filing_category === 'QRMP' && !isQuarterEnd(period)),
          );
          for (const type of ['GSTR1', 'GSTR3B'] as const) {
            if (!returnRegs.length) {
              cell(type, 'NA', null);
              continue;
            }
            const rows = returnRegs.map((r) => gstFilings.find((f) => f.gst_registration_id === r.id && f.return_type === type));
            // A registration with no row has not been started: it still counts as due.
            const state = slowest(rows.map((f) => (f ? toState(f.workflow_status) : 'DRAFT')));
            const latest = rows.reduce<Date | null>((a, f) => (f && (!a || f.updated_at > a) ? f.updated_at : a), null);
            cell(type, state, latest, rows.reduce((s, f) => s + Number(f?.gross_tax_liability ?? 0), 0));
          }

          // IMS and 2B: not imported yet is a draft; imported with documents still un-actioned is validated; all actioned is reconciled.
          const imsRegs = eRegs.filter((r) => !['COMPOSITION_10_1', 'COMPOSITION_10_2A', 'ISD'].includes(r.filing_category));
          if (!imsRegs.length) cell('IMS_2B', 'NA', null);
          else {
            const recs = twoB.filter((b) => b.entity_id === e.id);
            const latest = recs.reduce<Date | null>((a, b) => (!a || b.updated_at > a ? b.updated_at : a), null);
            cell('IMS_2B', !recs.length ? 'DRAFT' : recs.some((b) => b.ims_action_status === 'NONE' || b.ims_action_status === 'P') ? 'VALIDATED' : 'RECONCILED', latest);
          }

          if (!tans.some((t) => t.entity_id === e.id)) {
            cell('TDS_CHALLAN', 'NA', null);
            cell('TDS_RETURN', 'NA', null, undefined, quarterLabel);
          } else {
            const ch = challans.find((c) => c.entity_id === e.id);
            cell('TDS_CHALLAN', ch ? 'FILED' : 'DRAFT', ch?.updated_at ?? null, ch ? Number(ch.amount) : undefined);
            const rs = tdsReturns.filter((r) => r.entity_id === e.id);
            const latest = rs.reduce<Date | null>((a, r) => (!a || r.updated_at > a ? r.updated_at : a), null);
            cell('TDS_RETURN', rs.length ? slowest(rs.map((r) => toState(r.workflow_status))) : 'DRAFT', latest, undefined, quarterLabel);
          }
        }

        // ------------------------------------------------------------- radars
        const RETURN_LABEL: Record<string, string> = { GSTR1: 'GSTR-1', GSTR3B: 'GSTR-3B', GSTR9: 'GSTR-9', GSTR4: 'GSTR-4' };
        const openReturns = (
          await q(
            `SELECT f.entity_id, r.gstin, f.return_type, f.return_period, f.statutory_due_date::text AS due
               FROM public.gst_filings f JOIN public.gst_registrations r ON r.firm_id = f.firm_id AND r.id = f.gst_registration_id
              WHERE f.firm_id = app.current_firm_id() AND f.workflow_status NOT IN ('FILED','CLOSED')
                AND f.return_type IN ('GSTR1','GSTR3B','GSTR9','GSTR4') AND f.statutory_due_date < $1::date
              ORDER BY f.statutory_due_date`,
            [`${period}-01`],
          )
        ).map((f) => ({
          entityId: f.entity_id,
          gstin: f.gstin,
          returnType: RETURN_LABEL[f.return_type],
          periodLabel:
            f.return_type === 'GSTR9' || f.return_type === 'GSTR4'
              ? `FY ${f.return_period.slice(0, 4)}-${String((Number(f.return_period.slice(0, 4)) + 1) % 100).padStart(2, '0')}`
              : monthLabel(f.return_period),
          dueDate: f.due,
        }));

        const filedStatements = (
          await q(
            `SELECT r.entity_id, t.tan, r.form_code, r.quarter, r.tax_year, r.statutory_due_date::text AS due
               FROM public.tds_returns r JOIN public.tan_registrations t ON t.firm_id = r.firm_id AND t.id = r.tan_registration_id
              WHERE r.firm_id = app.current_firm_id() AND r.return_type = 'ORIGINAL' AND r.workflow_status IN ('FILED','CLOSED')
              ORDER BY r.statutory_due_date`,
          )
        ).map((r) => ({
          entityId: r.entity_id,
          tan: r.tan,
          form: r.form_code,
          periodLabel: `${r.quarter} ${tyLabel(Number(r.tax_year))}`,
          dueDate: r.due,
          // TRACES short-payment and short-deduction defaults are not stored until a TRACES route exists.
          openDefaults: 0,
        }));

        const ims = twoB.map((b) => ({
          id: b.id,
          entityId: b.entity_id,
          gstin: b.gstin,
          supplierName: b.supplier_trade_name || b.supplier_gstin,
          taxableValue: Number(b.taxable_value),
          section17_5: /17.?5/.test(b.itc_ineligibility_reason ?? ''),
          action: b.ims_action_status,
        }));

        // ------------------------------------------------------------- charts
        const months = Array.from({ length: 12 }, (_, i) => {
          const m = ((i + 3) % 12) + 1;
          return `${m <= 3 ? fyStart + 1 : fyStart}-${String(m).padStart(2, '0')}`;
        });
        const threeB = await q(
          `SELECT return_period, SUM(total_itc_claimed) AS itc, SUM(net_cash_paid) AS cash FROM public.gst_filings
            WHERE firm_id = app.current_firm_id() AND return_type = 'GSTR3B' AND return_period = ANY($1::text[]) GROUP BY return_period`,
          [months],
        );
        const lakh = (v: unknown) => Math.round((Number(v ?? 0) / 100_000) * 10) / 10;
        const outflow = months.map((p) => {
          const row = threeB.find((r) => r.return_period === p);
          return { month: MONTHS[Number(p.slice(5, 7)) - 1].toUpperCase(), itc: lakh(row?.itc), cash: lakh(row?.cash) };
        });

        const filedDays = await q(
          `SELECT EXTRACT(DAY FROM filed_at AT TIME ZONE 'Asia/Kolkata')::int AS day, count(*)::int AS n FROM (
             SELECT filed_at FROM public.gst_filings WHERE firm_id = app.current_firm_id() AND filed_at IS NOT NULL
             UNION ALL
             SELECT filed_at FROM public.tds_returns WHERE firm_id = app.current_firm_id() AND filed_at IS NOT NULL
           ) f WHERE to_char(filed_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM') = $1 GROUP BY 1`,
          [thisMonth],
        );
        const velocity = Array.from({ length: daysThisMonth }, (_, i) => filedDays.find((d) => d.day === i + 1)?.n ?? 0);

        const [out] = await q(
          `SELECT COALESCE(SUM(igst_amount), 0) AS igst, COALESCE(SUM(cgst_amount), 0) AS cgst, COALESCE(SUM(sgst_amount), 0) AS sgst
             FROM public.gst_invoices_sales WHERE firm_id = app.current_firm_id() AND return_period = $1`,
          [period],
        );
        const [rcm] = await q(
          `SELECT COALESCE(SUM(igst_amount + cgst_amount + sgst_amount + cess_amount), 0) AS v
             FROM public.gst_invoices_purchase WHERE firm_id = app.current_firm_id() AND return_period = $1 AND reverse_charge`,
          [period],
        );
        const composition = [
          { key: 'IGST', value: Number(out.igst) },
          { key: 'CGST', value: Number(out.cgst) },
          { key: 'SGST', value: Number(out.sgst) },
          { key: 'RCM cash', value: Number(rcm.v) },
          { key: 'TDS deposited', value: challans.reduce((s, c) => s + Number(c.amount), 0) },
        ].filter((c) => c.value > 0);

        const handoffs = (
          await q(
            `SELECT h.*, e.legal_name FROM public.suite_handoffs h JOIN public.entities e ON e.firm_id = h.firm_id AND e.id = h.entity_id
              WHERE h.firm_id = app.current_firm_id() AND h.status IN ('OPEN','ACCEPTED')
              ORDER BY h.amount DESC, h.created_at DESC LIMIT 200`,
          )
        ).map(toHandoff);

        return {
          firm: {
            id: firm.id,
            name: firm.trade_name || firm.legal_name,
            frn: firm.icai_frn ?? '',
            enabledSuites: firm.enabled_suites ?? undefined,
          },
          staff,
          groups,
          entities,
          filings,
          openReturns,
          filedStatements,
          ims,
          // No notification store yet; the bell stays empty rather than showing invented alerts.
          notifications: [],
          activePeriod: period,
          outflow,
          velocity,
          composition,
          handoffs,
        };
      });

      return reply.send(snapshot);
    } catch (err) {
      request.log.error({ err }, 'workspace snapshot failed');
      return reply.status(500).send({ error: 'Snapshot Error', message: publicMessage(err) });
    }
  });
}
