/**
 * The month being worked on, and how the sample firm keeps up with the calendar.
 *
 * GST work in any month is on the previous month's returns, so the default period is last month
 * (Indian time). The sample firm was written for the October 2026 returns; every date in it is
 * moved forward by the months since then, so a demo never shows a practice that is weeks behind.
 */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** The period the sample firm was written for. */
export const SAMPLE_ANCHOR = '2026-10';

const istNow = (now: Date) => new Date(now.getTime() + 5.5 * 3_600_000);
const toIndex = (period: string) => Number(period.slice(0, 4)) * 12 + Number(period.slice(5, 7)) - 1;
const fromIndex = (i: number) => `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`;

/** Last month in Indian time, as YYYY-MM: the GST returns being prepared now. */
export function lastMonthIst(now = new Date()): string {
  const t = istNow(now);
  return fromIndex(t.getUTCFullYear() * 12 + t.getUTCMonth() - 1);
}

/** Months the sample firm has moved forward since it was written; never negative. */
export function sampleShift(now = new Date()): number {
  return Math.max(0, toIndex(lastMonthIst(now)) - toIndex(SAMPLE_ANCHOR));
}

/** Adds months to YYYY-MM, YYYY-MM-DD or an ISO date-time, keeping the day within the new month. */
export function addMonths(iso: string, months: number): string {
  if (!months) return iso;
  const period = fromIndex(toIndex(iso.slice(0, 7)) + months);
  if (iso.length === 7) return period;
  const last = new Date(Date.UTC(Number(period.slice(0, 4)), Number(period.slice(5, 7)), 0)).getUTCDate();
  const day = String(Math.min(Number(iso.slice(8, 10)), last)).padStart(2, '0');
  return `${period}-${day}${iso.slice(10)}`;
}

/** A sample-firm date moved forward to today's calendar. */
export const sampleDate = (iso: string, now = new Date()) => addMonths(iso, sampleShift(now));

/** "Oct 2026" for 2026-10. */
export const monthLabel = (period: string) => `${MONTHS[Number(period.slice(5, 7)) - 1]} ${period.slice(0, 4)}`;

/** Short month name ("Dec") for YYYY-MM or a date. */
export const monthShort = (iso: string) => MONTHS[Number(iso.slice(5, 7)) - 1];

/** The TDS quarter (1 to 4) and tax year (by its starting year) that contain a month. */
export function quarterOf(period: string): { taxYear: number; quarter: 1 | 2 | 3 | 4 } {
  const y = Number(period.slice(0, 4));
  const m = Number(period.slice(5, 7));
  return { taxYear: m >= 4 ? y : y - 1, quarter: (m >= 4 && m <= 6 ? 1 : m >= 7 && m <= 9 ? 2 : m >= 10 ? 3 : 4) as 1 | 2 | 3 | 4 };
}

/** Moves a quarter by n quarters (negative goes back). */
export function addQuarters(q: { taxYear: number; quarter: number }, n: number): { taxYear: number; quarter: 1 | 2 | 3 | 4 } {
  const i = q.taxYear * 4 + (q.quarter - 1) + n;
  return { taxYear: Math.floor(i / 4), quarter: ((i % 4) + 1) as 1 | 2 | 3 | 4 };
}

/** "2026-27" for a tax or financial year starting in 2026. */
export const yearLabel = (startYear: number) => `${startYear}-${String((startYear + 1) % 100).padStart(2, '0')}`;

/** "Q3 TY 2026-27" (2025 Act) or "Q3 FY 2023-24" (1961 Act). */
export const quarterLabel = (q: { taxYear: number; quarter: number }, kind: 'TY' | 'FY' = 'TY') => `Q${q.quarter} ${kind} ${yearLabel(q.taxYear)}`;
