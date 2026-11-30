/**
 * Work that one SynTax product hands to another for the same client.
 *
 * SynTax keeps one client list, so a fact found in one product (a contractor bill in the GST
 * purchase register, TDS credit in Form 26AS, the year's GST turnover) can be checked where it
 * matters in another product (the TDS deductee register, the income-tax return) without anyone
 * re-typing it. Each such check becomes a handoff: an item in the receiving product's inbox that a
 * person accepts, acts on or dismisses. Nothing is filed or changed automatically.
 */

export type Suite = 'GST' | 'TDS' | 'ITR' | 'SIGN' | 'DESK' | 'BILLING' | 'BANK';

export type HandoffKind =
  /** A purchase bill that may need TDS under section 393 of the Income-tax Act, 2025. */
  | 'GST_PURCHASE_TDS'
  /** TDS or TCS credit on the client (Form 26AS / Form 168) to carry into the return. */
  | 'TDS_CREDIT_ITR'
  /** GST turnover for the year to compare with, or carry into, the return. */
  | 'GST_TURNOVER_ITR'
  /** Sales invoices raised in Billing that are not yet in GSTR-1. */
  | 'BILLING_GSTR1'
  /** A bank debit that looks like a tax payment but matches no recorded challan. */
  | 'BANK_CHALLAN'
  /** A return or statement waiting for the partner's DSC. */
  | 'SIGN_REQUEST'
  /** Something the client must send before work can continue. */
  | 'DOC_REQUEST';

export type HandoffStatus = 'OPEN' | 'ACCEPTED' | 'DONE' | 'DISMISSED';

export interface Handoff {
  /** Stable across re-scans, so the same finding is never raised twice: kind|entity|source. */
  key: string;
  kind: HandoffKind;
  from: Suite;
  to: Suite;
  entityId: string;
  /** Tax year or return period the finding belongs to, e.g. "2026-27" or "2026-10". */
  period: string;
  title: string;
  detail: string;
  /** Rupees the finding is about (tax at stake, credit to claim, difference). */
  amount: number;
  /** Where the receiving product opens it. */
  href: string;
  status: HandoffStatus;
  createdAt: string;
}

export const SUITE_LABEL: Record<Suite, string> = {
  GST: 'GST',
  TDS: 'TDS',
  ITR: 'Income tax',
  SIGN: 'Sign',
  DESK: 'Desk',
  BILLING: 'Billing',
  BANK: 'Bank',
};

export const handoffKey = (kind: HandoffKind, entityId: string, source: string) => `${kind}|${entityId}|${source}`;

/** Indian tax year (April to March) a date falls in, as "2026-27". */
export function taxYearOf(isoDate: string): string {
  const [y, m] = isoDate.split('-').map(Number);
  const start = m >= 4 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

/** PAN inside a GSTIN (characters 3 to 12), or '' when the GSTIN is malformed. */
export function panFromGstin(gstin: string): string {
  const pan = (gstin || '').toUpperCase().slice(2, 12);
  return /^[A-Z]{5}\d{4}[A-Z]$/.test(pan) ? pan : '';
}

/** Open first, then by rupees at stake. */
export function sortHandoffs(list: Handoff[]): Handoff[] {
  const rank: Record<HandoffStatus, number> = { OPEN: 0, ACCEPTED: 1, DONE: 2, DISMISSED: 3 };
  return [...list].sort((a, b) => rank[a.status] - rank[b.status] || b.amount - a.amount);
}
