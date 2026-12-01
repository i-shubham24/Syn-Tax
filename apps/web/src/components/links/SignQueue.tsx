'use client';

import { useMemo } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowUpRight } from 'lucide-react';
import { useWorkspace } from '../../workspace/WorkspaceContext';
import { todayIst } from '../../workspace/selectors';
import type { Obligation } from '../../workspace/types';

const LABEL: Partial<Record<Obligation, { name: string; product: string; href: string }>> = {
  GSTR1: { name: 'GSTR-1', product: 'GST', href: '/gst/gstr1' },
  GSTR3B: { name: 'GSTR-3B', product: 'GST', href: '/gst/gstr3b' },
  TDS_RETURN: { name: 'TDS statement', product: 'TDS', href: '/tds/fvu' },
};

const daysUntil = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

/**
 * Everything waiting for a partner's DSC, from GST and TDS in one list: returns a client has
 * approved and statements ready to sign. Each row names the signer's certificate and warns when it
 * expires within a week, before the return can be signed in time.
 */
export function SignQueue() {
  const router = useRouter();
  const { snapshot, setActiveClient } = useWorkspace();
  const today = todayIst();
  const rows = useMemo(
    () =>
      snapshot.filings
        .filter((c) => c.state === 'CLIENT_APPROVED' && LABEL[c.obligation])
        .flatMap((c) => {
          // A filing whose client is not in the snapshot (a stale or partial load) is skipped, not fatal.
          const e = snapshot.entities.find((x) => x.id === c.entityId);
          if (!e) return [];
          const dsc = [...(e.dscs ?? [])].sort((a, b) => b.validTo.localeCompare(a.validTo))[0];
          return [{ c, e, dsc, left: dsc ? daysUntil(today, dsc.validTo) : null }];
        }),
    [snapshot, today],
  );

  return (
    <section className="pos-card p-4 sm:p-5" aria-labelledby="sign-queue-title">
      <h2 id="sign-queue-title" className="text-[15px] font-semibold text-pos-ink">
        Waiting for a signature
      </h2>
      <p className="mt-0.5 text-[12.5px] text-pos-ink/55">Client-approved returns from GST and TDS, with the certificate that will sign each one.</p>
      {rows.length === 0 ? (
        <p className="mt-4 rounded-[12px] bg-pos-muted px-4 py-5 text-[13px] text-pos-ink/60">Nothing is waiting for a signature.</p>
      ) : (
        <ul className="mt-3 divide-y divide-pos-line">
          {rows.map(({ c, e, dsc, left }) => {
            const l = LABEL[c.obligation]!;
            const warn = left === null || left < 7;
            return (
              <li key={`${c.entityId}-${c.obligation}`} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="text-[13.5px] font-semibold text-pos-ink">
                    {l.name} {c.periodLabel}, {e.legalName}
                  </p>
                  <p className={`mt-0.5 text-[12px] ${warn ? 'font-medium text-pos-ink' : 'text-pos-ink/55'}`}>
                    {dsc
                      ? `${dsc.holder}, certificate valid to ${dsc.validTo}${left !== null && left < 0 ? ', expired' : left !== null && left < 7 ? `, expires in ${left} day${left === 1 ? '' : 's'}` : ''}`
                      : 'No DSC recorded for this client. Add one in Sign before this can be signed.'}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <span className="rounded-full bg-sky/15 px-2 py-0.5 text-[11.5px] font-medium text-sky-deep dark:text-sky">{l.product}</span>
                  <button
                    onClick={() => {
                      setActiveClient({ entityId: e.id, gstin: e.gstins[0]?.gstin, tan: e.tans[0]?.tan });
                      router.push(l.href);
                    }}
                    className="flex h-8 items-center gap-1 rounded-full bg-pos-ink px-3.5 text-[12.5px] font-medium text-pos-surface"
                  >
                    Open to sign <ArrowUpRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
