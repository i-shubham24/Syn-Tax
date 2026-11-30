import Decimal from 'decimal.js';
import { handoffKey, type Handoff } from './handoff.js';

/**
 * Two checks that carry facts into the income-tax return from the other products:
 *
 *   TDS -> income tax   When one client of the firm deducts TDS on a payment to another client of
 *                       the firm, the receiving client's return should claim that credit. SynTax
 *                       sees both sides, so the credit is known the day the deductor's statement is
 *                       prepared, before Form 26AS shows it.
 *   GST -> income tax   The year's outward supplies in GSTR-3B, across every GSTIN on the PAN, set
 *                       against the turnover in the return. A gap is a frequent cause of notices.
 */

const inr = (v: number | Decimal) => `Rs ${Math.round(Number(v)).toLocaleString('en-IN')}`;

export interface FirmDeduction {
  /** Client of the firm that deducted (holds the TAN). */
  deductorEntityId: string;
  deductorName: string;
  deducteePan: string;
  sectionCode: string;
  amountPaid: number;
  tdsDeducted: number;
  taxYear: string;
}

export interface CreditToClaim {
  entityId: string;
  taxYear: string;
  fromEntityId: string;
  fromName: string;
  amountPaid: number;
  tdsDeducted: number;
  codes: string[];
}

/** TDS deducted by one firm client on another, grouped per receiving client, deductor and year. */
export function crossClientTdsCredits(deductions: FirmDeduction[], entities: Array<{ id: string; pan: string }>): CreditToClaim[] {
  const byPan = new Map(entities.map((e) => [e.pan.toUpperCase(), e.id]));
  const groups = new Map<string, CreditToClaim>();
  for (const d of deductions) {
    const receiver = byPan.get(d.deducteePan.toUpperCase());
    if (!receiver || receiver === d.deductorEntityId) continue;
    const key = `${receiver}|${d.deductorEntityId}|${d.taxYear}`;
    const g = groups.get(key) ?? { entityId: receiver, taxYear: d.taxYear, fromEntityId: d.deductorEntityId, fromName: d.deductorName, amountPaid: 0, tdsDeducted: 0, codes: [] };
    g.amountPaid = new Decimal(g.amountPaid).add(d.amountPaid || 0).toNumber();
    g.tdsDeducted = new Decimal(g.tdsDeducted).add(d.tdsDeducted || 0).toNumber();
    if (!g.codes.includes(d.sectionCode)) g.codes.push(d.sectionCode);
    groups.set(key, g);
  }
  return [...groups.values()].sort((a, b) => b.tdsDeducted - a.tdsDeducted);
}

export function tdsCreditHandoffs(credits: CreditToClaim[], now = new Date().toISOString()): Handoff[] {
  return credits
    .filter((c) => c.tdsDeducted > 0)
    .map((c) => ({
      key: handoffKey('TDS_CREDIT_ITR', c.entityId, `${c.fromEntityId}|${c.taxYear}`),
      kind: 'TDS_CREDIT_ITR' as const,
      from: 'TDS' as const,
      to: 'ITR' as const,
      entityId: c.entityId,
      period: c.taxYear,
      title: `${inr(c.tdsDeducted)} TDS from ${c.fromName} to claim`,
      detail: `${c.fromName}, also your client, deducted ${inr(c.tdsDeducted)} on ${inr(c.amountPaid)} paid in ${c.taxYear} (code ${c.codes.join(', ')}). Claim it once Form 26AS shows the same figure.`,
      amount: c.tdsDeducted,
      href: '/itr',
      status: 'OPEN' as const,
      createdAt: now,
    }));
}

export interface GstMonthTurnover {
  gstin: string;
  period: string; // YYYY-MM
  /** Table 3.1 (a), (b), (c) and (e) taxable values: taxable, zero-rated, nil and exempt, non-GST. */
  outwardValue: number;
  /** Supplies to the PAN's own GSTINs in other states (distinct persons for GST, not sales for income tax). */
  ownBranchValue?: number;
}

export interface TurnoverCheck {
  taxYear: string;
  gstins: string[];
  monthsFound: number;
  gstTurnover: number;
  ownBranchExcluded: number;
  itrTurnover: number | null;
  difference: number | null;
  /** Difference as a share of GST turnover. */
  differencePct: number | null;
  verdict: 'NO_RETURN_YET' | 'MATCHES' | 'EXPLAIN' | 'MISSING_MONTHS';
  reasons: string[];
}

/**
 * Compares the year's GST turnover (April to March, all GSTINs on the PAN, own-branch transfers
 * taken out) with the return. A difference within Rs 1,000 or 0.5% counts as matching.
 */
export function gstTurnoverVsItr(input: { taxYear: string; months: GstMonthTurnover[]; itrTurnover?: number | null }): TurnoverCheck {
  const start = Number(input.taxYear.slice(0, 4));
  const inYear = input.months.filter((m) => {
    const [y, mo] = m.period.split('-').map(Number);
    return (y === start && mo >= 4) || (y === start + 1 && mo <= 3);
  });
  const gstins = [...new Set(inYear.map((m) => m.gstin))];
  // Months are counted per GSTIN: one registration's full year must not hide another's gaps.
  const monthsPer = gstins.map((g) => new Set(inYear.filter((m) => m.gstin === g).map((m) => m.period)).size);
  const fewest = monthsPer.length ? Math.min(...monthsPer) : 0;
  const gross = inYear.reduce((s, m) => s.add(m.outwardValue || 0), new Decimal(0));
  const branch = inYear.reduce((s, m) => s.add(m.ownBranchValue || 0), new Decimal(0));
  const gst = gross.sub(branch);
  const reasons: string[] = [];
  if (branch.gt(0)) reasons.push(`${inr(branch)} of supplies to the PAN’s own branches is left out: GST counts it, income tax does not.`);

  const itr = input.itrTurnover ?? null;
  let verdict: TurnoverCheck['verdict'];
  let difference: number | null = null;
  let pct: number | null = null;
  if (fewest < 12) {
    verdict = 'MISSING_MONTHS';
    const short = gstins.filter((_, i) => monthsPer[i] < 12);
    reasons.push(`${short.length === gstins.length && gstins.length === 1 ? 'Only' : `${short.length} of ${gstins.length} GSTINs have only`} ${fewest} of 12 months recorded here, so the total is incomplete.`);
  } else if (itr == null) {
    verdict = 'NO_RETURN_YET';
  } else {
    const diff = new Decimal(itr).sub(gst);
    difference = diff.toNumber();
    pct = gst.gt(0) ? diff.abs().div(gst).mul(100).toDecimalPlaces(2).toNumber() : null;
    verdict = diff.abs().lte(1000) || (pct != null && pct <= 0.5) ? 'MATCHES' : 'EXPLAIN';
    if (verdict === 'EXPLAIN') {
      reasons.push(
        diff.gt(0)
          ? 'The return shows more than GST: check income outside GST (exempt or non-GST receipts) and advances taxed in GST in another year.'
          : 'GST shows more than the return: check credit notes issued after March, sales of fixed assets, and invoices raised for advances.',
      );
    }
  }
  return {
    taxYear: input.taxYear,
    gstins,
    monthsFound: fewest,
    gstTurnover: gst.toNumber(),
    ownBranchExcluded: branch.toNumber(),
    itrTurnover: itr,
    difference,
    differencePct: pct,
    verdict,
    reasons,
  };
}

export function turnoverHandoffs(entityId: string, check: TurnoverCheck, now = new Date().toISOString()): Handoff[] {
  if (check.verdict === 'MATCHES' || check.gstTurnover <= 0) return [];
  const base = {
    key: handoffKey('GST_TURNOVER_ITR', entityId, check.taxYear),
    kind: 'GST_TURNOVER_ITR' as const,
    from: 'GST' as const,
    to: 'ITR' as const,
    entityId,
    period: check.taxYear,
    href: '/itr',
    status: 'OPEN' as const,
    createdAt: now,
  };
  const n = check.gstins.length;
  const scope = `${n} GSTIN${n === 1 ? '' : 's'}`;
  if (check.verdict === 'EXPLAIN') {
    return [
      {
        ...base,
        title: `Turnover differs from GST by ${inr(Math.abs(check.difference ?? 0))}`,
        detail: `GSTR-3B shows ${inr(check.gstTurnover)} across ${scope}; the return shows ${inr(check.itrTurnover ?? 0)}. ${check.reasons.join(' ')}`,
        amount: Math.abs(check.difference ?? 0),
      },
    ];
  }
  if (check.verdict === 'MISSING_MONTHS') {
    return [
      {
        ...base,
        title: `GST turnover for ${check.taxYear} is incomplete`,
        detail: `${inr(check.gstTurnover)} so far across ${scope}. ${check.reasons.join(' ')} Record the missing months before using it in the return.`,
        amount: check.gstTurnover,
      },
    ];
  }
  return [
    {
      ...base,
      title: `GST turnover for ${check.taxYear}: ${inr(check.gstTurnover)}`,
      detail: `From GSTR-3B across ${scope}. Use it as the starting point for turnover in the return. ${check.reasons.join(' ')}`.trim(),
      amount: check.gstTurnover,
    },
  ];
}
