'use client';

import { useMemo } from 'react';
import { useRouter } from 'next/navigation';
import { gstDueDate } from '@synextax/tax-engine';
import { useWorkspace } from '../../workspace/WorkspaceContext';
import type { FilingState, Obligation } from '../../workspace/types';
import { HandoffInbox } from '../links/HandoffInbox';
import { FilingLadder, type LadderRow } from './FilingLadder';

const inr = (v: number) =>
  v >= 1_00_00_000 ? `₹${(v / 1_00_00_000).toFixed(2)} Cr` : v >= 1_00_000 ? `₹${(v / 1_00_000).toFixed(1)} L` : `₹${Math.round(v).toLocaleString('en-IN')}`;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dayMonth = (iso: string) => `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]}`;
const monthName = (period: string) => `${MONTHS[Number(period.slice(5, 7)) - 1]} ${period.slice(0, 4)}`;

function Stat({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone: 'ink' | 'sky' | 'mint' | 'plain' }) {
  const cls = {
    ink: 'bg-pos-ink text-pos-surface',
    sky: 'bg-sky text-white dark:text-[#141416]',
    mint: 'bg-mint text-[#141416]',
    plain: 'bg-pos-surface text-pos-ink ring-1 ring-inset ring-pos-line',
  }[tone];
  return (
    <div className={`flex min-h-[112px] flex-col rounded-[14px] p-4 ${cls}`}>
      <span className="text-[12.5px] font-medium">{label}</span>
      <span className="mt-auto text-[28px] font-semibold leading-none tracking-[-0.03em] tabular-nums">{value}</span>
      {sub && <span className="mt-1.5 text-[11.5px] opacity-75">{sub}</span>}
    </div>
  );
}

function useRows(obligations: Obligation[], filter: (e: { gstins: unknown[]; tans: unknown[] }) => boolean) {
  const { snapshot } = useWorkspace();
  return useMemo(() => {
    const rows: Array<LadderRow & { gstin?: string; tan?: string }> = [];
    for (const e of snapshot.entities.filter(filter)) {
      const cells = obligations.map((o) => (snapshot.filings.find((c) => c.entityId === e.id && c.obligation === o)?.state ?? null) as FilingState | null);
      if (cells.every((c) => c === null)) continue;
      rows.push({ entityId: e.id, name: e.legalName, sub: e.gstins[0]?.gstin ?? e.tans[0]?.tan, cells, atStake: e.pendingMismatch, gstin: e.gstins[0]?.gstin, tan: e.tans[0]?.tan });
    }
    return rows;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snapshot, obligations.join()]);
}

/** Top of the GST product: this month's ladder for every GSTIN client, money at stake, and handoffs. */
export function GstHome() {
  const router = useRouter();
  const { snapshot, setActiveClient } = useWorkspace();
  const period = snapshot.activePeriod;
  const rows = useRows(['GSTR1', 'IMS_2B', 'GSTR3B'], (e) => e.gstins.length > 0);
  const sample = snapshot.entities.find((e) => e.gstins.length)?.gstins[0];
  const due = (t: 'GSTR1' | 'GSTR3B') => (sample ? dayMonth(gstDueDate(t, period, 'MONTHLY', sample.stateCode)) : undefined);
  const imsOpen = snapshot.ims.filter((i) => i.action === 'NONE').length;
  const atStake = snapshot.entities.reduce((s, e) => s + e.pendingMismatch, 0);
  const credit = snapshot.entities.reduce((s, e) => s + e.itcReconciled, 0);
  const notFiled = rows.filter((r) => r.cells[2] && r.cells[2] !== 'FILED' && r.cells[2] !== 'NA').length;
  // IMS actions for a month must be taken by the 14th of the next month, before 2B is generated.
  const imsDue = `14 ${MONTHS[Number(period.slice(5)) % 12]}`;

  return (
    <div className="space-y-4">
      <div>
        <p className="text-[13px] text-pos-ink/55">GST, returns for {monthName(period)}</p>
        <h1 className="mt-1 text-[clamp(24px,2.2vw,30px)] font-semibold tracking-[-0.03em] text-pos-ink">GST</h1>
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="GSTR-3B not filed" value={String(notFiled)} sub={`of ${rows.length} clients, due ${due('GSTR3B') ?? '20th'}`} tone="ink" />
        <Stat label="IMS actions pending" value={String(imsOpen)} sub={`act by ${imsDue}, before 2B is generated`} tone="sky" />
        <Stat label="Credit at risk" value={inr(atStake)} sub="in 2B mismatches" tone="plain" />
        <Stat label="Credit matched" value={inr(credit)} sub="this period" tone="mint" />
      </div>
      <FilingLadder
        id="gst-ladder"
        title={`${monthName(period)}, client by client`}
        note="Left to right in the order the work is done. Click a step to open it for that client."
        steps={[
          { id: 'gstr1', label: 'GSTR-1', due: due('GSTR1') },
          { id: 'ims', label: 'IMS and 2B', due: imsDue },
          { id: 'gstr3b', label: 'GSTR-3B', due: due('GSTR3B') },
        ]}
        rows={rows}
        stakeLabel="Credit at risk"
        onOpen={(r, s) => {
          const row = r as LadderRow & { gstin?: string };
          setActiveClient({ entityId: r.entityId, gstin: row.gstin });
          router.push(s.id === 'gstr1' ? '/gst/gstr1' : s.id === 'ims' ? '/gst/recon-2b' : '/gst/gstr3b');
        }}
      />
      <HandoffInbox to="GST" title="Handed to GST" empty="No other product has handed anything to GST." limit={3} />
    </div>
  );
}

/** Top of the TDS product: this quarter's ladder for every TAN client, and what GST handed over. */
export function TdsHome() {
  const router = useRouter();
  const { snapshot, setActiveClient } = useWorkspace();
  const rows = useRows(['TDS_CHALLAN', 'TDS_RETURN'], (e) => e.tans.length > 0);
  const open = snapshot.handoffs.filter((h) => h.to === 'TDS' && h.status === 'OPEN' && h.kind === 'GST_PURCHASE_TDS');
  const fromGst = open.reduce((s, h) => s + h.amount, 0);
  const defaults = snapshot.filedStatements.reduce((s, f) => s + f.openDefaults, 0);
  const depositsDue = rows.filter((r) => r.cells[0] && r.cells[0] !== 'FILED' && r.cells[0] !== 'NA').length;
  const statementsDue = rows.filter((r) => r.cells[1] && r.cells[1] !== 'FILED' && r.cells[1] !== 'NA').length;

  return (
    <div className="space-y-4">
      <div>
        <p className="text-[13px] text-pos-ink/55">TDS, tax year 2026-27 on the Income-tax Act, 2025</p>
        <h1 className="mt-1 text-[clamp(24px,2.2vw,30px)] font-semibold tracking-[-0.03em] text-pos-ink">TDS</h1>
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Deposits not made" value={String(depositsDue)} sub={`of ${rows.length} deductors, due on the 7th`} tone="ink" />
        <Stat label="Statements to file" value={String(statementsDue)} sub="this quarter, Form 138 / 140 / 144" tone="sky" />
        <Stat label="Flagged from GST purchases" value={inr(fromGst)} sub={`${open.length} supplier${open.length === 1 ? '' : 's'} to check`} tone="plain" />
        <Stat label="Open TRACES defaults" value={inr(defaults)} sub="on statements already filed" tone="mint" />
      </div>
      <FilingLadder
        id="tds-ladder"
        title={`${monthName(snapshot.activePeriod)} deposit and this quarter’s statement`}
        note="Deposit by the 7th of the next month; statements by the last day of the month after the quarter."
        steps={[
          { id: 'challan', label: 'Deposit (281N)' },
          { id: 'statement', label: 'Quarterly statement' },
        ]}
        rows={rows.map((r) => ({ ...r, sub: (r as LadderRow & { tan?: string }).tan, atStake: undefined }))}
        onOpen={(r, s) => {
          const row = r as LadderRow & { tan?: string };
          setActiveClient({ entityId: r.entityId, tan: row.tan });
          router.push(s.id === 'challan' ? '/tds/challans' : '/tds/fvu');
        }}
      />
      <HandoffInbox to="TDS" title="Handed to TDS" empty="Nothing from GST or the bank is waiting for a TDS check." limit={3} />
    </div>
  );
}
