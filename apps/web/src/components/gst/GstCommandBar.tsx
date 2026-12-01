'use client';

import { Lock } from 'lucide-react';
import { useWorkspace } from '../../workspace/WorkspaceContext';
import { Chip } from '../ui/Workspace';

/** Set NEXT_PUBLIC_GSP_PROVIDER (e.g. the GSP's name) once production GSTN keys are live. */
const GSP_PROVIDER = process.env.NEXT_PUBLIC_GSP_PROVIDER?.trim() || '';

const WORKFLOW_STEPS = ['DRAFT', 'VALIDATED', 'RECONCILED', 'CLIENT_APPROVED', 'PORTAL_SAVED', 'FILED', 'CLOSED'] as const;
const STEP_WORD: Record<(typeof WORKFLOW_STEPS)[number], string> = {
  DRAFT: 'Draft',
  VALIDATED: 'Checked',
  RECONCILED: 'Matched with 2B',
  CLIENT_APPROVED: 'Client approved',
  PORTAL_SAVED: 'Saved on the portal',
  FILED: 'Filed',
  CLOSED: 'Closed',
};

interface GstCommandBarProps {
  currentStep?: (typeof WORKFLOW_STEPS)[number];
  isPeriodLocked?: boolean;
}

/**
 * The context every GST screen works in: which client and GSTIN, which month, whether a GSP is
 * connected, and where this return stands. Page links live in the sidebar, not here.
 */
export function GstCommandBar({ currentStep = 'VALIDATED', isPeriodLocked = false }: GstCommandBarProps) {
  const { activeEntity, activeClient, activePeriod, setActivePeriod, snapshot } = useWorkspace();
  const fallback = snapshot.entities.find((e) => e.gstins.length);
  const entity = activeEntity ?? fallback ?? null;
  const gstin = activeClient?.gstin ?? entity?.gstins[0]?.gstin ?? '';
  const stepIdx = WORKFLOW_STEPS.indexOf(currentStep);

  return (
    <div className="mb-5 flex flex-col gap-3 rounded-[14px] bg-pos-surface px-4 py-3 ring-1 ring-inset ring-pos-line lg:flex-row lg:items-center lg:justify-between">
      <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 text-[12.5px]">
        <div className="min-w-0">
          <span className="block truncate font-semibold text-pos-ink">{entity?.legalName ?? 'No client chosen'}</span>
          <span className="ident block font-mono text-[11.5px] text-pos-ink/50">{gstin || 'Choose a client at the top'}</span>
        </div>
        <label className="flex items-center gap-2 text-pos-ink/60">
          Month
          <input
            type="month"
            value={activePeriod}
            onChange={(e) => e.target.value && setActivePeriod(e.target.value)}
            className="h-8 rounded-full border border-pos-line bg-pos-surface px-3 text-[12.5px] font-medium tabular-nums text-pos-ink outline-none focus:border-sky"
          />
        </label>
        {/* Only claims a GSTN connection when a GSP has actually been configured for this deployment. */}
        {GSP_PROVIDER ? (
          <Chip tone="mint">GSTN via {GSP_PROVIDER}</Chip>
        ) : (
          <Chip tone="muted">
            <span title="Returns are prepared and checked here. Saving and filing on the GST portal starts once a GSP is connected.">GSP not connected yet</span>
          </Chip>
        )}
        {isPeriodLocked && (
          <Chip tone="ink">
            <Lock className="h-3 w-3" /> Filed, locked
          </Chip>
        )}
      </div>

      {/* Where the return stands: one line and a thin bar, instead of seven labelled steps. */}
      <div className="flex shrink-0 items-center gap-3" aria-label={`Return status: ${STEP_WORD[currentStep]}, step ${stepIdx + 1} of ${WORKFLOW_STEPS.length}`}>
        <div className="flex gap-1" aria-hidden>
          {WORKFLOW_STEPS.map((s, i) => (
            <span key={s} title={STEP_WORD[s]} className={`h-1.5 w-5 rounded-full ${i < stepIdx ? 'bg-mint' : i === stepIdx ? 'bg-sky' : 'bg-pos-muted'}`} />
          ))}
        </div>
        <span className="whitespace-nowrap text-[12.5px] text-pos-ink/70">
          <span className="font-semibold text-pos-ink">{STEP_WORD[currentStep]}</span>, step {stepIdx + 1} of {WORKFLOW_STEPS.length}
        </span>
      </div>
    </div>
  );
}
