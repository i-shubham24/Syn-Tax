import { test } from 'node:test';
import assert from 'node:assert/strict';
import { guessNature, tdsOnPurchases, purchaseTdsHandoffs, codeFor, type PurchaseLine } from './tdsOnPurchases.js';
import { crossClientTdsCredits, tdsCreditHandoffs, gstTurnoverVsItr, turnoverHandoffs } from './itrLinks.js';
import { panFromGstin, taxYearOf, sortHandoffs } from './handoff.js';

const line = (o: Partial<PurchaseLine> & Pick<PurchaseLine, 'id' | 'vendorGstin' | 'taxableValue' | 'invoiceDate'>): PurchaseLine => ({
  vendorName: 'Supplier',
  invoiceNo: o.id,
  docType: 'INV',
  ...o,
});

test('helpers: tax year, PAN inside a GSTIN', () => {
  assert.equal(taxYearOf('2026-04-01'), '2026-27');
  assert.equal(taxYearOf('2027-03-31'), '2026-27');
  assert.equal(taxYearOf('2026-03-31'), '2025-26');
  assert.equal(panFromGstin('03AABCS1429B1Z2'), 'AABCS1429B');
  assert.equal(panFromGstin('bad'), '');
});

test('guessNature: SAC beats keywords, goods are left out, rent needs the whole word', () => {
  assert.deepEqual(guessNature({ hsnSac: '997212', description: 'Office rent' })?.nature, 'RENT_BUILDING');
  assert.equal(guessNature({ hsnSac: '998313', description: '' })?.nature, 'PROFESSIONAL');
  assert.equal(guessNature({ hsnSac: '998331', description: '' })?.nature, 'TECHNICAL');
  assert.equal(guessNature({ hsnSac: '996511', description: '' })?.note?.includes('ten or fewer'), true);
  assert.equal(guessNature({ hsnSac: '5208', description: 'labour contract' }), null);
  assert.equal(guessNature({ hsnSac: null, description: 'Current account charges', vendorName: 'Bank' }), null);
  assert.equal(guessNature({ hsnSac: '', description: '', vendorName: 'Golden Temple Roadways' })?.nature, 'CONTRACTOR');
  assert.equal(guessNature({ hsnSac: '', description: 'Shop rent for October', vendorName: 'Kapoor Estates' })?.basis, 'KEYWORD');
});

test('contractor code turns on the payee: individual or HUF 1023 at 1%, others 1024 at 2%', () => {
  assert.equal(codeFor('CONTRACTOR', 'ABCPK1234L'), '1023');
  assert.equal(codeFor('CONTRACTOR', 'ABCHK1234L'), '1023');
  assert.equal(codeFor('CONTRACTOR', 'AABCK1234L'), '1024');
});

test('contractor: a single bill above Rs 30,000 crosses; TDS on the taxable value, not GST', () => {
  const flags = tdsOnPurchases({
    deductor: { constitution: 'PRIVATE_LIMITED' },
    lines: [line({ id: 'a', vendorGstin: '03AAFCR5512K1Z9', vendorName: 'Ranjit Builders', hsnSac: '995421', taxableValue: 45000, invoiceDate: '2026-06-10' })],
  });
  assert.equal(flags.length, 1);
  assert.equal(flags[0].sectionCode, '1024');
  assert.equal(flags[0].status, 'MISSING');
  assert.equal(flags[0].crossedOn, '2026-06-10');
  assert.equal(flags[0].tdsExpected, 900); // 2% of 45,000
});

test('contractor: small bills cross when the year passes Rs 1 lakh, and TDS then covers the whole year', () => {
  const bills = [30000, 30000, 30000, 20000].map((v, i) => line({ id: `b${i}`, vendorGstin: '03ABCPK1234L1Z5', vendorName: 'Kuldeep Repairs', hsnSac: '998719', taxableValue: v, invoiceDate: `2026-0${5 + i}-15` }));
  const [f] = tdsOnPurchases({ deductor: { constitution: 'LLP' }, lines: bills });
  assert.equal(f.crossedOn, '2026-08-15');
  assert.equal(f.yearTotal, 110000);
  assert.equal(f.rate, 1);
  assert.equal(f.tdsExpected, 1100);
});

test('rent: monthly Rs 50,000 threshold; below it nothing is raised', () => {
  const under = tdsOnPurchases({ deductor: { constitution: 'PRIVATE_LIMITED' }, lines: [line({ id: 'r', vendorGstin: '03AAKFK2290D1Z1', hsnSac: '997212', taxableValue: 45000, invoiceDate: '2026-07-01' })] });
  assert.equal(under[0].status, 'BELOW_THRESHOLD');
  assert.equal(purchaseTdsHandoffs('e1', under).length, 0);
  const over = tdsOnPurchases({ deductor: { constitution: 'PRIVATE_LIMITED' }, lines: [line({ id: 'r', vendorGstin: '03AAKFK2290D1Z1', hsnSac: '997212', taxableValue: 60000, invoiceDate: '2026-07-01' })] });
  assert.equal(over[0].status, 'MISSING');
  assert.equal(over[0].tdsExpected, 6000);
});

test('recorded deductions: covered, short, and a confirmed "no TDS" supplier', () => {
  const lines = [line({ id: 'p', vendorGstin: '03AAAFS7788Q1Z3', vendorName: 'Sharma & Co', hsnSac: '998221', taxableValue: 80000, invoiceDate: '2026-09-01' })];
  const covered = tdsOnPurchases({ deductor: { constitution: 'PRIVATE_LIMITED' }, lines, recorded: [{ pan: 'AAAFS7788Q', sectionCode: '1027', amountPaid: 80000, taxYear: '2026-27' }] });
  assert.equal(covered[0].status, 'COVERED');
  assert.equal(covered[0].tdsExpected, 0);
  const short = tdsOnPurchases({ deductor: { constitution: 'PRIVATE_LIMITED' }, lines, recorded: [{ pan: 'AAAFS7788Q', sectionCode: '1027', amountPaid: 50000, taxYear: '2026-27' }] });
  assert.equal(short[0].status, 'SHORT');
  assert.equal(short[0].tdsExpected, 3000); // 10% of the 30,000 not yet covered
  const none = tdsOnPurchases({ deductor: { constitution: 'PRIVATE_LIMITED' }, lines, confirmed: { AAAFS7788Q: 'NONE' } });
  assert.equal(none[0].status, 'NOT_REQUIRED');
  assert.equal(none[0].markedNone, true);
  assert.equal(purchaseTdsHandoffs('e', none).length, 0);
});

test('a proprietor below the audit limit is not required to deduct; unknown limit adds a note', () => {
  const lines = [line({ id: 'p', vendorGstin: '03AAAFS7788Q1Z3', hsnSac: '998221', taxableValue: 80000, invoiceDate: '2026-09-01' })];
  assert.equal(tdsOnPurchases({ deductor: { constitution: 'PROPRIETORSHIP', turnoverAboveAuditLimit: false }, lines })[0].status, 'NOT_REQUIRED');
  const unknown = tdsOnPurchases({ deductor: { constitution: 'PROPRIETORSHIP' }, lines })[0];
  assert.equal(unknown.status, 'MISSING');
  assert.ok(unknown.notes.some((n) => n.includes('Rs 1 crore')));
});

test('credit notes reduce the year total', () => {
  const [f] = tdsOnPurchases({
    deductor: { constitution: 'PRIVATE_LIMITED' },
    lines: [
      line({ id: 'i', vendorGstin: '03AAAFS7788Q1Z3', hsnSac: '998221', taxableValue: 60000, invoiceDate: '2026-09-01' }),
      line({ id: 'c', vendorGstin: '03AAAFS7788Q1Z3', hsnSac: '998221', taxableValue: 20000, invoiceDate: '2026-09-20', docType: 'CRN' }),
    ],
  });
  assert.equal(f.yearTotal, 40000);
  assert.equal(f.status, 'BELOW_THRESHOLD');
});

test('handoffs carry a stable key and open the deductee register', () => {
  const flags = tdsOnPurchases({ deductor: { constitution: 'PRIVATE_LIMITED' }, lines: [line({ id: 'a', vendorGstin: '03AAFCR5512K1Z9', vendorName: 'Ranjit Builders', hsnSac: '995421', taxableValue: 45000, invoiceDate: '2026-06-10' })] });
  const [h] = purchaseTdsHandoffs('ent-1', flags, '2026-11-29T00:00:00Z');
  assert.equal(h.key, 'GST_PURCHASE_TDS|ent-1|AAFCR5512K|1024|2026-27');
  assert.equal(h.to, 'TDS');
  assert.ok(h.href.startsWith('/tds/deductees?pan=AAFCR5512K'));
  assert.ok(!h.title.includes('—'));
});

test('cross-client TDS credit: only when the deductee PAN is another client of the firm', () => {
  const credits = crossClientTdsCredits(
    [
      { deductorEntityId: 'silk', deductorName: 'Amritsar Silk Mills', deducteePan: 'AAKFR2290D', sectionCode: '1024', amountPaid: 400000, tdsDeducted: 8000, taxYear: '2026-27' },
      { deductorEntityId: 'silk', deductorName: 'Amritsar Silk Mills', deducteePan: 'AAKFR2290D', sectionCode: '1009', amountPaid: 120000, tdsDeducted: 12000, taxYear: '2026-27' },
      { deductorEntityId: 'silk', deductorName: 'Amritsar Silk Mills', deducteePan: 'ZZZPZ9999Z', sectionCode: '1024', amountPaid: 50000, tdsDeducted: 1000, taxYear: '2026-27' },
    ],
    [{ id: 'silk', pan: 'AABCA1234F' }, { id: 'ranjit', pan: 'AAKFR2290D' }],
  );
  assert.equal(credits.length, 1);
  assert.equal(credits[0].entityId, 'ranjit');
  assert.equal(credits[0].tdsDeducted, 20000);
  assert.deepEqual(credits[0].codes, ['1024', '1009']);
  const [h] = tdsCreditHandoffs(credits);
  assert.equal(h.to, 'ITR');
  assert.equal(h.amount, 20000);
});

test('GST turnover vs return: all GSTINs, own-branch supplies out, tolerance, missing months', () => {
  const months = [];
  for (let i = 0; i < 12; i++) {
    const y = i < 9 ? 2026 : 2027;
    const m = ((i + 3) % 12) + 1;
    const period = `${y}-${String(m).padStart(2, '0')}`;
    months.push({ gstin: '03AABCA1234F1Z1', period, outwardValue: 1000000, ownBranchValue: i === 0 ? 200000 : 0 });
    months.push({ gstin: '06AABCA1234F1Z7', period, outwardValue: 250000 });
  }
  const none = gstTurnoverVsItr({ taxYear: '2026-27', months });
  assert.equal(none.gstTurnover, 14800000);
  assert.equal(none.verdict, 'NO_RETURN_YET');
  assert.equal(turnoverHandoffs('e', none)[0].title, 'GST turnover for 2026-27: Rs 1,48,00,000');
  assert.equal(gstTurnoverVsItr({ taxYear: '2026-27', months, itrTurnover: 14850000 }).verdict, 'MATCHES');
  const gap = gstTurnoverVsItr({ taxYear: '2026-27', months, itrTurnover: 13800000 });
  assert.equal(gap.verdict, 'EXPLAIN');
  assert.equal(gap.difference, -1000000);
  assert.equal(turnoverHandoffs('e', gap)[0].amount, 1000000);
  assert.equal(gstTurnoverVsItr({ taxYear: '2026-27', months: months.slice(0, 10) }).verdict, 'MISSING_MONTHS');
});

test('sortHandoffs: open first, then by rupees', () => {
  const base = { kind: 'DOC_REQUEST' as const, from: 'DESK' as const, to: 'DESK' as const, entityId: 'e', period: 'p', title: '', detail: '', href: '/', createdAt: '' };
  const s = sortHandoffs([
    { ...base, key: 'a', amount: 10, status: 'DONE' },
    { ...base, key: 'b', amount: 5, status: 'OPEN' },
    { ...base, key: 'c', amount: 50, status: 'OPEN' },
  ]);
  assert.deepEqual(s.map((h) => h.key), ['c', 'b', 'a']);
});

import { matchTaxPayments, bankChallanHandoffs, billingNotInGstr1, billingHandoffs } from './bankAndBilling.js';

test('bank to challans: reference first, then amount within a rupee and five days; each challan once', () => {
  const lines = [
    { line: 1, date: '2026-10-07', narration: 'CBDT ITNS 281 CIN 0510308071026 00042', debit: '62400', ledger: 'TDS Payable' },
    { line: 2, date: '2026-10-19', narration: 'GSTN CPIN 26100300012345', debit: '148920.00', ledger: 'GST Payable' },
    { line: 3, date: '2026-10-20', narration: 'GST PMT-06', debit: '148920.40', ledger: 'GST Payable' },
    { line: 4, date: '2026-10-22', narration: 'NEFT to supplier', debit: '5000', ledger: 'Purchases' },
    { line: 5, date: '2026-11-07', narration: 'TDS deposit', debit: '33000', ledger: 'TDS Payable' },
  ];
  const challans = [
    { id: 't1', kind: 'TDS' as const, date: '2026-10-06', amount: 62400, reference: '0510308 07102600042' },
    { id: 'g1', kind: 'GST' as const, date: '2026-10-19', amount: 148920, reference: null },
  ];
  const m = matchTaxPayments(lines, challans);
  assert.equal(m.length, 4); // the supplier payment is not a tax line
  assert.deepEqual(m.map((x) => [x.line, x.status, x.how]), [
    [1, 'MATCHED', 'REFERENCE'],
    [2, 'MATCHED', 'AMOUNT_AND_DATE'],
    [3, 'UNMATCHED', null], // g1 already used by line 2
    [5, 'UNMATCHED', null],
  ]);
  const h = bankChallanHandoffs('e1', m);
  assert.equal(h.length, 2);
  assert.equal(h[1].to, 'TDS');
  assert.ok(h[1].title.includes('Rs 33,000'));
});

test('billing to GSTR-1: only active documents raised after the last send for their period', () => {
  const docs = [
    { id: 'a', docDate: '2026-10-03', docType: 'INV' as const, taxableValue: 100000, status: 'ACTIVE' as const, createdAt: '2026-10-03T10:00:00Z' },
    { id: 'b', docDate: '2026-10-28', docType: 'INV' as const, taxableValue: 50000, status: 'ACTIVE' as const, createdAt: '2026-10-28T10:00:00Z' },
    { id: 'c', docDate: '2026-10-29', docType: 'CRN' as const, taxableValue: 10000, status: 'ACTIVE' as const, createdAt: '2026-10-29T10:00:00Z' },
    { id: 'd', docDate: '2026-10-30', docType: 'INV' as const, taxableValue: 9999, status: 'CANCELLED' as const, createdAt: '2026-10-30T10:00:00Z' },
    { id: 'e', docDate: '2026-11-02', docType: 'INV' as const, taxableValue: 20000, status: 'ACTIVE' as const, createdAt: '2026-11-02T10:00:00Z' },
  ];
  const pending = billingNotInGstr1(docs, [{ period: '2026-10', at: '2026-10-25T00:00:00Z' }, { period: '2026-10', at: '2026-10-31T00:00:00Z', superseded: true }]);
  assert.deepEqual(pending.map((p) => [p.period, p.documents, p.taxableValue]), [
    ['2026-10', 2, 40000],
    ['2026-11', 1, 20000],
  ]);
  const h = billingHandoffs('e1', pending);
  assert.equal(h[0].to, 'GST');
  assert.ok(h[1].detail.startsWith('Never sent'));
});

test('contractor: only the bill above Rs 30,000 when the year stays under Rs 1 lakh', () => {
  const [f] = tdsOnPurchases({
    deductor: { constitution: 'PRIVATE_LIMITED' },
    lines: [35000, 20000, 20000].map((v, i) => line({ id: `s${i}`, vendorGstin: '03AAFCR5512K1Z9', hsnSac: '995421', taxableValue: v, invoiceDate: `2026-0${5 + i}-10` })),
  });
  assert.equal(f.yearTotal, 75000);
  assert.equal(f.tdsBase, 35000);
  assert.equal(f.tdsExpected, 700);
});

test('contractor: a credit note bringing the year under Rs 1 lakh with no bill above Rs 30,000 clears it', () => {
  const lines = [28000, 28000, 28000, 28000].map((v, i) => line({ id: `c${i}`, vendorGstin: '03AAFCR5512K1Z9', hsnSac: '995421', taxableValue: v, invoiceDate: `2026-0${5 + i}-10` }));
  lines.push(line({ id: 'cn', vendorGstin: '03AAFCR5512K1Z9', hsnSac: '995421', taxableValue: 28000, invoiceDate: '2026-09-20', docType: 'CRN' }));
  const [f] = tdsOnPurchases({ deductor: { constitution: 'PRIVATE_LIMITED' }, lines });
  assert.equal(f.status, 'BELOW_THRESHOLD');
  assert.equal(f.tdsExpected, 0);
});

test('rent: only months above Rs 50,000, so one month of arrears does not pull in the year', () => {
  const lines = ['04', '05', '06'].map((m) => line({ id: `r${m}`, vendorGstin: '03AKLPK4471M1Z5', hsnSac: '997212', taxableValue: 40000, invoiceDate: `2026-${m}-01` }));
  lines.push(line({ id: 'arrears', vendorGstin: '03AKLPK4471M1Z5', hsnSac: '997212', taxableValue: 30000, invoiceDate: '2026-06-15' }));
  const [f] = tdsOnPurchases({ deductor: { constitution: 'PRIVATE_LIMITED' }, lines });
  assert.equal(f.tdsBase, 70000); // June only: 40,000 + 30,000
  assert.equal(f.tdsExpected, 7000);
});

test('an individual below the audit limit still owes TDS on rent, and on contract work above Rs 50 lakh', () => {
  const rent = tdsOnPurchases({ deductor: { constitution: 'PROPRIETORSHIP', turnoverAboveAuditLimit: false }, lines: [line({ id: 'r', vendorGstin: '03AKLPK4471M1Z5', hsnSac: '997212', taxableValue: 60000, invoiceDate: '2026-07-01' })] });
  assert.equal(rent[0].status, 'MISSING');
  const big = tdsOnPurchases({ deductor: { constitution: 'PROPRIETORSHIP', turnoverAboveAuditLimit: false }, lines: [line({ id: 'b', vendorGstin: '03AAFCR5512K1Z9', hsnSac: '995421', taxableValue: 60_00_000, invoiceDate: '2026-07-01' })] });
  assert.equal(big[0].status, 'MISSING');
});

test('GST turnover: a second GSTIN with missing months makes the total incomplete', () => {
  const full = Array.from({ length: 12 }, (_, i) => ({ gstin: '03AABCA1234F1Z1', period: `${i < 9 ? 2026 : 2027}-${String(((i + 3) % 12) + 1).padStart(2, '0')}`, outwardValue: 100000 }));
  const partial = full.slice(0, 3).map((m) => ({ ...m, gstin: '06AABCA1234F1Z7' }));
  const c = gstTurnoverVsItr({ taxYear: '2026-27', months: [...full, ...partial] });
  assert.equal(c.verdict, 'MISSING_MONTHS');
  assert.equal(c.monthsFound, 3);
  assert.ok(turnoverHandoffs('e', c)[0].title.endsWith('is incomplete'));
});

test('bank: kinds with no recorded challans are not checked, so they are not raised', () => {
  const m = matchTaxPayments([{ line: 1, date: '2026-10-19', narration: 'GSTN CPIN', debit: '1000', ledger: 'GST Payable' }], [], ['TDS']);
  assert.equal(m[0].status, 'NOT_CHECKED');
  assert.equal(bankChallanHandoffs('e', m).length, 0);
});
