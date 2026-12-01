'use client';

import { useMemo, useState } from 'react';
import { SUITE_LABEL } from '@synextax/tax-engine';
import { useWorkspace } from '../../workspace/WorkspaceContext';
import { STATE_LABEL, OBLIGATIONS } from '../../workspace/selectors';
import { TilePixels } from '../ui/Workspace';
import { Select } from '../ui/Select';

interface TimelineEvent {
  at: string;
  product: string;
  text: string;
  sub?: string;
}

const when = (iso: string) => {
  const d = new Date(iso);
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
};

/**
 * Top of Desk: the firm's client list in numbers, and one client's history across every product
 * on a single timeline (returns, handoffs between products, alerts, certificates).
 */
export function DeskHome() {
  const { snapshot, activeClient, setActiveClient } = useWorkspace();
  const [picked, setPicked] = useState<string>(activeClient?.entityId ?? snapshot.entities[0]?.id ?? '');
  const entity = snapshot.entities.find((e) => e.id === picked);
  const openAll = snapshot.handoffs.filter((h) => h.status === 'OPEN').length;

  const events = useMemo<TimelineEvent[]>(() => {
    if (!entity) return [];
    const out: TimelineEvent[] = [];
    for (const c of snapshot.filings.filter((f) => f.entityId === entity.id && f.state !== 'NA' && !f.notStarted)) {
      const label = OBLIGATIONS.find((o) => o.id === c.obligation)?.label ?? c.obligation;
      out.push({ at: c.updatedAt, product: c.obligation.startsWith('TDS') ? 'TDS' : 'GST', text: `${label} ${c.periodLabel}: ${STATE_LABEL[c.state].toLowerCase()}` });
    }
    for (const h of snapshot.handoffs.filter((x) => x.entityId === entity.id)) {
      out.push({ at: h.createdAt, product: `${SUITE_LABEL[h.from]} to ${SUITE_LABEL[h.to]}`, text: h.title, sub: h.status === 'OPEN' ? 'Open' : h.status === 'DISMISSED' ? `Dismissed${h.note ? `: ${h.note}` : ''}` : h.status === 'DONE' ? 'Done' : 'Accepted' });
    }
    for (const n of snapshot.notifications.filter((x) => x.entityId === entity.id)) {
      out.push({ at: n.at, product: 'Alert', text: n.title, sub: n.body });
    }
    for (const d of entity.dscs) {
      out.push({ at: `${d.validTo}T00:00:00+05:30`, product: 'Sign', text: `DSC of ${d.holder} ${Date.parse(d.validTo) < Date.now() ? 'expired' : 'expires'}`, sub: d.custody === 'OFFICE' ? 'Kept at the office' : 'Kept by the client' });
    }
    return out.sort((a, b) => b.at.localeCompare(a.at));
  }, [entity, snapshot]);

  const tiles = [
    { label: 'Clients', value: snapshot.entities.length, cls: 'bg-pos-ink text-pos-surface', px: 'ink' as const },
    { label: 'GSTINs', value: snapshot.entities.reduce((s, e) => s + e.gstins.length, 0), cls: 'bg-sky text-white dark:text-[#141416]', px: 'sky' as const },
    { label: 'TANs', value: snapshot.entities.reduce((s, e) => s + e.tans.length, 0), cls: 'bg-pos-surface text-pos-ink ring-1 ring-inset ring-pos-line', px: 'plain' as const },
    { label: 'Open handoffs', value: openAll, cls: 'bg-mint text-[#141416]', px: 'mint' as const },
  ];

  return (
    <div className="mb-6 space-y-4">
      <div>
        <p className="text-[13px] text-pos-ink/55">Desk, one client list for GST, TDS, signing and income tax</p>
        <h1 className="mt-1 text-[clamp(24px,2.2vw,30px)] font-semibold tracking-[-0.03em] text-pos-ink">Desk</h1>
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {tiles.map((t) => (
          <div key={t.label} className={`pixel-host relative flex min-h-[96px] flex-col overflow-hidden rounded-[14px] p-4 ${t.cls}`}>
            <TilePixels tone={t.px} seed={t.label} />
            <span className="relative text-[12.5px] font-medium">{t.label}</span>
            <span className="relative mt-auto text-[28px] font-semibold leading-none tracking-[-0.03em] tabular-nums">{t.value}</span>
          </div>
        ))}
      </div>

      <section className="pos-card p-4 sm:p-5" aria-labelledby="timeline-title">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 id="timeline-title" className="text-[15px] font-semibold text-pos-ink">
              Client timeline
            </h2>
            <p className="mt-0.5 text-[12.5px] text-pos-ink/55">Everything that happened for one client, in every product, newest first.</p>
          </div>
          <label className="flex items-center gap-2 text-[12.5px] text-pos-ink/60">
            Client
            <Select
              value={picked}
              onChange={(e) => {
                setPicked(e.target.value);
                const x = snapshot.entities.find((y) => y.id === e.target.value);
                if (x) setActiveClient({ entityId: x.id, gstin: x.gstins[0]?.gstin, tan: x.tans[0]?.tan });
              }}
              className="h-9 max-w-[240px] rounded-full border border-pos-line bg-pos-surface px-3 text-[12.5px] text-pos-ink outline-none focus:border-sky"
            >
              {snapshot.entities.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.legalName}
                </option>
              ))}
            </Select>
          </label>
        </div>
        {events.length === 0 ? (
          <p className="mt-4 rounded-[12px] bg-pos-muted px-4 py-5 text-[13px] text-pos-ink/60">Nothing recorded for this client yet.</p>
        ) : (
          <ol className="mt-4 space-y-0">
            {events.slice(0, 14).map((ev, i) => (
              <li key={`${ev.at}-${i}`} className="grid grid-cols-[92px_1fr] gap-3 sm:grid-cols-[110px_120px_1fr]">
                <span className="pt-2.5 text-[12px] tabular-nums text-pos-ink/50">{when(ev.at)}</span>
                <span className="hidden pt-2 sm:block">
                  <span className="rounded-full bg-pos-muted px-2 py-0.5 text-[11.5px] font-medium text-pos-ink/70">{ev.product}</span>
                </span>
                <span className="border-l border-pos-line py-2 pl-4">
                  <span className="block text-[13px] font-medium text-pos-ink">{ev.text}</span>
                  {ev.sub && <span className="block text-[12px] text-pos-ink/55">{ev.sub}</span>}
                  <span className="mt-0.5 block text-[11.5px] text-pos-ink/45 sm:hidden">{ev.product}</span>
                </span>
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}
