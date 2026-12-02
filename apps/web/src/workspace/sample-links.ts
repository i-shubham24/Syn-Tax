/**
 * The sample firm's handoffs between products, worked out by the same tax-engine checks the API
 * runs on live data (packages/tax-engine/src/links). The bills, deductions and turnover below are
 * sample records; the findings are whatever the checks make of them.
 */
import {
  calculateGstinChecksum,
  crossClientTdsCredits,
  gstTurnoverVsItr,
  purchaseTdsHandoffs,
  sortHandoffs,
  tdsCreditHandoffs,
  tdsOnPurchases,
  turnoverHandoffs,
  billingHandoffs,
  billingNotInGstr1,
  type Handoff,
  type PurchaseLine,
  type RecordedDeduction,
} from '@synextax/tax-engine';
import { addMonths, quarterOf, SAMPLE_ANCHOR, sampleDate, sampleShift, yearLabel } from '../lib/periods';

const gstin = (state: string, pan: string) => {
  const base = `${state}${pan}1Z`;
  return base + calculateGstinChecksum(base);
};
// Every date below was written for the October 2026 sample and moves forward with the calendar.
const at = (d: string) => sampleDate(d);
const TY_NOW = quarterOf(addMonths(SAMPLE_ANCHOR, sampleShift())).taxYear;
const TY = yearLabel(TY_NOW);
const LAST_TY = yearLabel(TY_NOW - 1);
// Raised a little before now, however early in the month it is.
const AT = new Date(Math.min(Date.parse(at('2026-11-19T09:00:00+05:30')), Date.now() - 3_600_000)).toISOString();

let n = 0;
const bill = (vendorPan: string, vendorName: string, hsnSac: string | null, taxableValue: number, invoiceDate: string, description = ''): PurchaseLine => ({
  id: `sp-${++n}`,
  vendorGstin: gstin('03', vendorPan),
  vendorName,
  invoiceNo: `S/${n}`,
  invoiceDate,
  docType: 'INV',
  taxableValue,
  hsnSac,
  description,
});

// Amritsar Silk Mills: shed repairs, godown rent, freight from a firm client, IT consulting.
const SILK: PurchaseLine[] = [
  bill('AAFCR5512K', 'Ranjit Builders Pvt Ltd', '995421', 45_000, at('2026-06-12')),
  bill('AAFCR5512K', 'Ranjit Builders Pvt Ltd', '995421', 85_000, at('2026-09-03')),
  ...['04', '05', '06', '07', '08', '09', '10'].map((m) => bill('AKLPK4471M', 'Kapoor Estates', '997212', 75_000, `2026-${m}-01`, 'Godown rent')),
  bill('AAGFG3302L', 'Golden Temple Roadways', '996511', 1_10_000, at('2026-07-21')),
  bill('AAGFG3302L', 'Golden Temple Roadways', '996511', 1_30_000, at('2026-10-14')),
  bill('AAKFS7788Q', 'Sharma Tech Consultants LLP', '998313', 60_000, at('2026-08-30')),
];
const SILK_RECORDED = [
  // Rent deducted for April to August only; consultant fully covered.
  ...['04', '05', '06', '07', '08'].map(() => ({ pan: 'AKLPK4471M', sectionCode: '1009', amountPaid: 75_000, taxYear: TY })),
  { pan: 'AAKFS7788Q', sectionCode: '1027', amountPaid: 60_000, taxYear: TY },
];
const silkFlags = tdsOnPurchases({ deductor: { constitution: 'PRIVATE_LIMITED' }, lines: SILK, recorded: SILK_RECORDED });

// Majha Agro Exports: loading labour, read from the description (no SAC on the bills).
const AGRO: PurchaseLine[] = [
  bill('ABKPS9910R', 'Sukhdev Singh', null, 40_000, at('2026-05-10'), 'Loading labour contract, paddy season'),
  bill('ABKPS9910R', 'Sukhdev Singh', null, 40_000, at('2026-09-25'), 'Loading labour contract, paddy season'),
  bill('ABKPS9910R', 'Sukhdev Singh', null, 40_000, at('2026-10-20'), 'Loading labour contract, paddy season'),
];
const agroFlags = tdsOnPurchases({ deductor: { constitution: 'PRIVATE_LIMITED' }, lines: AGRO });

// TDS that firm clients deducted on other firm clients this tax year.
const credits = crossClientTdsCredits(
  [
    { deductorEntityId: 'e-agro', deductorName: 'Majha Agro Exports Pvt Ltd', deducteePan: 'AAGFG3302L', sectionCode: '1024', amountPaid: 3_60_000, tdsDeducted: 7_200, taxYear: TY },
    { deductorEntityId: 'e-lawrence', deductorName: 'Lawrence Road Pharma', deducteePan: 'AAGFG3302L', sectionCode: '1024', amountPaid: 1_80_000, tdsDeducted: 3_600, taxYear: TY },
    { deductorEntityId: 'e-batala', deductorName: 'Batala Castings Pvt Ltd', deducteePan: 'AAHFT3321L', sectionCode: '1006', amountPaid: 2_40_000, tdsDeducted: 4_800, taxYear: TY },
  ],
  [
    { id: 'e-roadways', pan: 'AAGFG3302L' },
    { id: 'e-tarn', pan: 'AAHFT3321L' },
  ],
);

// Last year's GST turnover against the return, for two proprietors.
const fyMonths = (gst: string, perMonth: number[]) =>
  perMonth.map((v, i) => {
    const m = ((i + 3) % 12) + 1;
    return { gstin: gst, period: `${i < 9 ? TY_NOW - 1 : TY_NOW}-${String(m).padStart(2, '0')}`, outwardValue: v };
  });
const majha = gstTurnoverVsItr({
  taxYear: LAST_TY,
  months: fyMonths(gstin('03', 'ABZPM2231K'), [9, 8, 7, 6, 11, 21, 28, 31, 22, 16, 14, 13].map((l) => l * 1_00_000)),
  itrTurnover: 1_71_00_000,
});
const hall = gstTurnoverVsItr({ taxYear: LAST_TY, months: fyMonths(gstin('03', 'AJWPS0098F'), [7, 7, 6, 8, 9, 9, 10, 9, 8, 7, 6, 6].map((l) => l * 1_00_000 + 20_000)) });

// Lawrence Road Pharma raises invoices in SynTax Billing; three came after October's send to GSTR-1.
const pharmaPending = billingNotInGstr1(
  [
    { id: 'b1', docDate: at('2026-10-04'), docType: 'INV', taxableValue: 2_10_000, status: 'ACTIVE', createdAt: at('2026-10-04T11:00:00+05:30') },
    { id: 'b2', docDate: at('2026-10-29'), docType: 'INV', taxableValue: 86_500, status: 'ACTIVE', createdAt: at('2026-10-29T16:20:00+05:30') },
    { id: 'b3', docDate: at('2026-10-30'), docType: 'INV', taxableValue: 41_200, status: 'ACTIVE', createdAt: at('2026-10-30T12:05:00+05:30') },
    { id: 'b4', docDate: at('2026-10-31'), docType: 'CRN', taxableValue: 6_000, status: 'ACTIVE', createdAt: at('2026-10-31T18:40:00+05:30') },
  ],
  [{ period: at('2026-10'), at: at('2026-10-28T19:00:00+05:30') }],
);

export const SAMPLE_HANDOFFS: Handoff[] = sortHandoffs([
  ...billingHandoffs('e-lawrence', pharmaPending, AT),
  ...purchaseTdsHandoffs('e-silk', silkFlags, AT),
  ...purchaseTdsHandoffs('e-agro', agroFlags, AT),
  ...tdsCreditHandoffs(credits, AT),
  ...turnoverHandoffs('e-majha', majha, AT),
  ...turnoverHandoffs('e-hall', hall, AT),
]);

/** Inputs behind the GST-to-TDS items, so the purchase screen can re-run the check after a supplier's nature is confirmed. */
export const SAMPLE_PURCHASE_CHECK: Record<string, { constitution: string; lines: PurchaseLine[]; recorded: RecordedDeduction[] }> = {
  'e-silk': { constitution: 'PRIVATE_LIMITED', lines: SILK, recorded: SILK_RECORDED },
  'e-agro': { constitution: 'PRIVATE_LIMITED', lines: AGRO, recorded: [] },
};
