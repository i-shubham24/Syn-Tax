'use client';

import { useEffect, useMemo, useState } from 'react';
import { bankChallanHandoffs, matchTaxPayments, taxYearOf, type BankDebit, type RecordedChallan, type TaxPaymentKind } from '@synextax/tax-engine';
import { useAuth } from '../../context/AuthContext';
import { useWorkspace } from '../../workspace/WorkspaceContext';
import { sampleDate } from '../../lib/periods';

const inr = (v: number) => `₹${Math.round(v).toLocaleString('en-IN')}`;
const KIND = { GST: 'GST', TDS: 'TDS', INCOME_TAX: 'Income tax' } as const;

/** Sample firm's recorded TDS challans, so the check has something to match in the demo. */
const SAMPLE_CHALLANS: RecordedChallan[] = [
  { id: 'sc-1', kind: 'TDS', date: sampleDate('2026-10-07'), amount: 62_400, reference: null },
  { id: 'sc-2', kind: 'TDS', date: sampleDate('2026-09-07'), amount: 58_900, reference: null },
  { id: 'sc-3', kind: 'GST', date: sampleDate('2026-10-19'), amount: 1_48_920, reference: null },
];

/**
 * Tax payments found in the statement, set against the challans recorded in SynTax for this client.
 * Unmatched ones can be handed to the product that owns the tax, so the credit is not lost.
 */
export function TaxPaymentsPanel({ lines }: { lines: BankDebit[] }) {
  const { authFetch } = useAuth();
  const { source, activeClient, snapshot, replaceHandoffs, rescanHandoffs } = useWorkspace();
  // A statement belongs to one client; nothing is matched or handed over until that client is chosen.
  const entityId = activeClient?.entityId ?? null;
  const clientName = snapshot.entities.find((e) => e.id === entityId)?.legalName;
  const [challans, setChallans] = useState<RecordedChallan[]>(source === 'api' ? [] : SAMPLE_CHALLANS);
  // Kinds of payment SynTax holds challans for; the rest are shown as not checked.
  const [checked, setChecked] = useState<TaxPaymentKind[]>(source === 'api' ? [] : ['GST', 'TDS', 'INCOME_TAX']);
  const [sent, setSent] = useState<string | null>(null);
  const dates = lines.map((l) => l.date).filter(Boolean).sort();
  const from = dates[0];
  const to = dates[dates.length - 1];

  useEffect(() => {
    if (source !== 'api' || !entityId || !from || !to) return;
    authFetch(`/api/v1/handoffs/challans?entityId=${entityId}&from=${from}&to=${to}`)
      .then((r) => (r.ok ? r.json() : { challans: [], checked: [] }))
      .then((j) => {
        setChallans(j.challans ?? []);
        setChecked(j.checked ?? []);
      })
      .catch(() => setChallans([]));
  }, [source, entityId, from, to, authFetch]);

  const matches = useMemo(() => matchTaxPayments(lines, challans, checked), [lines, challans, checked]);
  const unmatched = matches.filter((m) => m.status === 'UNMATCHED');
  if (matches.length === 0) return null;
  if (!entityId) {
    return (
      <section className="pos-card p-4 sm:p-5" aria-labelledby="tax-payments-title">
        <h2 id="tax-payments-title" className="text-[15px] font-semibold text-pos-ink">
          Tax payments in this statement
        </h2>
        <p className="mt-2 text-[13px] text-pos-ink/60">
          {matches.length} tax payment{matches.length === 1 ? '' : 's'} found. Choose the client this statement belongs to at the top of the page to match them with recorded challans.
        </p>
      </section>
    );
  }

  const handOver = async () => {
    if (source === 'api') {
      const res = await authFetch('/api/v1/handoffs/bank', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entityId, unmatched: unmatched.map(({ line, date, narration, kind, amount }) => ({ line, date, narration: narration.slice(0, 300), kind, amount })) }),
      });
      if (!res.ok) return setSent('Could not hand them over. Nothing was changed.');
      await rescanHandoffs(entityId, taxYearOf(from));
    } else {
      replaceHandoffs(entityId, 'BANK_CHALLAN', bankChallanHandoffs(entityId, unmatched));
    }
    const where = [...new Set(unmatched.map((m) => ({ GST: 'GST', TDS: 'TDS', INCOME_TAX: 'income tax' })[m.kind]))].join(' and ');
    setSent(`${unmatched.length} handed over to the ${where} inbox${where.includes(' and ') ? 'es' : ''}.`);
  };

  return (
    <section className="pos-card p-4 sm:p-5" aria-labelledby="tax-payments-title">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="tax-payments-title" className="text-[15px] font-semibold text-pos-ink">
            Tax payments in this statement
          </h2>
          <p className="mt-0.5 text-[12.5px] text-pos-ink/55">
            {clientName}: {matches.filter((m) => m.status === 'MATCHED').length} of {matches.filter((m) => m.status !== 'NOT_CHECKED').length} match a challan recorded in SynTax by reference, or by amount within five days.
            {matches.some((m) => m.status === 'NOT_CHECKED') ? ' Payments of a kind this client has nothing recorded for (no filed GSTR-3B, TDS challan or saved return) are shown as not checked.' : ''}
          </p>
        </div>
        {unmatched.length > 0 && !sent && (
          <button onClick={() => void handOver()} className="h-8 rounded-full bg-pos-ink px-3.5 text-[12.5px] font-medium text-pos-surface">
            Hand {unmatched.length} unmatched over
          </button>
        )}
      </div>
      {sent && (
        <p role="status" className="mt-2 text-[12.5px] text-pos-ink/70">
          {sent}
        </p>
      )}
      <ul className="mt-3 divide-y divide-pos-line text-[12.5px]">
        {matches.map((m) => (
          <li key={m.line} className="flex items-center gap-3 py-2">
            <span className={`w-[86px] shrink-0 rounded-full px-2 py-0.5 text-center text-[11.5px] font-medium ${m.status === 'MATCHED' ? 'bg-mint/25 text-[#147a3a] dark:text-mint' : m.status === 'NOT_CHECKED' ? 'bg-pos-muted text-pos-ink/60' : 'bg-pos-ink text-pos-surface'}`}>
              {m.status === 'MATCHED' ? 'Matched' : m.status === 'NOT_CHECKED' ? 'Not checked' : 'No challan'}
            </span>
            <span className="w-[86px] shrink-0 tabular-nums text-pos-ink/60">{m.date}</span>
            <span className="w-[72px] shrink-0 text-pos-ink/70">{KIND[m.kind]}</span>
            <span className="min-w-0 flex-1 truncate text-pos-ink/60">{m.narration}</span>
            <span className="shrink-0 font-semibold tabular-nums text-pos-ink">{inr(m.amount)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
