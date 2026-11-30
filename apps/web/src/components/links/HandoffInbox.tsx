'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowRight, ArrowUpRight, Check, Copy, X, Undo2 } from 'lucide-react';
import { SUITE_LABEL, type Suite } from '@synextax/tax-engine';
import { useWorkspace } from '../../workspace/WorkspaceContext';
import type { WorkspaceHandoff } from '../../workspace/types';

/** A plain message asking the client for what the item needs; copied, never sent from here. */
function clientMessage(h: WorkspaceHandoff, client: string): string | null {
  switch (h.kind) {
    case 'GST_PURCHASE_TDS':
      return `Dear ${client}, the bills from ${h.title.split(':')[0]} in ${h.period} look like payments that need TDS. Please confirm what they were for and whether TDS was deducted, and share the agreement if there is one.`;
    case 'GST_TURNOVER_ITR':
      return `Dear ${client}, for the ${h.period} return we are matching turnover with your GST returns. Please send the sales ledger for the year and any credit notes issued after March.`;
    case 'BANK_CHALLAN':
      return `Dear ${client}, your bank statement shows a tax payment we have no challan for: ${h.title.replace(' has no challan', '')}. Please send the challan receipt.`;
    case 'TDS_CREDIT_ITR':
      return null;
    default:
      return null;
  }
}

const rupee = (s: string) => s.replace(/Rs /g, '₹');
const inr = (v: number) => `₹${Math.round(v).toLocaleString('en-IN')}`;

/** What the rupee figure on each kind of item means. */
const AMOUNT_LABEL: Record<WorkspaceHandoff['kind'], string> = {
  GST_PURCHASE_TDS: 'TDS at stake',
  TDS_CREDIT_ITR: 'Credit to claim',
  GST_TURNOVER_ITR: 'Turnover',
  BILLING_GSTR1: 'Taxable value',
  BANK_CHALLAN: 'Bank debit',
  SIGN_REQUEST: 'Amount',
  DOC_REQUEST: 'Amount',
};

/**
 * Inbox of work other products have handed to this one (or, with no `to`, to every product).
 * Each item opens where the work is done; marking it done or dismissing it (with a reason) is
 * kept on the item so the next person sees what happened.
 */
export function HandoffInbox({
  to,
  entityId,
  title = 'Handed over from other products',
  empty = 'Nothing handed over right now.',
  limit = 6,
}: {
  to?: Suite;
  entityId?: string;
  title?: string;
  empty?: string;
  limit?: number;
}) {
  const router = useRouter();
  const { snapshot, setActiveClient, resolveHandoff } = useWorkspace();
  const [tab, setTab] = useState<'open' | 'closed'>('open');
  const [showAll, setShowAll] = useState(false);
  const [dismissing, setDismissing] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  const names = useMemo(() => new Map(snapshot.entities.map((e) => [e.id, e.legalName])), [snapshot.entities]);
  const scoped = snapshot.handoffs.filter((h) => (!to || h.to === to) && (!entityId || h.entityId === entityId));
  const open = scoped.filter((h) => h.status === 'OPEN' || h.status === 'ACCEPTED');
  const closed = scoped.filter((h) => h.status === 'DONE' || h.status === 'DISMISSED');
  const list = tab === 'open' ? open : closed;
  const shown = showAll ? list : list.slice(0, limit);
  // Only tax owed or credit to claim counts as at stake; turnover and taxable values do not.
  const atStake = open.reduce((s, h) => s + (h.kind === 'GST_PURCHASE_TDS' || h.kind === 'TDS_CREDIT_ITR' || h.kind === 'BANK_CHALLAN' ? h.amount : 0), 0);

  const act = async (h: WorkspaceHandoff, status: 'DONE' | 'DISMISSED' | 'OPEN', note?: string) => {
    setError(null);
    const err = await resolveHandoff(h.key, status, note);
    if (err) setError(err);
    else {
      setDismissing(null);
      setReason('');
    }
  };

  return (
    <section className="pos-card p-4 sm:p-5" aria-labelledby={`handoffs-${to ?? 'all'}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id={`handoffs-${to ?? 'all'}`} className="text-[15px] font-semibold text-pos-ink">
            {title}
          </h2>
          <p className="mt-0.5 text-[12.5px] text-pos-ink/55">
            {open.length === 0
              ? 'Found by checking one product’s records against another’s, for the same client.'
              : `${open.length} open${atStake > 0 ? `, ${inr(atStake)} at stake` : ''}. Found by checking one product’s records against another’s.`}
          </p>
        </div>
        <div className="flex items-center rounded-full bg-pos-muted p-1" role="group" aria-label="Show">
          {(
            [
              ['open', `Open ${open.length}`],
              ['closed', `Done ${closed.length}`],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              aria-pressed={tab === id}
              onClick={() => setTab(id)}
              className={`h-7 rounded-full px-3 text-[12px] font-medium transition-colors ${tab === id ? 'bg-pos-ink text-pos-surface' : 'text-pos-ink/60 hover:text-pos-ink'}`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <p role="alert" className="mt-3 rounded-[10px] bg-pos-muted px-3 py-2 text-[12.5px] text-pos-ink">
          {error}
        </p>
      )}

      {shown.length === 0 ? (
        <p className="mt-4 rounded-[12px] bg-pos-muted px-4 py-5 text-[13px] text-pos-ink/60">{tab === 'open' ? empty : 'Nothing closed yet.'}</p>
      ) : (
        <ul className="mt-3 divide-y divide-pos-line">
          {shown.map((h) => (
            <li key={h.key} className="py-3">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-1.5 text-[11.5px] font-medium text-pos-ink/55">
                    <span className="rounded-full bg-sky/15 px-2 py-0.5 text-sky-deep dark:text-sky">{SUITE_LABEL[h.from]}</span>
                    <ArrowRight className="h-3 w-3" aria-label="to" />
                    <span className="rounded-full bg-mint/25 px-2 py-0.5 text-[#147a3a] dark:text-mint">{SUITE_LABEL[h.to]}</span>
                    <span className="truncate">{h.entityName ?? names.get(h.entityId) ?? 'Client'}</span>
                    <span className="text-pos-ink/40">{h.period}</span>
                  </p>
                  <p className="mt-1.5 text-[13.5px] font-semibold leading-snug text-pos-ink">{rupee(h.title)}</p>
                  <p className="mt-0.5 text-[12.5px] leading-[1.5] text-pos-ink/60">{rupee(h.detail)}</p>
                  {h.note && (h.status === 'DONE' || h.status === 'DISMISSED') && (
                    <p className="mt-1 text-[12px] text-pos-ink/50">
                      {h.status === 'DISMISSED' ? 'Dismissed' : 'Done'}: {h.note}
                    </p>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-3 sm:flex-col sm:items-end sm:gap-1">
                  <p className="text-right">
                    <span className="block text-[15px] font-semibold tabular-nums text-pos-ink">{inr(h.amount)}</span>
                    <span className="block text-[11px] text-pos-ink/50">{AMOUNT_LABEL[h.kind]}</span>
                  </p>
                </div>
              </div>

              {tab === 'open' ? (
                dismissing === h.key ? (
                  <form
                    className="mt-2 flex flex-col gap-2 sm:flex-row"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void act(h, 'DISMISSED', reason);
                    }}
                  >
                    <label className="sr-only" htmlFor={`reason-${h.key}`}>
                      Why is this being dismissed?
                    </label>
                    <input
                      id={`reason-${h.key}`}
                      autoFocus
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                      maxLength={500}
                      placeholder="Why? For example: transporter gave the declaration"
                      className="h-9 min-w-0 flex-1 rounded-full border border-pos-line bg-pos-surface px-3.5 text-[12.5px] text-pos-ink outline-none focus:border-sky"
                    />
                    <div className="flex gap-2">
                      <button type="submit" className="h-9 rounded-full bg-pos-ink px-4 text-[12.5px] font-medium text-pos-surface">
                        Dismiss
                      </button>
                      <button type="button" onClick={() => setDismissing(null)} className="h-9 rounded-full px-3 text-[12.5px] text-pos-ink/60 hover:text-pos-ink">
                        Cancel
                      </button>
                    </div>
                  </form>
                ) : (
                  <div className="mt-2 flex flex-wrap gap-2">
                    <button
                      onClick={() => {
                        const e = snapshot.entities.find((x) => x.id === h.entityId);
                        if (e) setActiveClient({ entityId: e.id, gstin: e.gstins[0]?.gstin, tan: e.tans[0]?.tan });
                        router.push(h.href);
                      }}
                      className="flex h-8 items-center gap-1 rounded-full bg-pos-ink px-3.5 text-[12.5px] font-medium text-pos-surface"
                    >
                      Open in {SUITE_LABEL[h.to]} <ArrowUpRight className="h-3.5 w-3.5" />
                    </button>
                    <button onClick={() => void act(h, 'DONE')} className="flex h-8 items-center gap-1 rounded-full bg-mint px-3.5 text-[12.5px] font-medium text-[#141416]">
                      <Check className="h-3.5 w-3.5" /> Mark done
                    </button>
                    {clientMessage(h, h.entityName ?? names.get(h.entityId) ?? 'client') && (
                      <button
                        onClick={() => {
                          void navigator.clipboard?.writeText(clientMessage(h, h.entityName ?? names.get(h.entityId) ?? 'client')!);
                          setCopied(h.key);
                          setTimeout(() => setCopied((k) => (k === h.key ? null : k)), 2000);
                        }}
                        className="flex h-8 items-center gap-1 rounded-full px-3 text-[12.5px] font-medium text-pos-ink/60 hover:text-pos-ink"
                      >
                        <Copy className="h-3.5 w-3.5" /> {copied === h.key ? 'Copied' : 'Copy message for client'}
                      </button>
                    )}
                    <button onClick={() => setDismissing(h.key)} className="flex h-8 items-center gap-1 rounded-full px-3 text-[12.5px] font-medium text-pos-ink/60 hover:text-pos-ink">
                      <X className="h-3.5 w-3.5" /> Dismiss
                    </button>
                  </div>
                )
              ) : (
                <button onClick={() => void act(h, 'OPEN')} className="mt-2 flex h-8 items-center gap-1 rounded-full px-3 text-[12.5px] font-medium text-pos-ink/60 hover:text-pos-ink">
                  <Undo2 className="h-3.5 w-3.5" /> Reopen
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {list.length > limit && (
        <button onClick={() => setShowAll((v) => !v)} className="mt-2 text-[12.5px] font-medium text-pos-ink underline decoration-pos-ink/30 underline-offset-4 hover:decoration-pos-ink">
          {showAll ? 'Show fewer' : `Show all ${list.length}`}
        </button>
      )}
    </section>
  );
}
