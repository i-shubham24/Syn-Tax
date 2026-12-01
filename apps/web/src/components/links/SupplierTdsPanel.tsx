'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowUpRight } from 'lucide-react';
import { NATURE_LABEL, purchaseTdsHandoffs, tdsOnPurchases, type PaymentNature, type SupplierTdsFlag } from '@synextax/tax-engine';
import { useAuth } from '../../context/AuthContext';
import { useWorkspace } from '../../workspace/WorkspaceContext';
import { SAMPLE_PURCHASE_CHECK } from '../../workspace/sample-links';
import { Select } from '../ui/Select';

const inr = (v: number) => `₹${Math.round(v).toLocaleString('en-IN')}`;
const TAX_YEAR = '2026-27';

const STATUS: Record<SupplierTdsFlag['status'], { word: string; chip: string }> = {
  MISSING: { word: 'No TDS recorded', chip: 'bg-pos-ink text-pos-surface' },
  SHORT: { word: 'TDS short', chip: 'bg-sky/15 text-sky-deep dark:text-sky' },
  BELOW_THRESHOLD: { word: 'Below threshold', chip: 'bg-pos-muted text-pos-ink/60' },
  COVERED: { word: 'Covered', chip: 'bg-mint/25 text-[#147a3a] dark:text-mint' },
  NOT_REQUIRED: { word: 'Not required', chip: 'bg-pos-muted text-pos-ink/60' },
};
const BASIS: Record<SupplierTdsFlag['basis'], string> = { CONFIRMED: 'confirmed', SAC: 'from the SAC', KEYWORD: 'guessed from the text' };

/**
 * The purchase register read for TDS: suppliers whose bills look like contract work, rent,
 * professional or technical fees or commission, with the TDS module's record set against them.
 * Confirming a supplier's nature once stops the guessing for that client.
 */
export function SupplierTdsPanel() {
  const router = useRouter();
  const { authFetch } = useAuth();
  const { source, activeClient, snapshot, rescanHandoffs, replaceHandoffs } = useWorkspace();
  // Sample data opens on the sample client with purchases; live data needs a client chosen first.
  const entityId = activeClient?.entityId ?? (source === 'api' ? null : 'e-silk');
  const entity = snapshot.entities.find((e) => e.id === entityId);
  const [confirmed, setConfirmed] = useState<Record<string, PaymentNature | 'NONE'>>({});
  const [live, setLive] = useState<SupplierTdsFlag[] | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  // Live data: ask the API. Sample data: run the same check in the browser.
  useEffect(() => {
    if (source !== 'api' || !entityId) return;
    let cancelled = false;
    authFetch(`/api/v1/handoffs/supplier-tds?entityId=${entityId}&taxYear=${TAX_YEAR}`)
      .then((r) => (r.ok ? r.json() : { suppliers: [] }))
      .then((j) => !cancelled && setLive(j.suppliers ?? []))
      .catch(() => !cancelled && setLive([]));
    return () => {
      cancelled = true;
    };
  }, [source, entityId, authFetch]);

  const flags = useMemo(() => {
    if (source === 'api') return live ?? [];
    const input = entityId ? SAMPLE_PURCHASE_CHECK[entityId] : undefined;
    return input ? tdsOnPurchases({ deductor: { constitution: input.constitution }, lines: input.lines, recorded: input.recorded, confirmed }) : [];
  }, [source, live, entityId, confirmed]);

  const confirm = async (pan: string, nature: PaymentNature | 'NONE') => {
    setMessage(null);
    if (!entityId) return;
    if (source === 'api') {
      const res = await authFetch('/api/v1/handoffs/vendor-nature', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ entityId, vendorPan: pan, nature }) });
      if (!res.ok) return setMessage('Could not save the supplier’s nature.');
      await rescanHandoffs(entityId, TAX_YEAR);
      const j = await authFetch(`/api/v1/handoffs/supplier-tds?entityId=${entityId}&taxYear=${TAX_YEAR}`).then((r) => r.json());
      setLive(j.suppliers ?? []);
    } else {
      const next = { ...confirmed, [pan]: nature };
      setConfirmed(next);
      const input = SAMPLE_PURCHASE_CHECK[entityId];
      if (input) replaceHandoffs(entityId, 'GST_PURCHASE_TDS', purchaseTdsHandoffs(entityId, tdsOnPurchases({ deductor: { constitution: input.constitution }, lines: input.lines, recorded: input.recorded, confirmed: next })));
    }
    setMessage(nature === 'NONE' ? 'Marked as no TDS for this supplier.' : `Saved as ${NATURE_LABEL[nature].toLowerCase()} for this supplier.`);
  };

  const due = flags.filter((f) => f.status === 'MISSING' || f.status === 'SHORT');

  if (!entityId) {
    return (
      <section className="pos-card p-4 sm:p-5" aria-labelledby="supplier-tds-title">
        <h2 id="supplier-tds-title" className="text-[15px] font-semibold text-pos-ink">
          TDS on these purchases
        </h2>
        <p className="mt-2 text-[13px] text-pos-ink/60">Choose a client at the top of the page to check their purchase register for TDS.</p>
      </section>
    );
  }

  return (
    <section className="pos-card p-4 sm:p-5" aria-labelledby="supplier-tds-title">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="supplier-tds-title" className="text-[15px] font-semibold text-pos-ink">
            TDS on these purchases
          </h2>
          <p className="mt-0.5 max-w-2xl text-[12.5px] leading-[1.5] text-pos-ink/55">
            {entity?.legalName ?? 'This client'}, tax year {TAX_YEAR}. Bills that look like contract work, rent, professional or technical fees or commission, checked
            against section 393 thresholds and the TDS deductee register. Worked on the taxable value, without GST.
          </p>
        </div>
        {due.length > 0 && (
          <button
            onClick={() => router.push('/tds')}
            className="flex h-8 shrink-0 items-center gap-1 rounded-full bg-pos-ink px-3.5 text-[12.5px] font-medium text-pos-surface"
          >
            {due.length} in the TDS inbox <ArrowUpRight className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {message && (
        <p role="status" className="mt-3 text-[12.5px] text-pos-ink/70">
          {message}
        </p>
      )}

      {flags.length === 0 ? (
        <p className="mt-4 rounded-[12px] bg-pos-muted px-4 py-5 text-[13px] text-pos-ink/60">
          No bills in this client’s purchase register look like payments that need TDS this year.
        </p>
      ) : (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[600px] text-left text-[12px]">
            <thead>
              <tr>
                <th className="px-2 py-2 font-medium">Supplier</th>
                <th className="py-2 pr-2 font-medium">Nature</th>
                <th className="py-2 pr-2 text-right font-medium">Bills</th>
                <th className="py-2 pr-2 font-medium">Section</th>
                <th className="py-2 pr-2 text-right font-medium">TDS</th>
                <th className="py-2 font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-pos-line">
              {flags.map((f) => (
                <tr key={`${f.vendorPan}-${f.sectionCode}`} className="align-top">
                  <td className="py-2.5 pr-2">
                    <span className="block font-medium text-pos-ink">{f.vendorName}</span>
                    <span className="ident block font-mono text-[11px] text-pos-ink/50">{f.vendorGstin}</span>
                    {f.notes.map((n) => (
                      <span key={n} className="mt-1 block max-w-[220px] text-[11px] leading-[1.4] text-pos-ink/55">
                        {n}
                      </span>
                    ))}
                  </td>
                  <td className="py-2.5 pr-2">
                    <label className="sr-only" htmlFor={`nature-${f.vendorPan}-${f.sectionCode}`}>
                      Nature of payment to {f.vendorName}
                    </label>
                    <Select
                      id={`nature-${f.vendorPan}-${f.sectionCode}`}
                      value={f.markedNone ? 'NONE' : f.basis === 'CONFIRMED' ? f.nature : ''}
                      onChange={(e) => void confirm(f.vendorPan, e.target.value as PaymentNature | 'NONE')}
                      className="h-8 max-w-[150px] rounded-full border border-pos-line bg-pos-surface px-2 text-[11.5px] text-pos-ink outline-none focus:border-sky"
                    >
                      {f.basis !== 'CONFIRMED' && !f.markedNone && <option value="">{NATURE_LABEL[f.nature]} ({BASIS[f.basis]})</option>}
                      {(Object.keys(NATURE_LABEL) as PaymentNature[]).map((n) => (
                        <option key={n} value={n}>
                          {NATURE_LABEL[n]}
                        </option>
                      ))}
                      <option value="NONE">No TDS on this supplier</option>
                    </Select>
                  </td>
                  <td className="py-2.5 pr-2 text-right tabular-nums text-pos-ink whitespace-nowrap">
                    {inr(f.yearTotal)}
                    <span className="block text-[11px] text-pos-ink/50">
                      {f.billCount} bill{f.billCount === 1 ? '' : 's'}
                      {f.crossedOn ? `, crossed ${f.crossedOn.slice(8)}/${f.crossedOn.slice(5, 7)}` : ''}
                    </span>
                  </td>
                  <td className="py-2.5 pr-2 text-pos-ink/70 whitespace-nowrap">
                    {f.section}
                    <span className="block text-[11px] text-pos-ink/50">
                      code {f.sectionCode}, {f.rate}%
                    </span>
                  </td>
                  <td className="py-2.5 pr-2 text-right font-semibold tabular-nums text-pos-ink whitespace-nowrap">
                    {f.tdsExpected > 0 ? inr(f.tdsExpected) : '–'}
                    {f.recordedBase > 0 && <span className="block text-[11px] font-normal text-pos-ink/50">{inr(f.recordedBase)} rec.</span>}
                  </td>
                  <td className="py-2.5 whitespace-nowrap">
                    <span className={`inline-block rounded-full px-2 py-0.5 text-[11.5px] font-medium ${STATUS[f.status].chip}`}>{STATUS[f.status].word}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
