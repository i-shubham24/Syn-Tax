'use client';

import { useState } from 'react';
import { Check } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useWorkspace } from '../../workspace/WorkspaceContext';
import { Btn, Chip } from '../ui/Workspace';

interface TdsCommandBarProps {
  onNilQuarterMarked?: () => void;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** The tax year and quarter a month (YYYY-MM) falls in: April to June is Q1. */
function quarterOf(period: string) {
  const y = Number(period.slice(0, 4));
  const m = Number(period.slice(5, 7));
  const start = m >= 4 ? y : y - 1;
  const q = m >= 4 && m <= 6 ? 1 : m >= 7 && m <= 9 ? 2 : m >= 10 && m <= 12 ? 3 : 4;
  const first = [3, 6, 9, 0][q - 1];
  const label = `Q${q}, ${MONTHS[first]} to ${MONTHS[first + 2]} ${q === 4 ? start + 1 : start}`;
  return { taxYear: start, quarter: `Q${q}` as const, label, yearLabel: `${start}-${String((start + 1) % 100).padStart(2, '0')}` };
}

/**
 * The context every TDS screen works in: the deductor and TAN, the quarter, which Act applies,
 * and the one quick action of marking a quarter nil. Page links live in the sidebar, not here.
 */
export function TdsCommandBar({ onNilQuarterMarked }: TdsCommandBarProps) {
  const { authFetch } = useAuth();
  const { activeEntity, activeClient, activePeriod, snapshot } = useWorkspace();
  const entity = activeEntity ?? snapshot.entities.find((e) => e.tans.length) ?? null;
  const tan = activeClient?.tan ?? entity?.tans[0]?.tan ?? '';
  const q = quarterOf(activePeriod);
  // Tax year 2026-27 onwards is on the Income-tax Act, 2025; earlier periods stay on the 1961 Act.
  const act2025 = q.taxYear >= 2026;
  const [state, setState] = useState<'idle' | 'saving' | 'done' | 'failed'>('idle');

  const markNil = async () => {
    if (!tan) return;
    setState('saving');
    try {
      const res = await authFetch(`/api/v1/tds/${tan}/returns/${q.taxYear}-${q.quarter}/nil-quarter`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ taxYear: q.taxYear, quarter: q.quarter, formCode: act2025 ? '140' : '26Q' }),
      });
      setState(res.ok ? 'done' : 'failed');
      if (res.ok) onNilQuarterMarked?.();
    } catch {
      setState('failed');
    }
  };

  return (
    <div className="mb-5 flex flex-col gap-3 rounded-[14px] bg-pos-surface px-4 py-3 ring-1 ring-inset ring-pos-line lg:flex-row lg:items-center lg:justify-between">
      <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 text-[12.5px]">
        <div className="min-w-0">
          <span className="block truncate font-semibold text-pos-ink">{entity?.legalName ?? 'No deductor chosen'}</span>
          <span className="ident block font-mono text-[11.5px] text-pos-ink/50">{tan || 'Choose a client with a TAN at the top'}</span>
        </div>
        <span className="text-pos-ink/70">
          Tax year {q.yearLabel}, <span className="font-medium text-pos-ink">{q.label}</span>
        </span>
        <Chip tone={act2025 ? 'sky' : 'muted'}>{act2025 ? '2025 Act, checked with FVU 1.2' : '1961 Act, checked with FVU 9.5'}</Chip>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {state === 'done' ? (
          <Chip tone="mint">
            <Check className="h-3 w-3" /> {q.quarter} recorded as nil
          </Chip>
        ) : (
          <>
            {state === 'failed' && <span className="text-[12px] text-pos-ink/60">Could not record it. Try again.</span>}
            <Btn size="sm" onClick={markNil} disabled={!tan || state === 'saving'} title="Record that no tax was deducted this quarter">
              {state === 'saving' ? 'Recording…' : `Mark ${q.quarter} as nil`}
            </Btn>
          </>
        )}
      </div>
    </div>
  );
}
