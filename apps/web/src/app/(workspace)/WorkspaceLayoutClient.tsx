'use client';

import { AuthGate } from '../../components/AuthGate';
import { DashboardShell } from '../../components/dashboard/DashboardShell';
import { useAuth } from '../../context/AuthContext';
import { WorkspaceProvider, useWorkspace } from '../../workspace/WorkspaceContext';

/** While a live workspace loads, or if it cannot be read, say so instead of showing an empty firm as if it were real. */
function LiveNotice() {
  const { source, sourceNote } = useWorkspace();
  if (source !== 'api' || !sourceNote) return null;
  const failed = sourceNote.startsWith('API unavailable');
  return (
    <p role="status" className={`mb-4 rounded-[12px] px-4 py-2.5 text-[13px] ${failed ? 'bg-pos-ink text-pos-surface' : 'bg-pos-muted text-pos-ink/70'}`}>
      {failed ? `Your workspace could not be loaded (${sourceNote.replace('API unavailable: ', '')}). Reload the page to try again.` : `${sourceNote}…`}
    </p>
  );
}

/** Every authenticated workspace route (/dashboard, /clients, /gst/*, /tds, /audit, /settings) shares this shell. */
function Workspace({ children }: { children: React.ReactNode }) {
  const { token } = useAuth();
  return (
    <WorkspaceProvider token={token}>
      <DashboardShell>
        <LiveNotice />
        {children}
      </DashboardShell>
    </WorkspaceProvider>
  );
}

export function WorkspaceLayout({ children }: { children: React.ReactNode }) {
  return (
    <AuthGate>
      <Workspace>{children}</Workspace>
    </AuthGate>
  );
}
