'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  ChevronsLeft,
  FileSpreadsheet,
  LayoutDashboard,
  Moon,
  Percent,
  ReceiptText,
  ScrollText,
  Search,
  Settings,
  Sun,
  Users,
  FolderCheck,
  FileStack,
  CalendarCheck,
  Landmark,
  Calculator,
  MessageSquare,
  MessageSquareText,
  ClipboardCheck,
  ReceiptIndianRupee,
  KeyRound,
  Menu,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { SynTaxMark } from '../brand/SynTaxLogo';
import { useWorkspace } from '../../workspace/WorkspaceContext';
import type { Suite } from '@synextax/tax-engine';
import { ClientPill } from './shell/ClientPill';
import { CommandPalette, openCommandPalette } from './shell/CommandPalette';
import { KeyboardShortcuts } from './shell/KeyboardShortcuts';
import { NotificationCenter } from './shell/NotificationCenter';
import { ProfileMenu } from './shell/ProfileMenu';
import { SupportWidget } from './shell/SupportWidget';
import { iconButtonClass } from './shell/usePopover';

type AppRole = 'PARTNER' | 'MANAGER' | 'STAFF' | 'CLIENT_ADMIN' | 'READONLY';

interface NavItem {
  id: string;
  label: string;
  href: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
  roles?: AppRole[]; /* omitted = every firm role */
  module?: string; /* screen permission needed */
}

/**
 * Navigation by product. Each product has a home and its own short menu, shown under it when the
 * rail is open and you are inside that product. A product's badge counts open work handed to it
 * by the other products. Audit logs and tax audit stay with partners and managers.
 */
interface Product extends NavItem {
  suite?: Suite;
  /** Path prefixes that belong to this product. */
  match: string[];
  children: NavItem[];
}

const PRODUCTS: Product[] = [
  { id: 'control', label: 'Control Tower', href: '/dashboard', icon: LayoutDashboard, match: ['/dashboard'], children: [] },
  {
    id: 'gst', label: 'GST', href: '/gst', icon: ReceiptText, module: 'GST', suite: 'GST', match: ['/gst', '/billing'],
    children: [
      { id: 'gst-home', label: 'Overview', href: '/gst', icon: ReceiptText, module: 'GST' },
      { id: 'gstr1', label: 'GSTR-1', href: '/gst/gstr1', icon: FileStack, module: 'GST' },
      { id: 'ims', label: 'IMS', href: '/gst/ims', icon: FileSpreadsheet, module: 'GST' },
      { id: 'recon', label: '2B and purchases', href: '/gst/recon-2b', icon: FileSpreadsheet, module: 'GST' },
      { id: 'gstr3b', label: 'GSTR-3B', href: '/gst/gstr3b', icon: FileStack, module: 'GST' },
      { id: 'gst-returns', label: 'Other returns', href: '/gst/returns', icon: FileStack, module: 'GST' },
      { id: 'gst-reports', label: 'Reports', href: '/gst/reports', icon: ScrollText, module: 'GST' },
      { id: 'billing', label: 'Billing', href: '/billing', icon: ReceiptIndianRupee, module: 'GST' },
    ],
  },
  {
    id: 'tds', label: 'TDS', href: '/tds', icon: Percent, module: 'TDS', suite: 'TDS', match: ['/tds'],
    children: [
      { id: 'tds-home', label: 'Overview', href: '/tds', icon: Percent, module: 'TDS' },
      { id: 'challans', label: 'Challans', href: '/tds/challans', icon: ReceiptIndianRupee, module: 'TDS' },
      { id: 'deductees', label: 'Deductees and PAN', href: '/tds/deductees', icon: Users, module: 'TDS' },
      { id: 'fvu', label: 'Statements and FVU', href: '/tds/fvu', icon: FileStack, module: 'TDS' },
      { id: 'traces', label: 'TRACES and conso', href: '/tds/traces', icon: FileSpreadsheet, module: 'TDS' },
      { id: 'form141', label: 'Form 141', href: '/tds/form141', icon: FileStack, module: 'TDS' },
    ],
  },
  { id: 'sign', label: 'Sign', href: '/dsc', icon: KeyRound, suite: 'SIGN', match: ['/dsc'], children: [] },
  {
    id: 'itr', label: 'Income tax', href: '/itr', icon: Calculator, suite: 'ITR', match: ['/itr', '/tax-audit'],
    children: [
      { id: 'itr-home', label: 'Computation', href: '/itr', icon: Calculator },
      { id: 'itr-register', label: 'Assessee register', href: '/itr/register', icon: Users },
      { id: 'tax-audit', label: 'Tax audit', href: '/tax-audit', icon: ClipboardCheck, roles: ['PARTNER', 'MANAGER'] },
    ],
  },
  {
    id: 'desk', label: 'Desk', href: '/clients', icon: Users, suite: 'DESK', match: ['/clients', '/practice', '/documents', '/bank', '/messages', '/audit'],
    children: [
      { id: 'clients', label: 'Client master', href: '/clients', icon: Users },
      { id: 'practice', label: 'Practice', href: '/practice', icon: CalendarCheck, module: 'PRACTICE' },
      { id: 'documents', label: 'Client documents', href: '/documents', icon: FolderCheck, module: 'DOCUMENTS' },
      { id: 'bank', label: 'Bank to books', href: '/bank', icon: Landmark, module: 'PRACTICE' },
      { id: 'messages', label: 'Messages', href: '/messages', icon: MessageSquare },
      { id: 'audit', label: 'Audit and reports', href: '/audit', icon: ScrollText, roles: ['PARTNER', 'MANAGER'], module: 'AUDIT' },
    ],
  },
  { id: 'assistant', label: 'Assistant', href: '/assistant', icon: MessageSquareText, match: ['/assistant'], children: [] },
];

/* Brand tile with the SynTax dynamic logo mark */
function AppMark() {
  return (
    <span className="flex shrink-0 items-center justify-center">
      <SynTaxMark size={32} priority />
    </span>
  );
}

function readPref(key: string, fallback: boolean) {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : v === '1' || v === 'dark';
  } catch {
    return fallback;
  }
}

function writePref(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* storage unavailable */
  }
}

export function DashboardShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { user, authFetch } = useAuth();
  const [modules, setModules] = useState<string[] | null>(null);

  useEffect(() => {
    if (!user) return;
    authFetch('/api/v1/team/me')
      .then(async (r) => (r.ok ? setModules((await r.json()).modules ?? null) : null))
      .catch(() => null);
  }, [user, authFetch]);

  const { snapshot } = useWorkspace();
  const [dark, setDark] = useState(() => readPref('synextax_dashboard_theme', false));
  const [expanded, setExpanded] = useState(() => readPref('synextax_rail_expanded', false));
  const [mobileOpen, setMobileOpen] = useState(false);
  const [hoveredTip, setHoveredTip] = useState<{ label: string; top: number } | null>(null);
  const [pendingHref, setPendingHref] = useState<string | null>(null);

  useEffect(() => {
    setMobileOpen(false);
    setHoveredTip(null);
    setPendingHref(null);
  }, [pathname]);

  const toggleTheme = () => {
    setDark((d) => {
      writePref('synextax_dashboard_theme', d ? 'light' : 'dark');
      return !d;
    });
  };

  const toggleRail = () => {
    setHoveredTip(null);
    setExpanded((x) => {
      writePref('synextax_rail_expanded', x ? '0' : '1');
      return !x;
    });
  };

  const role = (user?.role ?? 'STAFF') as AppRole;
  const allowed = (i: NavItem) => (!i.roles || i.roles.includes(role)) && (!i.module || !modules || modules.includes(i.module));
  const products = PRODUCTS.filter(allowed).map((p) => ({ ...p, children: p.children.filter(allowed) }));
  const inProduct = (p: Product) => p.match.some((m) => pathname === m || pathname.startsWith(`${m}/`));
  /** A product home is active only on its own page; any other link on its page or below it. */
  const isActive = (href: string) =>
    ['/dashboard', '/gst', '/tds', '/itr', '/clients'].includes(href) ? pathname === href : pathname === href || pathname.startsWith(`${href}/`);
  const openFor = (suite?: Suite) => (suite ? snapshot.handoffs.filter((h) => h.to === suite && h.status === 'OPEN').length : 0);
  const railW = expanded ? 'w-[270px] md:w-[220px]' : 'w-[270px] md:w-[72px]';
  const mainMl = expanded ? 'ml-0 md:ml-[220px]' : 'ml-0 md:ml-[72px]';

  const handleMouseEnter = (label: string, e: React.MouseEvent<HTMLElement>) => {
    if (!expanded) {
      const rect = e.currentTarget.getBoundingClientRect();
      setHoveredTip({
        label,
        top: rect.top + rect.height / 2,
      });
    }
  };

  const handleMouseLeave = () => {
    setHoveredTip(null);
  };

  const productLink = (p: Product) => {
    const Icon = p.icon;
    const here = inProduct(p) || (pendingHref !== null && p.match.some((m) => pendingHref === m || pendingHref.startsWith(`${m}/`)));
    const count = openFor(p.suite);
    const label = count ? `${p.label}, ${count} handed over` : p.label;
    return (
      <div key={p.id} className="w-full">
        <Link
          href={p.href}
          prefetch={true}
          aria-label={label}
          aria-current={pathname === p.href && p.children.length <= 1 ? 'page' : undefined}
          title={!expanded ? label : undefined}
          onClick={() => {
            setMobileOpen(false);
            setHoveredTip(null);
            if (p.href !== pathname) setPendingHref(p.href);
          }}
          onMouseEnter={(e) => handleMouseEnter(label, e)}
          onMouseLeave={handleMouseLeave}
          className={`group relative flex h-12 items-center gap-3 rounded-[14px] transition-colors shrink-0 ${
            expanded ? 'w-full px-3' : 'w-full px-3 md:mx-auto md:w-12 md:justify-center'
          } ${here ? 'bg-pos-tint text-pos-accent' : 'text-pos-ink/70 hover:bg-pos-tint/70 hover:text-pos-accent'}`}
        >
          <Icon className="h-[22px] w-[22px] shrink-0" strokeWidth={1.5} />
          <span className={`flex-1 truncate text-[13.5px] font-medium ${expanded ? 'block' : 'block md:hidden'}`}>{p.label}</span>
          {count > 0 && (
            <span
              aria-hidden
              className={`rounded-full bg-mint px-1.5 text-[11px] font-semibold leading-[18px] text-[#141416] ${expanded ? '' : 'md:absolute md:right-0 md:top-1 md:px-1 md:text-[10px] md:leading-[15px]'}`}
            >
              {count}
            </span>
          )}
          {here && <span className="absolute -left-[12px] h-7 w-[4px] rounded-r-full bg-pos-accent" />}
        </Link>
        {/* Collapsed desktop rail: the product's pages as icons, so none is out of reach. */}
        {here && p.children.length > 1 && !expanded && (
          <div className="mb-1 mt-1 hidden flex-col items-center gap-0.5 md:flex">
            {p.children.map((c) => {
              const CIcon = c.icon;
              return (
                <Link
                  key={c.id}
                  href={c.href}
                  prefetch={true}
                  aria-label={c.label}
                  aria-current={isActive(c.href) ? 'page' : undefined}
                  onClick={() => { if (c.href !== pathname) setPendingHref(c.href); }}
                  onMouseEnter={(e) => handleMouseEnter(c.label, e)}
                  onMouseLeave={handleMouseLeave}
                  className={`flex h-9 w-9 items-center justify-center rounded-[10px] transition-colors ${
                    isActive(c.href) || pendingHref === c.href ? 'bg-pos-muted text-pos-ink' : 'text-pos-ink/50 hover:bg-pos-muted/70 hover:text-pos-ink'
                  }`}
                >
                  <CIcon className="h-[17px] w-[17px]" strokeWidth={1.6} />
                </Link>
              );
            })}
          </div>
        )}
        {here && p.children.length > 1 && (
          <div className={`mb-1 ml-[22px] mt-0.5 flex-col gap-0.5 border-l border-pos-line pl-2.5 ${expanded ? 'flex' : 'flex md:hidden'}`}>
            {p.children.map((c) => (
              <Link
                key={c.id}
                href={c.href}
                prefetch={true}
                aria-current={isActive(c.href) ? 'page' : undefined}
                onClick={() => {
                  setMobileOpen(false);
                  if (c.href !== pathname) setPendingHref(c.href);
                }}
                className={`flex h-8 items-center rounded-[9px] px-2.5 text-[12.5px] transition-colors ${
                  isActive(c.href) || pendingHref === c.href ? 'bg-pos-muted font-semibold text-pos-ink' : 'text-pos-ink/60 hover:bg-pos-muted/70 hover:text-pos-ink'
                }`}
              >
                <span className="truncate">{c.label}</span>
              </Link>
            ))}
          </div>
        )}
      </div>
    );
  };

  const navLink = (item: NavItem) => {
    const Icon = item.icon;
    const active = isActive(item.href) || pendingHref === item.href;
    return (
      <Link
        key={item.id}
        href={item.href}
        prefetch={true}
        aria-label={item.label}
        aria-current={active ? 'page' : undefined}
        title={!expanded ? item.label : undefined}
        onClick={() => {
          setMobileOpen(false);
          setHoveredTip(null);
          if (item.href !== pathname) setPendingHref(item.href);
        }}
        onMouseEnter={(e) => handleMouseEnter(item.label, e)}
        onMouseLeave={handleMouseLeave}
        className={`group relative flex h-12 items-center gap-3 rounded-[14px] transition-colors shrink-0 ${
          expanded ? 'w-full px-3' : 'w-full px-3 md:w-12 md:justify-center'
        } ${
          active ? 'bg-pos-tint text-pos-accent' : 'text-pos-ink/70 hover:bg-pos-tint/70 hover:text-pos-accent'
        }`}
      >
        <Icon className="h-[22px] w-[22px] shrink-0" strokeWidth={1.5} />
        <span className={`truncate text-[13.5px] font-medium ${expanded ? 'block' : 'block md:hidden'}`}>{item.label}</span>
        {active && <span className="absolute -left-[12px] h-7 w-[4px] rounded-r-full bg-pos-accent" />}
      </Link>
    );
  };

  return (
    <div className={`pos-root min-h-screen overflow-x-clip ${dark ? 'dark' : ''}`}>
      {/* Mobile Drawer Backdrop */}
      {mobileOpen && (
        <div
          role="presentation"
          onClick={() => setMobileOpen(false)}
          className="fixed inset-0 z-40 bg-black/40 backdrop-blur-sm transition-opacity md:hidden"
        />
      )}

      {/* Rail: 72px icons / 220px on desktop, slide-out 270px drawer on mobile */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 flex flex-col border-r border-pos-line bg-pos-surface px-3 overflow-x-hidden transition-transform duration-300 ease-out-expo md:transition-[width] ${railW} ${
          mobileOpen ? 'translate-x-0' : '-translate-x-full md:translate-x-0'
        }`}
        aria-label="Workspace"
      >
        <div className="flex h-16 shrink-0 items-center justify-between">
          <button
            type="button"
            onClick={toggleRail}
            className="flex items-center gap-3 rounded-[12px] focus:outline-none focus-visible:ring-2 focus-visible:ring-pos-accent text-left"
            aria-label={expanded ? 'Collapse navigation' : 'Expand navigation'}
            title={expanded ? 'Click to collapse navigation' : 'Click to expand navigation'}
          >
            <AppMark />
            <span className={`font-display text-[19px] font-semibold tracking-[-0.03em] text-pos-ink ${expanded ? 'block' : 'block md:hidden'}`}>SynTax</span>
          </button>
          <button
            type="button"
            onClick={() => setMobileOpen(false)}
            aria-label="Close navigation menu"
            className="flex h-8 w-8 items-center justify-center rounded-[8px] text-pos-ink/60 hover:bg-pos-muted md:hidden"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable features list: strictly vertical scroll without horizontal overflow */}
        <nav
          className={`mt-2 flex flex-1 flex-col gap-1 overflow-x-hidden overflow-y-auto py-1 ${
            expanded ? 'w-full px-0' : 'w-full px-0 md:items-center'
          } [scrollbar-width:thin] [scrollbar-color:rgba(120,120,120,0.2)_transparent] [&::-webkit-scrollbar]:w-1 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-pos-ink/15 hover:[&::-webkit-scrollbar-thumb]:bg-pos-ink/30`}
          onScroll={() => setHoveredTip(null)}
        >
          {products.map(productLink)}
        </nav>

        <div className={`mb-3 mt-1 flex flex-col gap-1 shrink-0 ${expanded ? 'w-full' : 'w-full md:items-center'}`}>
          {navLink({ id: 'settings', label: 'Settings', href: '/settings', icon: Settings })}
          {expanded && (
            <button
              type="button"
              onClick={toggleRail}
              aria-label="Collapse navigation"
              className="hidden h-10 w-full items-center gap-3 rounded-[12px] px-3 text-pos-ink/55 hover:bg-pos-muted hover:text-pos-ink md:flex"
            >
              <ChevronsLeft className="h-4 w-4 shrink-0" />
              <span className="text-[12.5px]">Collapse</span>
            </button>
          )}
        </div>
      </aside>

      {/* Floating suggestion tooltip when hovering collapsed rail icons */}
      {hoveredTip && !expanded && (
        <div
          role="tooltip"
          aria-hidden="true"
          className="pointer-events-none fixed z-[9999] -translate-y-1/2 whitespace-nowrap rounded-[8px] bg-[#141416] px-3 py-1.5 text-[12px] font-medium tracking-tight text-white shadow-[0_8px_24px_rgba(0,0,0,0.35)] ring-1 ring-white/10 transition-opacity duration-150 animate-in fade-in"
          style={{ left: '76px', top: `${hoveredTip.top}px` }}
        >
          {hoveredTip.label}
          <span className="absolute -left-1 top-1/2 -translate-y-1/2 border-y-4 border-r-4 border-y-transparent border-r-[#141416]" />
        </div>
      )}

      {/* Main Content Area */}
      <div className={`flex min-h-screen flex-col min-w-0 overflow-x-clip transition-[margin] duration-300 ease-out-expo ${mainMl}`}>
        <header className="pos-header sticky top-0 z-40 flex h-16 items-center justify-between gap-2 sm:gap-3 border-b px-3 sm:px-5 lg:px-6 overflow-x-clip">
          <div className="flex min-w-0 shrink items-center gap-2 sm:gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation menu"
              className="flex h-9 w-9 items-center justify-center rounded-[10px] border border-pos-line text-pos-ink/75 hover:bg-pos-tint md:hidden shrink-0"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="hidden min-w-0 max-w-[160px] 2xl:max-w-[200px] shrink xl:block">
              <p className="truncate text-[14px] font-semibold tracking-[-0.02em] text-pos-ink">{snapshot.firm.name}</p>
            </div>
            <ClientPill />
          </div>

          <div className="hidden min-w-0 max-w-[340px] flex-1 px-1 lg:px-3 md:block">
            <button
              type="button"
              onClick={openCommandPalette}
              className="flex h-10 w-full min-w-0 items-center gap-2 rounded-full border border-pos-line bg-pos-surface pl-3.5 pr-2 text-left text-[13px] text-pos-ink/60 transition-colors hover:border-pos-accent/60"
            >
              <Search className="h-4 w-4 shrink-0" />
              <span className="flex-1 truncate">Search or type a command</span>
              <kbd className="hidden shrink-0 rounded-full border border-pos-line px-2 py-0.5 text-[12px] text-pos-ink/60 lg:inline-block">Ctrl K</kbd>
            </button>
          </div>

          <div className="ml-auto flex shrink-0 items-center gap-1.5 sm:gap-2">
            <button type="button" onClick={toggleTheme} aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'} className={iconButtonClass}>
              {dark ? <Sun className="h-[18px] w-[18px]" /> : <Moon className="h-[18px] w-[18px]" />}
            </button>
            <NotificationCenter />
            <ProfileMenu dark={dark} onToggleTheme={toggleTheme} />
          </div>
        </header>

        <main className="flex-1 w-full min-w-0 max-w-full px-3 py-4 pb-20 sm:px-6 sm:py-6 sm:pb-24 lg:px-8 overflow-x-clip">{children}</main>
      </div>

      <CommandPalette />
      <KeyboardShortcuts />
      <SupportWidget />
    </div>
  );
}
