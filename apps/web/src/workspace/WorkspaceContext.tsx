'use client';

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { SAMPLE_FIRM_KEY } from '../context/AuthContext';
import { SAMPLE_SNAPSHOT } from './sample-data';
import { NO_FILTERS, type Filters } from './selectors';
import type { DataSource, Entity, WorkspaceSnapshot } from './types';
import { sortHandoffs, type Handoff, type HandoffStatus } from '@synextax/tax-engine';

/**
 * Workspace state shared by every authenticated screen:
 * the data snapshot (and where it came from), the active client pinned across GST/TDS/DSC,
 * Control Tower filters, and a short error log the support widget attaches to tickets.
 */

export interface ActiveClient {
  entityId: string;
  gstin?: string;
  tan?: string;
}

export interface CapturedError {
  at: string;
  source: string;
  message: string;
}

interface WorkspaceValue {
  snapshot: WorkspaceSnapshot;
  source: DataSource;
  sourceNote: string | null;
  activeClient: ActiveClient | null;
  activeEntity: Entity | null;
  setActiveClient: (c: ActiveClient | null) => void;
  activePeriod: string;
  setActivePeriod: (period: string) => void;
  filters: Filters;
  setFilters: (f: Filters) => void;
  errors: CapturedError[];
  captureError: (source: string, message: string) => void;
  /** Accept, complete, dismiss (with a reason) or reopen a handoff. Returns an error message, or null. */
  resolveHandoff: (key: string, status: HandoffStatus, note?: string) => Promise<string | null>;
  /** Re-checks one client for a tax year on live data and reloads the inbox. Sample data is already checked. */
  rescanHandoffs: (entityId: string, taxYear: string) => Promise<string | null>;
  /** Sample data only: replaces one client's items of one kind after a check is re-run in the browser. */
  replaceHandoffs: (entityId: string, kind: Handoff['kind'], next: Handoff[]) => void;
}

const WorkspaceContext = createContext<WorkspaceValue | null>(null);

const RAW_API_BASE =
  process.env.NEXT_PUBLIC_API_URL ||
  (typeof window !== 'undefined' ? '' : 'http://localhost:4000');
const API_BASE = RAW_API_BASE.replace(/\/+$/, '');
const WANT_API = process.env.NEXT_PUBLIC_DATA_SOURCE === 'api';
const ACTIVE_KEY = 'synextax_active_client';
const PERIOD_KEY = 'synextax_active_period';
const DEFAULT_PERIOD = '2026-10';

/**
 * Live adapter: maps /api/v1/client-master/tree onto the snapshot. Only entities, GSTINs and
 * TANs exist on the API today, so the rest of the snapshot stays sample until those endpoints land.
 */
async function loadFromApi(token: string): Promise<WorkspaceSnapshot> {
  const res = await fetch(`${API_BASE}/api/v1/client-master/tree`, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(`Client master returned ${res.status}`);
  const tree = (await res.json()) as {
    groups: Array<{ id: string; name: string; entities: Array<{ id: string; legalName: string; pan: string; constitution: string; gstRegistrations: Array<{ gstin: string; stateCode?: string }>; tanRegistrations: Array<{ tan: string }> }> }>;
  };
  const entities: Entity[] = tree.groups.flatMap((g) =>
    g.entities.map((e) => ({
      id: e.id,
      groupId: g.id,
      legalName: e.legalName,
      pan: e.pan,
      constitution: (e.constitution as Entity['constitution']) ?? 'PRIVATE_LIMITED',
      assignedTo: SAMPLE_SNAPSHOT.staff[2].id,
      gstins: e.gstRegistrations.map((r) => ({
        gstin: r.gstin,
        stateCode: r.stateCode ?? r.gstin.slice(0, 2),
        type: 'REGULAR' as const,
        filingCategory: 'REGULAR_MONTHLY' as const,
        portalStatus: 'ACTIVE' as const,
        token: { state: 'NOT_ENABLED' as const, expiresAt: null },
      })),
      tans: e.tanRegistrations.map((t) => ({ tan: t.tan, branch: '', lastFiledQuarter: '', lastToken: '' })),
      dscs: [],
      itcReconciled: 0,
      pendingMismatch: 0,
    })),
  );
  // Handoffs between products are live data; if the inbox cannot be read, show none rather than sample items.
  // Bring every client's handoffs up to date once per browser session, then load open and closed items.
  try {
    if (sessionStorage.getItem('synextax_scanned') !== '1') {
      await fetch(`${API_BASE}/api/v1/handoffs/scan-all`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
      sessionStorage.setItem('synextax_scanned', '1');
    }
  } catch {
    /* a failed scan leaves the inbox as it was */
  }
  const handoffs = await fetch(`${API_BASE}/api/v1/handoffs?status=ALL&limit=500`, { headers: { Authorization: `Bearer ${token}` } })
    .then((r) => (r.ok ? r.json() : { handoffs: [] }))
    .then((j: { handoffs?: WorkspaceSnapshot['handoffs'] }) => j.handoffs ?? [])
    .catch(() => []);
  return { ...SAMPLE_SNAPSHOT, groups: tree.groups.map((g) => ({ id: g.id, name: g.name })), entities, handoffs };
}

export function WorkspaceProvider({ token, children }: { token: string | null; children: React.ReactNode }) {
  const [snapshot, setSnapshot] = useState<WorkspaceSnapshot>(SAMPLE_SNAPSHOT);
  const [source, setSource] = useState<DataSource>('sample');
  const [sourceNote, setSourceNote] = useState<string | null>(WANT_API ? 'Connecting to the API' : null);
  const [activeClient, setActiveClientState] = useState<ActiveClient | null>(() => {
    try {
      const raw = sessionStorage.getItem(ACTIVE_KEY);
      return raw ? (JSON.parse(raw) as ActiveClient) : null;
    } catch {
      return null;
    }
  });
  const [activePeriod, setActivePeriodState] = useState<string>(() => {
    try {
      const saved = sessionStorage.getItem(PERIOD_KEY);
      return saved && /^\d{4}-(0[1-9]|1[0-2])$/.test(saved) ? saved : DEFAULT_PERIOD;
    } catch {
      return DEFAULT_PERIOD;
    }
  });
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [errors, setErrors] = useState<CapturedError[]>([]);

  const captureError = useCallback((src: string, message: string) => {
    setErrors((e) => [{ at: new Date().toISOString(), source: src, message }, ...e].slice(0, 10));
  }, []);

  useEffect(() => {
    // A real session token is a JWT (three dot-separated parts); demo local sessions are not.
    if (!token || token.split('.').length !== 3) {
      return;
    }
    // The sample firm signs in with a real token, but the API only holds its client master, with
    // none of the filings, ledgers or deadlines. Swapping in those clients would empty every screen,
    // so the sample firm keeps the sample snapshot it was promised.
    try {
      if (sessionStorage.getItem(SAMPLE_FIRM_KEY) === '1') return;
    } catch {
      /* storage unavailable */
    }
    let cancelled = false;
    loadFromApi(token)
      .then((s) => {
        if (cancelled) return;
        setSnapshot(s);
        setSource('api');
        setSourceNote(null);
      })
      .catch((err: Error) => {
        if (cancelled) return;
        setSourceNote(`API unavailable: ${err.message}`);
        captureError('workspace-load', err.message);
      });
    return () => {
      cancelled = true;
    };
  }, [token, captureError]);

  const setActiveClient = useCallback((c: ActiveClient | null) => {
    setActiveClientState(c);
    try {
      if (c) sessionStorage.setItem(ACTIVE_KEY, JSON.stringify(c));
      else sessionStorage.removeItem(ACTIVE_KEY);
    } catch {
      /* storage unavailable */
    }
  }, []);

  const setActivePeriod = useCallback((period: string) => {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) return;
    setActivePeriodState(period);
    try {
      sessionStorage.setItem(PERIOD_KEY, period);
    } catch {
      /* storage unavailable */
    }
  }, []);

  const activeEntity = useMemo(
    () => (activeClient ? snapshot.entities.find((e) => e.id === activeClient.entityId) ?? null : null),
    [activeClient, snapshot.entities],
  );

  const resolveHandoff = useCallback(
    async (key: string, status: HandoffStatus, note?: string) => {
      if (status === 'DISMISSED' && !note?.trim()) return 'Say why it is being dismissed.';
      const item = snapshot.handoffs.find((h) => h.key === key);
      if (!item) return 'That item is no longer in the inbox.';
      if (source === 'api' && item.id && token) {
        try {
          const res = await fetch(`${API_BASE}/api/v1/handoffs/${item.id}`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ status, note: note?.trim() || undefined }),
          });
          if (!res.ok) return ((await res.json().catch(() => ({}))) as { error?: string }).error ?? `The server answered ${res.status}.`;
        } catch (err) {
          captureError('handoff-resolve', (err as Error).message);
          return 'Could not reach the server. Nothing was changed.';
        }
      }
      setSnapshot((s) => ({ ...s, handoffs: s.handoffs.map((h) => (h.key === key ? { ...h, status, note: note?.trim() || h.note } : h)) }));
      return null;
    },
    [snapshot.handoffs, source, token, captureError],
  );

  const rescanHandoffs = useCallback(
    async (entityId: string, taxYear: string) => {
      if (source !== 'api' || !token) return null;
      try {
        const res = await fetch(`${API_BASE}/api/v1/handoffs/scan`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ entityId, taxYear }),
        });
        if (!res.ok) return `The check could not run (${res.status}).`;
        const list = await fetch(`${API_BASE}/api/v1/handoffs?status=ALL&limit=500`, { headers: { Authorization: `Bearer ${token}` } }).then((r) => r.json());
        setSnapshot((s) => ({ ...s, handoffs: list.handoffs ?? s.handoffs }));
        return null;
      } catch (err) {
        captureError('handoff-scan', (err as Error).message);
        return 'Could not reach the server.';
      }
    },
    [source, token, captureError],
  );

  const replaceHandoffs = useCallback((entityId: string, kind: Handoff['kind'], next: Handoff[]) => {
    setSnapshot((s) => {
      const kept = s.handoffs.filter((h) => !(h.entityId === entityId && h.kind === kind));
      // Keep what a person already decided on an item that is raised again.
      const prior = new Map(s.handoffs.map((h) => [h.key, h]));
      const merged = next.map((h) => {
        const p = prior.get(h.key);
        return p && p.status !== 'OPEN' ? { ...h, status: p.status, note: p.note } : h;
      });
      return { ...s, handoffs: sortHandoffs([...kept, ...merged]) };
    });
  }, []);

  const value = useMemo<WorkspaceValue>(
    () => ({ snapshot, source, sourceNote, activeClient, activeEntity, setActiveClient, activePeriod, setActivePeriod, filters, setFilters, errors, captureError, resolveHandoff, rescanHandoffs, replaceHandoffs }),
    [snapshot, source, sourceNote, activeClient, activeEntity, setActiveClient, activePeriod, setActivePeriod, filters, errors, captureError, resolveHandoff, rescanHandoffs, replaceHandoffs],
  );

  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

export function useWorkspace(): WorkspaceValue {
  const v = useContext(WorkspaceContext);
  if (!v) throw new Error('useWorkspace must be used inside <WorkspaceProvider>');
  return v;
}
