'use client';

import React, { forwardRef, useCallback, useEffect, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';

/**
 * A drop-in replacement for a native <select>: same props, same <option> and <optgroup> children,
 * same onChange event (its target is a real, hidden <select>, so e.target.value, refs and form
 * submission all keep working). The visible part is a button and a listbox in the site's look,
 * in light and dark, with full keyboard use: arrows, Home and End, Enter or Space, Escape, and
 * typing to jump to an option.
 */

type Opt = { value: string; label: string; disabled: boolean; group?: string };

const textOf = (node: React.ReactNode): string =>
  node == null || typeof node === 'boolean'
    ? ''
    : typeof node === 'string' || typeof node === 'number'
      ? String(node)
      : Array.isArray(node)
        ? node.map(textOf).join('')
        : React.isValidElement<{ children?: React.ReactNode }>(node)
          ? textOf(node.props.children)
          : '';

function collect(children: React.ReactNode, group?: string, out: Opt[] = []): Opt[] {
  React.Children.forEach(children, (child) => {
    if (!React.isValidElement<Record<string, unknown>>(child)) return;
    const p = child.props as { value?: unknown; children?: React.ReactNode; disabled?: boolean; label?: string };
    if (child.type === React.Fragment) collect(p.children, group, out);
    else if (child.type === 'optgroup') collect(p.children, String(p.label ?? ''), out);
    else if (child.type === 'option') {
      const label = textOf(p.children);
      out.push({ value: p.value === undefined ? label : String(p.value), label, disabled: !!p.disabled, group });
    }
  });
  return out;
}

export type SelectProps = React.SelectHTMLAttributes<HTMLSelectElement> & {
  /** Classes for the listbox panel. */
  menuClassName?: string;
};

export const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select(
  { children, value, defaultValue, onChange, className = '', menuClassName = '', disabled, id, name, required, form, style, title, onBlur, onFocus, ...rest },
  ref,
) {
  const aria = rest as Record<string, unknown>;
  const options = useMemo(() => collect(children), [children]);
  const controlled = value !== undefined;
  const [inner, setInner] = useState<string>(() => String(defaultValue ?? options[0]?.value ?? ''));
  const current = controlled ? String(value ?? '') : inner;
  const selected = options.find((o) => o.value === current);

  const nativeRef = useRef<HTMLSelectElement>(null);
  useImperativeHandle(ref, () => nativeRef.current as HTMLSelectElement);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const autoId = useId();
  const buttonId = id ?? `sel-${autoId}`;
  const listId = `${buttonId}-list`;

  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [pos, setPos] = useState<{ left: number; top: number; width: number; up: boolean; maxH: number } | null>(null);
  const [host, setHost] = useState<Element | null>(null);
  const typed = useRef({ text: '', at: 0 });

  const place = useCallback(() => {
    const b = buttonRef.current?.getBoundingClientRect();
    if (!b) return;
    const below = window.innerHeight - b.bottom - 8;
    const above = b.top - 8;
    const up = below < 220 && above > below;
    setPos({ left: Math.max(8, Math.min(b.left, window.innerWidth - Math.max(b.width, 200) - 8)), top: up ? b.top - 4 : b.bottom + 4, width: b.width, up, maxH: Math.min(300, Math.max(140, up ? above : below)) });
  }, []);

  const openMenu = useCallback(() => {
    if (disabled) return;
    // Render inside the workspace root so the panel picks up its light or dark tokens.
    setHost(buttonRef.current?.closest('.pos-root') ?? document.body);
    place();
    const i = options.findIndex((o) => o.value === current);
    setActive(i >= 0 ? i : options.findIndex((o) => !o.disabled));
    setOpen(true);
  }, [disabled, place, options, current]);

  const close = useCallback((focus = true) => {
    setOpen(false);
    if (focus) buttonRef.current?.focus();
  }, []);

  const choose = useCallback(
    (i: number) => {
      const o = options[i];
      if (!o || o.disabled) return;
      if (!controlled) setInner(o.value);
      const el = nativeRef.current;
      if (el && o.value !== current) {
        el.value = o.value;
        onChange?.({ target: el, currentTarget: el, type: 'change', nativeEvent: new Event('change'), bubbles: true, preventDefault() {}, stopPropagation() {}, isDefaultPrevented: () => false, isPropagationStopped: () => false, persist() {} } as unknown as React.ChangeEvent<HTMLSelectElement>);
      }
      close();
    },
    [options, controlled, current, onChange, close],
  );

  // Keep the panel attached on scroll and resize; close on a click anywhere else.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!buttonRef.current?.contains(t) && !listRef.current?.contains(t)) close(false);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open, place, close]);

  useLayoutEffect(() => {
    if (open && active >= 0) listRef.current?.querySelector<HTMLElement>(`[data-i="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [open, active]);

  const step = (from: number, dir: 1 | -1) => {
    for (let i = from + dir; i >= 0 && i < options.length; i += dir) if (!options[i].disabled) return i;
    return from;
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (disabled) return;
    if (!open) {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) {
        e.preventDefault();
        openMenu();
      }
      return;
    }
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => step(a, 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => step(a, -1)); }
    else if (e.key === 'Home') { e.preventDefault(); setActive(step(-1, 1)); }
    else if (e.key === 'End') { e.preventDefault(); setActive(step(options.length, -1)); }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); choose(active); }
    else if (e.key === 'Escape') { e.preventDefault(); close(); }
    else if (e.key === 'Tab') close(false);
    else if (e.key.length === 1) {
      const now = Date.now();
      typed.current = { text: (now - typed.current.at < 700 ? typed.current.text : '') + e.key.toLowerCase(), at: now };
      const i = options.findIndex((o) => !o.disabled && o.label.toLowerCase().startsWith(typed.current.text));
      if (i >= 0) setActive(i);
    }
  };

  // Only the classes that size and place the control carry over from the old <select>; the look is the site's own.
  const hasBox = /\b(border|bg-|rounded)/.test(className);

  return (
    <>
      <button
        ref={buttonRef}
        id={buttonId}
        type="button"
        disabled={disabled}
        title={title}
        style={style}
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open && active >= 0 ? `${listId}-${active}` : undefined}
        aria-label={aria['aria-label'] as string | undefined}
        aria-labelledby={aria['aria-labelledby'] as string | undefined}
        aria-describedby={aria['aria-describedby'] as string | undefined}
        aria-invalid={aria['aria-invalid'] as boolean | undefined}
        onClick={() => (open ? close() : openMenu())}
        onKeyDown={onKey}
        onBlur={onBlur as unknown as React.FocusEventHandler<HTMLButtonElement>}
        onFocus={onFocus as unknown as React.FocusEventHandler<HTMLButtonElement>}
        className={`inline-flex min-w-0 items-center justify-between gap-2 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-sky/50 disabled:cursor-not-allowed disabled:opacity-50 ${
          hasBox ? '' : 'h-9 rounded-[10px] border border-pos-line bg-pos-surface px-3 text-[13px] text-pos-ink hover:border-sky/60'
        } ${className} ${open ? 'border-sky' : ''}`}
      >
        <span className={`min-w-0 truncate ${selected ? '' : 'text-pos-ink/50'}`}>{selected?.label ?? options[0]?.label ?? ''}</span>
        <ChevronDown aria-hidden className={`h-3.5 w-3.5 shrink-0 text-pos-ink/50 transition-transform duration-150 ${open ? 'rotate-180' : ''}`} />
      </button>
      {/* After the button, so a wrapping <label> activates the button, not this hidden copy. */}
      <select
        ref={nativeRef}
        aria-hidden
        tabIndex={-1}
        name={name}
        required={required}
        form={form}
        disabled={disabled}
        value={current}
        onChange={() => {}}
        className="sr-only"
      >
        {children}
      </select>
      {open && pos && host &&
        createPortal(
          <div
            ref={listRef}
            id={listId}
            role="listbox"
            aria-labelledby={buttonId}
            style={{ position: 'fixed', left: pos.left, top: pos.up ? undefined : pos.top, bottom: pos.up ? window.innerHeight - pos.top : undefined, minWidth: Math.max(pos.width, 200), maxWidth: `min(480px, calc(100vw - ${pos.left + 8}px))`, maxHeight: pos.maxH }}
            className={`z-[200] overflow-y-auto rounded-[12px] bg-pos-surface p-1 text-[13px] text-pos-ink shadow-[0_12px_32px_-12px_rgba(20,20,22,0.35)] ring-1 ring-pos-line ${menuClassName}`}
          >
            {options.map((o, i) => {
              const isSel = o.value === current;
              const newGroup = o.group && o.group !== options[i - 1]?.group;
              return (
                <React.Fragment key={`${o.group ?? ''}-${o.value}-${i}`}>
                  {newGroup && <p className="px-2.5 pb-1 pt-2 text-[11.5px] font-medium text-pos-ink/50">{o.group}</p>}
                  <div
                    id={`${listId}-${i}`}
                    data-i={i}
                    role="option"
                    aria-selected={isSel}
                    aria-disabled={o.disabled || undefined}
                    onMouseEnter={() => !o.disabled && setActive(i)}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => choose(i)}
                    className={`flex cursor-pointer items-center justify-between gap-3 rounded-[8px] px-2.5 py-2 ${
                      o.disabled ? 'cursor-not-allowed opacity-40' : i === active ? 'bg-pos-muted' : ''
                    } ${isSel ? 'font-semibold text-sky-deep dark:text-sky' : ''}`}
                  >
                    <span className="min-w-0 truncate">{o.label}</span>
                    {isSel && <Check aria-hidden className="h-3.5 w-3.5 shrink-0" />}
                  </div>
                </React.Fragment>
              );
            })}
          </div>,
          host,
        )}
    </>
  );
});
