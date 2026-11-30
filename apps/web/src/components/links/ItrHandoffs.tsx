'use client';

import { useState } from 'react';
import { Check } from 'lucide-react';
import { ITR_ENGINE_AY } from '@synextax/tax-engine';
import { useWorkspace } from '../../workspace/WorkspaceContext';

/** The computation is for one assessment year; its facts come from the financial year before it. */
const FY = (() => {
  const start = Number(ITR_ENGINE_AY.slice(0, 4)) - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
})();

const inr = (v: number) => `₹${Math.round(v).toLocaleString('en-IN')}`;
const rupee = (s: string) => s.replace(/Rs /g, '₹');
const num = (v: string | undefined) => Number((v || '0').replace(/[^0-9.]/g, '')) || 0;

/**
 * Facts the other products found for this return: TDS that another client of the firm deducted on
 * this one, and the year's GST turnover. Each can be put into the computation with one click; the
 * figures stay editable and nothing is filed.
 */
export function ItrHandoffs({ values, onApply }: { values: Record<string, string>; onApply: (patch: Record<string, string>) => void }) {
  const { snapshot, activeClient, setActiveClient, resolveHandoff } = useWorkspace();
  const [applied, setApplied] = useState<Record<string, string>>({});
  const scoped = snapshot.handoffs.filter((h) => h.to === 'ITR' && (h.status === 'OPEN' || h.status === 'ACCEPTED') && (!activeClient || h.entityId === activeClient.entityId));
  // Only facts for the year this computation covers; later years wait for their own return.
  const items = scoped.filter((h) => h.period === FY);
  const later = scoped.length - items.length;
  const names = new Map(snapshot.entities.map((e) => [e.id, e.legalName]));
  if (scoped.length === 0) return null;

  const apply = async (key: string, kind: string, amount: number) => {
    if (kind === 'TDS_CREDIT_ITR') {
      onApply({ 'taxesPaid.tds': String(num(values['taxesPaid.tds']) + amount) });
      setApplied((a) => ({ ...a, [key]: `Added ${inr(amount)} to TDS.` }));
    } else {
      // Keep what is already entered as digital turnover; the rest of the GST figure goes to other turnover.
      const digital = num(values['business.digitalTurnover']);
      onApply({ 'business.otherTurnover': String(Math.max(0, amount - digital)) });
      setApplied((a) => ({ ...a, [key]: digital > 0 ? `Other turnover set to the GST figure less ${inr(digital)} already entered as digital.` : 'Put into other turnover. Move receipts by bank or UPI to digital turnover.' }));
    }
    await resolveHandoff(key, 'ACCEPTED');
  };

  return (
    <section className="rounded-[14px] border border-pos-line bg-pos-surface p-4" aria-labelledby="itr-handoffs-title">
      <h2 id="itr-handoffs-title" className="text-[14px] font-semibold text-pos-ink">
        From GST and TDS
      </h2>
      <p className="mt-0.5 text-[12.5px] text-pos-ink/55">Found in this firm’s other records for {activeClient ? names.get(activeClient.entityId) : 'your clients'}.</p>
      <ul className="mt-3 space-y-2.5">
        {items.map((h) => (
          <li key={h.key} className="rounded-[12px] bg-pos-muted p-3">
            {!activeClient && <p className="text-[11.5px] font-medium text-pos-ink/55">{names.get(h.entityId)}</p>}
            <p className="text-[13px] font-semibold text-pos-ink">{rupee(h.title)}</p>
            <p className="mt-0.5 text-[12px] leading-[1.5] text-pos-ink/60">{rupee(h.detail)}</p>
            {!activeClient ? (
              /* Figures go into the return on screen, so the client has to be chosen first. */
              <button
                onClick={() => {
                  const e = snapshot.entities.find((x) => x.id === h.entityId);
                  if (e) setActiveClient({ entityId: e.id, gstin: e.gstins[0]?.gstin, tan: e.tans[0]?.tan });
                }}
                className="mt-2 h-8 rounded-full border border-pos-line px-3.5 text-[12px] font-medium text-pos-ink hover:bg-pos-surface"
              >
                Work on {names.get(h.entityId)}
              </button>
            ) : applied[h.key] || h.status === 'ACCEPTED' ? (
              <p className="mt-2 flex items-center gap-1.5 text-[12px] font-medium text-[#147a3a] dark:text-mint">
                <Check className="h-3.5 w-3.5" /> {applied[h.key] ?? 'Already used in this return. Mark it done in the inbox once the return is filed.'}
              </p>
            ) : (
              h.kind !== 'GST_TURNOVER_ITR' || (!h.title.startsWith('Turnover differs') && !h.title.endsWith('is incomplete')) ? (
                <button
                  onClick={() => void apply(h.key, h.kind, h.amount)}
                  className="mt-2 h-8 rounded-full bg-pos-ink px-3.5 text-[12px] font-medium text-pos-surface"
                >
                  {h.kind === 'TDS_CREDIT_ITR' ? `Add ${inr(h.amount)} to TDS` : `Use ${inr(h.amount)} as turnover`}
                </button>
              ) : (
                <p className="mt-2 text-[12px] text-pos-ink/55">
                  {h.title.endsWith('is incomplete') ? 'Record the missing months of GSTR-3B first.' : 'Explain the difference in the working papers, or correct the turnover above.'}
                </p>
              )
            )}
          </li>
        ))}
      </ul>
      {later > 0 && (
        <p className="mt-3 text-[12px] text-pos-ink/55">
          {later} more for tax year {Number(FY.slice(0, 4)) + 1}-{String((Number(FY.slice(0, 4)) + 2) % 100).padStart(2, '0')} wait in the income-tax inbox until that year’s return is prepared.
        </p>
      )}
    </section>
  );
}
