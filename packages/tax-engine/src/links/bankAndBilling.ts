import Decimal from 'decimal.js';
import { handoffKey, type Handoff } from './handoff.js';

const inr = (v: number | Decimal) => `Rs ${Math.round(Number(v)).toLocaleString('en-IN')}`;

/* ------------------------------------------------------------------------------------------------
 * Bank -> challans: tax payments seen in a bank statement, set against the challans recorded in the
 * GST and TDS products. A debit that pays tax but matches no challan is either a challan nobody
 * recorded (so the return will miss the credit) or a payment that went somewhere unexpected.
 * --------------------------------------------------------------------------------------------- */

export type TaxPaymentKind = 'GST' | 'TDS' | 'INCOME_TAX';

/** Ledger names the bank classifier gives tax payments (DEFAULT_BANK_RULES). */
const LEDGER_KIND: Record<string, TaxPaymentKind> = { 'GST Payable': 'GST', 'TDS Payable': 'TDS', 'Income Tax': 'INCOME_TAX' };

export interface BankDebit {
  line: number;
  date: string;
  narration: string;
  debit: string | number;
  ledger: string | null;
}

export interface RecordedChallan {
  id: string;
  kind: TaxPaymentKind;
  date: string; // deposit date
  amount: number;
  /** CIN (TDS, income tax) or CPIN (GST), if known. */
  reference?: string | null;
}

export interface TaxPaymentMatch {
  line: number;
  date: string;
  narration: string;
  kind: TaxPaymentKind;
  amount: number;
  /** NOT_CHECKED: no challans of this kind are recorded in SynTax to match against. */
  status: 'MATCHED' | 'UNMATCHED' | 'NOT_CHECKED';
  challanId: string | null;
  how: 'REFERENCE' | 'AMOUNT_AND_DATE' | null;
}

const daysApart = (a: string, b: string) => Math.abs(Math.round((Date.parse(a) - Date.parse(b)) / 86_400_000));

/**
 * Pairs each tax debit with at most one challan: first by reference in the narration, then by the
 * same amount (within a rupee) deposited within five days. Each challan is used once.
 */
export function matchTaxPayments(lines: BankDebit[], challans: RecordedChallan[], checkedKinds: TaxPaymentKind[] = ['GST', 'TDS', 'INCOME_TAX']): TaxPaymentMatch[] {
  const used = new Set<string>();
  const out: TaxPaymentMatch[] = [];
  for (const l of lines) {
    const kind = l.ledger ? LEDGER_KIND[l.ledger] : undefined;
    const amount = Number(l.debit || 0);
    if (!kind || !(amount > 0)) continue;
    if (!checkedKinds.includes(kind)) {
      out.push({ line: l.line, date: l.date, narration: l.narration, kind, amount, status: 'NOT_CHECKED', challanId: null, how: null });
      continue;
    }
    const pool = challans.filter((c) => c.kind === kind && !used.has(c.id));
    const narr = l.narration.toUpperCase().replace(/\s+/g, '');
    let hit = pool.find((c) => c.reference && narr.includes(c.reference.toUpperCase().replace(/\s+/g, '')));
    let how: TaxPaymentMatch['how'] = hit ? 'REFERENCE' : null;
    if (!hit) {
      hit = pool
        .filter((c) => Math.abs(c.amount - amount) <= 1 && daysApart(c.date, l.date) <= 5)
        .sort((a, b) => daysApart(a.date, l.date) - daysApart(b.date, l.date))[0];
      if (hit) how = 'AMOUNT_AND_DATE';
    }
    if (hit) used.add(hit.id);
    out.push({ line: l.line, date: l.date, narration: l.narration, kind, amount, status: hit ? 'MATCHED' : 'UNMATCHED', challanId: hit?.id ?? null, how });
  }
  return out;
}

const KIND_SUITE = { GST: 'GST', TDS: 'TDS', INCOME_TAX: 'ITR' } as const;
const KIND_WORD = { GST: 'GST payment', TDS: 'TDS deposit', INCOME_TAX: 'Income-tax payment' } as const;
const KIND_HREF = { GST: '/gst/gstr3b', TDS: '/tds/challans', INCOME_TAX: '/itr' } as const;

export function bankChallanHandoffs(entityId: string, matches: TaxPaymentMatch[], now = new Date().toISOString()): Handoff[] {
  return matches
    .filter((m) => m.status === 'UNMATCHED')
    .map((m) => ({
      // Keyed on what the payment is, not its row number, so a re-exported statement is not raised twice.
      key: handoffKey('BANK_CHALLAN', entityId, `${m.date}|${m.amount}|${m.narration.replace(/\s+/g, ' ').trim().slice(0, 40)}`),
      kind: 'BANK_CHALLAN' as const,
      from: 'BANK' as const,
      to: KIND_SUITE[m.kind],
      entityId,
      period: m.date.slice(0, 7),
      title: `${KIND_WORD[m.kind]} of ${inr(m.amount)} on ${m.date} has no challan`,
      detail: `The bank statement shows "${m.narration.slice(0, 80)}". Record the challan so the return claims it, or note why it is not a ${KIND_WORD[m.kind].toLowerCase()}.`,
      amount: m.amount,
      href: KIND_HREF[m.kind],
      status: 'OPEN' as const,
      createdAt: now,
    }));
}

/* ------------------------------------------------------------------------------------------------
 * Billing -> GSTR-1: invoices raised in SynTax Billing that have not been sent to the GSTR-1 sales
 * register for their period (raised after the last send, or never sent).
 * --------------------------------------------------------------------------------------------- */

export interface BillingDocRef {
  id: string;
  docDate: string;
  docType: 'INV' | 'CRN' | 'DBN';
  taxableValue: number;
  status: 'ACTIVE' | 'CANCELLED';
  createdAt: string;
}

export interface Gstr1Send {
  period: string; // YYYY-MM
  at: string;
  superseded?: boolean;
}

export interface PendingPeriod {
  period: string;
  documents: number;
  taxableValue: number;
  lastSentAt: string | null;
}

export function billingNotInGstr1(docs: BillingDocRef[], sends: Gstr1Send[]): PendingPeriod[] {
  const lastSend = new Map<string, string>();
  for (const s of sends) {
    if (s.superseded) continue;
    const prev = lastSend.get(s.period);
    if (!prev || s.at > prev) lastSend.set(s.period, s.at);
  }
  const byPeriod = new Map<string, PendingPeriod>();
  for (const d of docs) {
    if (d.status !== 'ACTIVE') continue;
    const period = d.docDate.slice(0, 7);
    const sent = lastSend.get(period) ?? null;
    if (sent && d.createdAt <= sent) continue;
    const p = byPeriod.get(period) ?? { period, documents: 0, taxableValue: 0, lastSentAt: sent };
    p.documents += 1;
    p.taxableValue = new Decimal(p.taxableValue).add(new Decimal(d.taxableValue || 0).mul(d.docType === 'CRN' ? -1 : 1)).toNumber();
    byPeriod.set(period, p);
  }
  return [...byPeriod.values()].sort((a, b) => a.period.localeCompare(b.period));
}

export function billingHandoffs(entityId: string, pending: PendingPeriod[], now = new Date().toISOString()): Handoff[] {
  return pending.map((p) => ({
    key: handoffKey('BILLING_GSTR1', entityId, p.period),
    kind: 'BILLING_GSTR1' as const,
    from: 'BILLING' as const,
    to: 'GST' as const,
    entityId,
    period: p.period,
    title: `${p.documents} invoice${p.documents === 1 ? '' : 's'} from Billing not in GSTR-1 for ${p.period}`,
    detail: p.lastSentAt
      ? `Raised after the last send to GSTR-1 on ${p.lastSentAt.slice(0, 10)}. Taxable value ${inr(p.taxableValue)}. Send them again before filing.`
      : `Never sent to the GSTR-1 sales register. Taxable value ${inr(p.taxableValue)}.`,
    amount: p.taxableValue,
    href: '/billing',
    status: 'OPEN' as const,
    createdAt: now,
  }));
}
