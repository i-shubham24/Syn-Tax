import Decimal from 'decimal.js';
import { RATES_2025, rateFor } from '../tds/rates2025.js';
import { handoffKey, panFromGstin, taxYearOf, type Handoff } from './handoff.js';

/**
 * GST purchase register -> TDS: which suppliers' bills look like payments that need TDS under
 * section 393 of the Income-tax Act, 2025 (contractors, rent, professional or technical fees,
 * commission), and whether the TDS module already shows a deduction for them.
 *
 * How a bill's nature is decided, most reliable first:
 *   CONFIRMED  a person marked this supplier's nature once (stored per client and supplier PAN)
 *   SAC        the bill's service accounting code (chapter 99) maps to a section 393 entry
 *   KEYWORD    the item description or supplier name reads like one ("rent", "labour contract")
 * Goods (HSN outside chapter 99) are left out: TDS on purchase of goods turns on the buyer's
 * turnover above Rs 10 crore, which the purchase register does not show.
 *
 * TDS is worked on the taxable value, since GST shown separately on the bill is not part of the
 * amount paid for the service. The year's total per supplier and nature is compared with the
 * section 393 threshold; once crossed, TDS applies to the whole amount.
 *
 * Findings are suggestions for a person to check, never deductions made on anyone's behalf.
 */

export interface PurchaseLine {
  id: string;
  vendorGstin: string;
  vendorName: string;
  invoiceNo: string;
  invoiceDate: string; // YYYY-MM-DD
  docType: 'INV' | 'CRN' | 'DBN';
  taxableValue: number;
  hsnSac?: string | null;
  description?: string | null;
}

/** Natures the check can suggest, each mapped to Form 140 section codes. */
export type PaymentNature = 'CONTRACTOR' | 'RENT_BUILDING' | 'RENT_PLANT' | 'PROFESSIONAL' | 'TECHNICAL' | 'COMMISSION';

export const NATURE_LABEL: Record<PaymentNature, string> = {
  CONTRACTOR: 'Contract work',
  RENT_BUILDING: 'Rent of land or building',
  RENT_PLANT: 'Rent of machinery or equipment',
  PROFESSIONAL: 'Professional fees',
  TECHNICAL: 'Technical services',
  COMMISSION: 'Commission or brokerage',
};

/** Form 140 code for a nature; contractors split by whether the payee is an individual or HUF. */
export function codeFor(nature: PaymentNature, payeePan: string): string {
  switch (nature) {
    case 'CONTRACTOR':
      return /^[A-Z]{3}[PH]/.test(payeePan) ? '1023' : '1024';
    case 'RENT_BUILDING':
      return '1009';
    case 'RENT_PLANT':
      return '1008';
    case 'PROFESSIONAL':
      return '1027';
    case 'TECHNICAL':
      return '1026';
    case 'COMMISSION':
      return '1006';
  }
}

/** Service codes (SAC, chapter 99) and the nature they point to; longest prefix wins. */
const SAC_NATURE: Array<[string, PaymentNature, string?]> = [
  ['9954', 'CONTRACTOR'], // construction services
  ['997211', 'RENT_BUILDING'], // rental of residential property
  ['997212', 'RENT_BUILDING'], // rental of non-residential property
  ['9973', 'RENT_PLANT'], // leasing or rental without operator
  ['9982', 'PROFESSIONAL'], // legal and accounting
  ['99831', 'PROFESSIONAL'], // management consulting
  ['99833', 'TECHNICAL', 'Engineering and technical services are 2%; check whether the work is professional instead.'],
  ['99836', 'CONTRACTOR'], // advertising
  ['9983', 'PROFESSIONAL', 'Other professional and business services: check whether technical (2%) or professional (10%).'],
  ['99611', 'COMMISSION'], // wholesale on commission
  ['99621', 'COMMISSION'], // retail on commission
  ['9985', 'CONTRACTOR'], // support services: manpower, security, cleaning, packing
  ['9987', 'CONTRACTOR'], // maintenance and repair
  ['9988', 'CONTRACTOR'], // job work on inputs owned by others
  ['9965', 'CONTRACTOR', 'Goods transport: no TDS if the transporter owns ten or fewer goods carriages and has given a declaration with PAN.'],
  ['9966', 'CONTRACTOR'], // rental of transport vehicles with operator
];

const KEYWORDS: Array<[RegExp, PaymentNature]> = [
  [/\brent(al)?\b|\blease\b/i, 'RENT_BUILDING'],
  [/\b(machine|machinery|equipment|crane|jcb|generator)\s+(hire|rent)/i, 'RENT_PLANT'],
  [/\bcommission\b|\bbrokerage\b/i, 'COMMISSION'],
  [/\btechnical\b/i, 'TECHNICAL'],
  [/\bprofessional\b|\bconsult(ancy|ant|ing)\b|\blegal\b|\badvocates?\b|\bchartered accountants?\b|\barchitects?\b|\baudit fees?\b/i, 'PROFESSIONAL'],
  [/\bcontract(or|ors)?\b|\blabou?r\b|\bjob ?work\b|\brepairs?\b|\bmaintenance\b|\bamc\b|\bmanpower\b|\bsecurity services\b|\bhousekeeping\b|\bfreight\b|\bcartage\b|\btransport(ers?)?\b|\broadways\b|\bcatering\b|\bprinting\b|\bconstructions?\b|\bbuilders\b/i, 'CONTRACTOR'],
];

export interface NatureGuess {
  nature: PaymentNature;
  basis: 'CONFIRMED' | 'SAC' | 'KEYWORD';
  note?: string;
}

export function guessNature(line: { hsnSac?: string | null; description?: string | null; vendorName?: string | null }): NatureGuess | null {
  const code = (line.hsnSac || '').replace(/\D/g, '');
  if (code.startsWith('99')) {
    const hit = SAC_NATURE.filter(([p]) => code.startsWith(p)).sort((a, b) => b[0].length - a[0].length)[0];
    if (hit) return { nature: hit[1], basis: 'SAC', note: hit[2] };
    return null; // a service, but not one section 393 reaches through this check
  }
  if (code && !code.startsWith('99')) return null; // goods
  const text = `${line.description || ''} ${line.vendorName || ''}`;
  for (const [re, nature] of KEYWORDS) if (re.test(text)) return { nature, basis: 'KEYWORD' };
  return null;
}

export interface Deductor {
  constitution: string;
  /** Individuals and HUFs deduct under these entries only when last year's turnover crossed the limit. */
  turnoverAboveAuditLimit?: boolean | null;
}

/** A deduction already in the TDS module for this client (deductee register / Form 140 rows). */
export interface RecordedDeduction {
  pan: string;
  sectionCode: string;
  amountPaid: number;
  taxYear: string;
}

export type FlagStatus = 'MISSING' | 'SHORT' | 'COVERED' | 'BELOW_THRESHOLD' | 'NOT_REQUIRED';

export interface SupplierTdsFlag {
  vendorPan: string;
  vendorGstin: string;
  vendorName: string;
  taxYear: string;
  nature: PaymentNature;
  basis: NatureGuess['basis'];
  sectionCode: string;
  section: string;
  rate: number;
  billCount: number;
  yearTotal: number;
  /** Part of the year's total TDS is worked on (per-bill and monthly limits only reach the bills or months above them). */
  tdsBase: number;
  /** A person marked this supplier as needing no TDS. */
  markedNone: boolean;
  /** Date the threshold was first crossed, if it was. */
  crossedOn: string | null;
  tdsExpected: number;
  recordedBase: number;
  status: FlagStatus;
  lineIds: string[];
  notes: string[];
}

const inr = (v: number) => `Rs ${Math.round(v).toLocaleString('en-IN')}`;

const INDIVIDUAL_LIKE = new Set(['PROPRIETORSHIP', 'HUF', 'INDIVIDUAL']);

/**
 * The amount TDS is worked on, and the date the threshold was first crossed.
 *   AGGREGATE            the year's net total, once it exceeds the limit
 *   SINGLE               only the bills above the per-bill limit
 *   SINGLE_OR_AGGREGATE  the year's net total once it exceeds the yearly limit (TDS then covers the
 *                        whole year); otherwise only the bills above the per-bill limit
 *   MONTHLY              only the months whose net total exceeds the monthly limit
 * Credit notes reduce the totals they belong to, so a year or month can fall back under its limit.
 */
function thresholdBase(rule: (typeof RATES_2025)[string]['threshold'], bills: Array<{ date: string; amount: Decimal }>): { base: Decimal; crossedOn: string | null } {
  const zero = new Decimal(0);
  const total = bills.reduce((s, b) => s.add(b.amount), zero);
  const firstRunningAbove = (limit: number) => {
    let running = zero;
    for (const b of bills) {
      running = running.add(b.amount);
      if (running.gt(limit)) return b.date;
    }
    return null;
  };
  const bigBills = (limit: number) => bills.filter((b) => b.amount.gt(limit));
  switch (rule.kind) {
    case 'NONE':
      return total.gt(0) ? { base: total, crossedOn: bills[0]?.date ?? null } : { base: zero, crossedOn: null };
    case 'AGGREGATE':
      return total.gt(rule.amount) ? { base: total, crossedOn: firstRunningAbove(rule.amount) } : { base: zero, crossedOn: null };
    case 'SINGLE': {
      const big = bigBills(rule.amount);
      return big.length ? { base: big.reduce((s, b) => s.add(b.amount), zero), crossedOn: big[0].date } : { base: zero, crossedOn: null };
    }
    case 'SINGLE_OR_AGGREGATE': {
      const big = bigBills(rule.single);
      if (total.gt(rule.aggregate)) {
        const yearly = firstRunningAbove(rule.aggregate);
        const first = [big[0]?.date, yearly].filter(Boolean).sort()[0] as string;
        return { base: total, crossedOn: first };
      }
      return big.length ? { base: big.reduce((s, b) => s.add(b.amount), zero), crossedOn: big[0].date } : { base: zero, crossedOn: null };
    }
    case 'MONTHLY': {
      const months = new Map<string, { sum: Decimal; first: string }>();
      for (const b of bills) {
        const m = b.date.slice(0, 7);
        const cur = months.get(m) ?? { sum: zero, first: b.date };
        months.set(m, { sum: cur.sum.add(b.amount), first: cur.first });
      }
      const over = [...months.values()].filter((m) => m.sum.gt(rule.amount)).sort((x, y) => x.first.localeCompare(y.first));
      return over.length ? { base: over.reduce((s, m) => s.add(m.sum), zero), crossedOn: over[0].first } : { base: zero, crossedOn: null };
    }
    default:
      return { base: zero, crossedOn: null };
  }
}

export function tdsOnPurchases(input: {
  lines: PurchaseLine[];
  deductor: Deductor;
  /** Supplier natures a person confirmed: PAN -> nature, or 'NONE' for "no TDS on this supplier". */
  confirmed?: Record<string, PaymentNature | 'NONE'>;
  recorded?: RecordedDeduction[];
}): SupplierTdsFlag[] {
  const { lines, deductor, confirmed = {}, recorded = [] } = input;
  const groups = new Map<string, { guess: NatureGuess; pan: string; gstin: string; name: string; year: string; lines: PurchaseLine[]; none?: boolean }>();

  for (const line of lines) {
    const pan = panFromGstin(line.vendorGstin);
    if (!pan) continue;
    const mark = confirmed[pan];
    // A supplier marked "no TDS" is still listed (as not required) so the choice can be undone.
    const guessed = guessNature(line);
    const guess: NatureGuess | null = mark === 'NONE' ? (guessed ? { ...guessed, basis: 'CONFIRMED' } : null) : mark ? { nature: mark, basis: 'CONFIRMED' } : guessed;
    if (!guess) continue;
    const year = taxYearOf(line.invoiceDate);
    const key = `${pan}|${guess.nature}|${year}`;
    const g = groups.get(key) ?? { guess, pan, gstin: line.vendorGstin, name: line.vendorName, year, lines: [], none: mark === 'NONE' };
    // A stronger basis on any bill wins for the supplier.
    const order = { CONFIRMED: 0, SAC: 1, KEYWORD: 2 } as const;
    if (order[guess.basis] < order[g.guess.basis]) g.guess = guess;
    g.lines.push(line);
    groups.set(key, g);
  }

  const individualLike = INDIVIDUAL_LIKE.has(deductor.constitution);
  const out: SupplierTdsFlag[] = [];
  for (const g of groups.values()) {
    const code = codeFor(g.guess.nature, g.pan);
    const rule = RATES_2025[code];
    const rate = rateFor(code, g.pan) ?? 0;
    const bills = [...g.lines]
      .sort((a, b) => a.invoiceDate.localeCompare(b.invoiceDate))
      .map((l) => ({ date: l.invoiceDate, amount: new Decimal(l.taxableValue || 0).mul(l.docType === 'CRN' ? -1 : 1) }));
    const total = bills.reduce((s, b) => s.add(b.amount), new Decimal(0));
    const { base, crossedOn } = thresholdBase(rule.threshold, bills);
    const recordedBase = recorded
      .filter((r) => r.pan === g.pan && r.taxYear === g.year && (r.sectionCode === code || (g.guess.nature === 'CONTRACTOR' && (r.sectionCode === '1023' || r.sectionCode === '1024'))))
      .reduce((s, r) => s.add(r.amountPaid || 0), new Decimal(0));
    const notes: string[] = [];
    if (g.guess.note) notes.push(g.guess.note);
    if (g.guess.basis === 'KEYWORD') notes.push('Read from the description or supplier name. Confirm the nature once and it is remembered for this supplier.');

    // Individuals and HUFs below the audit limit still deduct on rent above the monthly limit, and
    // on contract or professional payments above Rs 50 lakh a year, so those are never waived here.
    const isRent = g.guess.nature === 'RENT_BUILDING' || g.guess.nature === 'RENT_PLANT';
    const waived = individualLike && deductor.turnoverAboveAuditLimit === false && !isRent && total.lte(50_00_000);
    let status: FlagStatus;
    if (g.none) {
      status = 'NOT_REQUIRED';
      notes.push('Marked as no TDS for this supplier.');
    } else if (waived) status = 'NOT_REQUIRED';
    else if (!crossedOn) status = 'BELOW_THRESHOLD';
    else if (recordedBase.gte(base)) status = 'COVERED';
    else if (recordedBase.gt(0)) status = 'SHORT';
    else status = 'MISSING';
    if (individualLike && deductor.turnoverAboveAuditLimit == null) {
      notes.push(
        isRent
          ? 'An individual or HUF not under audit still deducts on rent above Rs 50,000 a month, at the rate for that case. Check which applies.'
          : 'An individual or HUF deducts here only if last year’s turnover crossed Rs 1 crore (Rs 50 lakh for a profession), or the year’s payments pass Rs 50 lakh.',
      );
    }
    if (crossedOn && base.lt(total)) notes.push(`TDS applies to ${inr(base.toNumber())} of the ${inr(total.toNumber())}: only the bills or months above the limit.`);

    const tdsExpected = crossedOn ? base.sub(status === 'SHORT' ? recordedBase : 0).mul(rate).div(100).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber() : 0;
    out.push({
      vendorPan: g.pan,
      vendorGstin: g.gstin,
      vendorName: g.name,
      taxYear: g.year,
      nature: g.guess.nature,
      basis: g.guess.basis,
      sectionCode: code,
      section: rule.section,
      rate,
      billCount: g.lines.length,
      yearTotal: total.toNumber(),
      tdsBase: base.toNumber(),
      markedNone: Boolean(g.none),
      crossedOn,
      tdsExpected: status === 'COVERED' || status === 'NOT_REQUIRED' ? 0 : tdsExpected,
      recordedBase: recordedBase.toNumber(),
      status,
      lineIds: g.lines.map((l) => l.id),
      notes,
    });
  }
  const rank: Record<FlagStatus, number> = { MISSING: 0, SHORT: 1, BELOW_THRESHOLD: 2, COVERED: 3, NOT_REQUIRED: 4 };
  return out.sort((a, b) => rank[a.status] - rank[b.status] || b.tdsExpected - a.tdsExpected || b.yearTotal - a.yearTotal);
}

/** Findings worth a person's time become TDS inbox items; covered and below-threshold ones do not. */
export function purchaseTdsHandoffs(entityId: string, flags: SupplierTdsFlag[], now = new Date().toISOString()): Handoff[] {
  return flags
    .filter((f) => f.status === 'MISSING' || f.status === 'SHORT')
    .map((f) => ({
      key: handoffKey('GST_PURCHASE_TDS', entityId, `${f.vendorPan}|${f.sectionCode}|${f.taxYear}`),
      kind: 'GST_PURCHASE_TDS' as const,
      from: 'GST' as const,
      to: 'TDS' as const,
      entityId,
      period: f.taxYear,
      title: `${f.vendorName}: ${NATURE_LABEL[f.nature].toLowerCase()}, ${f.status === 'SHORT' ? 'TDS short' : 'no TDS recorded'}`,
      detail:
        `${f.billCount} bill${f.billCount === 1 ? '' : 's'} for ${inr(f.yearTotal)} in ${f.taxYear}` +
        (f.crossedOn ? `, past the threshold on ${f.crossedOn}` : '') +
        `. Section ${f.section}, code ${f.sectionCode}, ${f.rate}%.` +
        (f.status === 'SHORT' ? ` TDS register shows ${inr(f.recordedBase)} paid.` : ''),
      amount: f.tdsExpected,
      href: `/tds/deductees?pan=${encodeURIComponent(f.vendorPan)}&code=${f.sectionCode}`,
      status: 'OPEN' as const,
      createdAt: now,
    }));
}
