'use client';

import type { FilingState } from '../../workspace/types';

/**
 * One row per client, one column per step of the month or quarter, read left to right in the
 * order the work is done. Each cell says where that step stands; the header counts how many
 * clients are past it. Shared by the GST and TDS homes so both read the same way.
 */

export interface LadderStep {
  id: string;
  label: string;
  /** e.g. "11 Dec" */
  due?: string;
}

export interface LadderRow {
  entityId: string;
  name: string;
  sub?: string;
  cells: Array<FilingState | null>;
  atStake?: number;
}

const CELL: Record<FilingState, { word: string; cls: string }> = {
  NA: { word: 'Not due', cls: 'text-pos-ink/35' },
  DRAFT: { word: 'Draft', cls: 'bg-pos-muted text-pos-ink/70' },
  VALIDATED: { word: 'Checked', cls: 'bg-sky/15 text-sky-deep dark:text-sky' },
  RECONCILED: { word: 'Matched', cls: 'bg-sky/15 text-sky-deep dark:text-sky' },
  CLIENT_APPROVED: { word: 'Client approved', cls: 'bg-sky text-white dark:text-[#141416]' },
  PORTAL_SAVED: { word: 'Saved on portal', cls: 'bg-sky text-white dark:text-[#141416]' },
  FILED: { word: 'Filed', cls: 'bg-mint text-[#141416]' },
};

const inr = (v: number) => `₹${Math.round(v).toLocaleString('en-IN')}`;

export function FilingLadder({
  id,
  title,
  note,
  steps,
  rows,
  onOpen,
  stakeLabel,
}: {
  id: string;
  title: string;
  note?: string;
  steps: LadderStep[];
  rows: LadderRow[];
  onOpen: (row: LadderRow, step: LadderStep) => void;
  stakeLabel?: string;
}) {
  const doneCount = (i: number) => rows.filter((r) => r.cells[i] === 'FILED').length;
  const dueCount = (i: number) => rows.filter((r) => r.cells[i] && r.cells[i] !== 'NA').length;

  return (
    <section className="pos-card p-4 sm:p-5" aria-labelledby={id}>
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 id={id} className="text-[15px] font-semibold text-pos-ink">
            {title}
          </h2>
          {note && <p className="mt-0.5 text-[12.5px] text-pos-ink/55">{note}</p>}
        </div>
        <p className="flex flex-wrap gap-3 text-[11.5px] text-pos-ink/55" aria-hidden>
          <span className="flex items-center gap-1.5"><i className="h-2.5 w-2.5 rounded-[3px] bg-pos-muted" /> Draft</span>
          <span className="flex items-center gap-1.5"><i className="h-2.5 w-2.5 rounded-[3px] bg-sky/30" /> In progress</span>
          <span className="flex items-center gap-1.5"><i className="h-2.5 w-2.5 rounded-[3px] bg-sky" /> Approved</span>
          <span className="flex items-center gap-1.5"><i className="h-2.5 w-2.5 rounded-[3px] bg-mint" /> Filed</span>
        </p>
      </div>

      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[640px] border-separate border-spacing-y-1 text-left text-[12.5px]">
          <thead>
            <tr>
              <th className="px-3 py-2 font-medium">Client</th>
              {steps.map((s, i) => (
                <th key={s.id} className="px-2 py-2 font-medium">
                  <span className="block">{s.label}</span>
                  <span className="block text-[11px] font-normal opacity-70">
                    {s.due ? `${s.due}, ` : ''}
                    {doneCount(i)} of {dueCount(i)} filed
                  </span>
                </th>
              ))}
              {stakeLabel && <th className="px-3 py-2 text-right font-medium">{stakeLabel}</th>}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.entityId}>
                <td className="max-w-[220px] py-1 pl-3 pr-3">
                  <span className="block truncate font-medium text-pos-ink">{r.name}</span>
                  {r.sub && <span className="ident block truncate font-mono text-[11px] text-pos-ink/45">{r.sub}</span>}
                </td>
                {steps.map((s, i) => {
                  const st = r.cells[i];
                  if (!st) return <td key={s.id} className="px-1 text-pos-ink/30">–</td>;
                  const c = CELL[st];
                  return (
                    <td key={s.id} className="px-1">
                      {st === 'NA' ? (
                        <span className={`block px-2 py-1.5 text-[11.5px] ${c.cls}`}>{c.word}</span>
                      ) : (
                        <button
                          onClick={() => onOpen(r, s)}
                          className={`block w-full rounded-[8px] px-2 py-1.5 text-left text-[11.5px] font-medium transition-opacity hover:opacity-80 ${c.cls}`}
                          aria-label={`${r.name}, ${s.label}: ${c.word}. Open`}
                        >
                          {c.word}
                        </button>
                      )}
                    </td>
                  );
                })}
                {stakeLabel && <td className="py-1 pl-2 pr-3 text-right tabular-nums text-pos-ink">{r.atStake ? inr(r.atStake) : '–'}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
