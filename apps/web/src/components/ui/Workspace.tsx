'use client';

import Link from 'next/link';
import type { ComponentProps, ReactNode } from 'react';
import { PixelField } from '../landing/primitives';

/**
 * The workspace's building blocks, in the Control Tower's language: one quiet heading per page,
 * white panels on the canvas, ink for the main action, sky and mint for state. Pages compose these
 * instead of styling their own cards, so every screen reads the same way and stays easy to change.
 *
 * Colour meaning, used everywhere:
 *   ink    needs action now (overdue, missing, the primary button)
 *   sky    in progress or worth a look
 *   mint   done, matched, filed
 *   muted  not due, not applicable, informational
 */

export type Tone = 'ink' | 'sky' | 'mint' | 'muted';

const CHIP: Record<Tone, string> = {
  ink: 'bg-pos-ink text-pos-surface',
  sky: 'bg-sky/15 text-sky-deep dark:text-sky',
  mint: 'bg-mint/25 text-[#147a3a] dark:text-mint',
  muted: 'bg-pos-muted text-pos-ink/60',
};

/** A small status label. */
export function Chip({ tone = 'muted', children, className = '' }: { tone?: Tone; children: ReactNode; className?: string }) {
  return <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[11.5px] font-medium ${CHIP[tone]} ${className}`}>{children}</span>;
}

/** Page heading: a short line of context, the title, an optional sentence, and the page's main actions. */
export function PageHead({ kicker, title, description, actions }: { kicker?: ReactNode; title: string; description?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        {kicker && <p className="text-[13px] text-pos-ink/55">{kicker}</p>}
        <h1 className="mt-1 text-[clamp(22px,2vw,28px)] font-semibold leading-tight tracking-[-0.03em] text-pos-ink">{title}</h1>
        {description && <p className="mt-1.5 max-w-3xl text-[13.5px] leading-[1.55] text-pos-ink/60">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

/** A white panel with an optional heading row. */
export function Panel({
  title,
  description,
  actions,
  children,
  id,
  flush = false,
  className = '',
}: {
  title?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  id?: string;
  /** No inner padding, for tables that run edge to edge. */
  flush?: boolean;
  className?: string;
}) {
  return (
    <section className={`pos-card ${flush ? 'overflow-hidden' : 'p-4 sm:p-5'} ${className}`} aria-labelledby={title && id ? id : undefined}>
      {(title || actions) && (
        <div className={`flex flex-wrap items-start justify-between gap-3 ${flush ? 'px-4 pt-4 sm:px-5' : ''} ${children ? 'mb-3' : ''}`}>
          <div className="min-w-0">
            {title && (
              <h2 id={id} className="text-[15px] font-semibold text-pos-ink">
                {title}
              </h2>
            )}
            {description && <p className="mt-0.5 max-w-3xl text-[12.5px] leading-[1.5] text-pos-ink/55">{description}</p>}
          </div>
          {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

type BtnTone = 'primary' | 'secondary' | 'mint' | 'quiet';
const BTN: Record<BtnTone, string> = {
  primary: 'bg-pos-ink text-pos-surface hover:opacity-90',
  secondary: 'border border-pos-line bg-pos-surface text-pos-ink hover:bg-pos-muted',
  mint: 'bg-mint text-[#141416] hover:opacity-90',
  quiet: 'text-pos-ink/65 hover:bg-pos-muted hover:text-pos-ink',
};
const btnClass = (tone: BtnTone, size: 'sm' | 'md') =>
  `inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-full font-medium transition disabled:cursor-not-allowed disabled:opacity-45 ${
    size === 'sm' ? 'h-8 px-3.5 text-[12.5px]' : 'h-9 px-4 text-[13px]'
  } ${BTN[tone]}`;

/** Buttons: primary (one per area), secondary, mint (confirming), quiet (minor). */
export function Btn({ tone = 'secondary', size = 'md', className = '', ...rest }: ComponentProps<'button'> & { tone?: BtnTone; size?: 'sm' | 'md' }) {
  return <button type="button" {...rest} className={`${btnClass(tone, size)} ${className}`} />;
}

export function BtnLink({ tone = 'secondary', size = 'md', className = '', ...rest }: ComponentProps<typeof Link> & { tone?: BtnTone; size?: 'sm' | 'md' }) {
  return <Link {...rest} className={`${btnClass(tone, size)} ${className}`} />;
}

/** A pill switch between views of the same thing. */
export function Segmented<T extends string>({ options, value, onChange, label }: { options: Array<[T, ReactNode]>; value: T; onChange: (v: T) => void; label: string }) {
  return (
    <div className="inline-flex max-w-full overflow-x-auto rounded-full bg-pos-muted p-1" role="group" aria-label={label}>
      {options.map(([id, text]) => (
        <button
          key={id}
          type="button"
          aria-pressed={value === id}
          onClick={() => onChange(id)}
          className={`h-8 shrink-0 whitespace-nowrap rounded-full px-3.5 text-[12.5px] font-medium transition-colors ${value === id ? 'bg-pos-ink text-pos-surface' : 'text-pos-ink/60 hover:text-pos-ink'}`}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

const STAT: Record<Tone | 'plain', string> = {
  ink: 'bg-pos-ink text-pos-surface',
  sky: 'bg-sky text-white dark:text-[#141416]',
  mint: 'bg-mint text-[#141416]',
  muted: 'bg-pos-muted text-pos-ink',
  plain: 'bg-pos-surface text-pos-ink ring-1 ring-inset ring-pos-line',
};

/** The square-pixel texture each tone carries, the same one the homepage blocks use. */
const PIXELS: Record<Tone | 'plain', { color: string; max: number }> = {
  ink: { color: 'currentColor', max: 0.13 }, // the tile's own text colour, so it flips with the theme
  sky: { color: '#ffffff', max: 0.32 },
  mint: { color: '#c9f9d8', max: 0.8 },
  muted: { color: 'currentColor', max: 0.07 },
  plain: { color: '#52b0f8', max: 0.14 },
};

const seedOf = (text: string) => [...text].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % 9973;

/**
 * Background texture for a coloured tile. The tile needs `pixel-host relative overflow-hidden`
 * and its content `relative`, so the squares sit behind the text.
 */
export function TilePixels({ tone, seed }: { tone: Tone | 'plain'; seed: string }) {
  const p = PIXELS[tone];
  return <PixelField seed={seedOf(seed)} count={26} cell={13} cols={18} rows={9} color={p.color} maxOpacity={p.max} />;
}

/** A figure tile. Use at most four in a row, and only for numbers someone acts on. */
export function Stat({ label, value, sub, tone = 'plain' }: { label: string; value: ReactNode; sub?: ReactNode; tone?: Tone | 'plain' }) {
  return (
    <div className={`pixel-host relative flex min-h-[104px] flex-col overflow-hidden rounded-[14px] p-4 ${STAT[tone]}`}>
      <TilePixels tone={tone} seed={label} />
      <span className="relative text-[12.5px] font-medium">{label}</span>
      <span className="relative mt-auto text-[26px] font-semibold leading-none tracking-[-0.03em] tabular-nums">{value}</span>
      {sub && <span className="relative mt-1.5 text-[11.5px] opacity-75">{sub}</span>}
    </div>
  );
}

/** What to show when a list is empty: what it would hold, and how to fill it. */
export function Empty({ children }: { children: ReactNode }) {
  return <div className="rounded-[12px] bg-pos-muted px-4 py-6 text-center text-[13px] leading-[1.55] text-pos-ink/60">{children}</div>;
}

/** A one-line note under a panel or above a table. */
export function Note({ tone = 'muted', children }: { tone?: Tone; children: ReactNode }) {
  const cls = tone === 'ink' ? 'bg-pos-ink text-pos-surface' : tone === 'sky' ? 'bg-sky/10 text-pos-ink' : tone === 'mint' ? 'bg-mint/20 text-pos-ink' : 'bg-pos-muted text-pos-ink/70';
  return <p className={`rounded-[10px] px-3 py-2 text-[12.5px] leading-[1.5] ${cls}`}>{children}</p>;
}
