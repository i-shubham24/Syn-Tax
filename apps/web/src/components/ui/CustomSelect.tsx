'use client';

import React, { forwardRef, SelectHTMLAttributes, useState, useRef, useEffect } from 'react';
import { ChevronDown, Check } from 'lucide-react';
import { Select } from './Select';

export interface CustomSelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  label?: string;
  wrapperClassName?: string;
  iconClassName?: string;
  variant?: 'pill' | 'form' | 'table';
}

/** The site's select: the drop-in Select with this file's size variants. */
export const CustomSelect = forwardRef<HTMLSelectElement, CustomSelectProps>(
  ({ className = '', wrapperClassName = '', iconClassName: _icon, variant = 'form', children, ...props }, ref) => {
    const size =
      variant === 'pill'
        ? 'h-9 rounded-full pl-3.5 pr-3 text-[13px]'
        : variant === 'table'
          ? 'h-7 rounded-[8px] pl-2 pr-2 text-xs'
          : 'h-9 rounded-[10px] pl-3 pr-3 text-[13px]';
    return (
      <div className={`relative inline-flex items-center ${wrapperClassName}`}>
        <Select ref={ref} className={`border border-pos-line bg-pos-surface text-pos-ink hover:border-sky/60 ${size} ${className}`} {...props}>
          {children}
        </Select>
      </div>
    );
  }
);

CustomSelect.displayName = 'CustomSelect';

export interface DropdownOption {
  value: string;
  label: string;
  badge?: string;
  description?: string;
}

export interface CustomDropdownProps {
  options: DropdownOption[];
  value: string;
  onChange: (val: string) => void;
  placeholder?: string;
  className?: string;
  buttonClassName?: string;
  menuClassName?: string;
  variant?: 'pill' | 'form' | 'table';
  id?: string;
}

/**
 * Rich Interactive Dropdown with floating popover, active indicators, and keyboard accessibility.
 */
export function CustomDropdown({
  options,
  value,
  onChange,
  placeholder = 'Select option',
  className = '',
  buttonClassName = '',
  menuClassName = '',
  variant = 'form',
  id,
}: CustomDropdownProps) {
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const selectedOption = options.find((opt) => opt.value === value);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  let buttonVariantStyle = 'h-9 rounded-lg px-3 text-xs font-mono';
  if (variant === 'pill') {
    buttonVariantStyle = 'h-9 rounded-full px-3.5 text-[13px] font-sans';
  } else if (variant === 'table') {
    buttonVariantStyle = 'h-7 rounded px-2 text-xs font-mono';
  }

  return (
    <div ref={containerRef} className={`relative inline-block ${className}`}>
      <button
        id={id}
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        className={`flex items-center justify-between gap-2 border border-pos-line bg-pos-surface text-pos-ink outline-none transition-colors hover:border-sky/60 focus-visible:ring-2 focus-visible:ring-sky/50 cursor-pointer w-full text-left font-medium ${buttonVariantStyle} ${buttonClassName}`}
      >
        <span className="truncate">
          {selectedOption ? selectedOption.label : placeholder}
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 shrink-0 text-pos-ink/50 transition-transform duration-150 ${
            isOpen ? 'rotate-180' : ''
          }`}
        />
      </button>

      {isOpen && (
        <div
          role="listbox"
          className={`absolute right-0 sm:left-0 sm:right-auto top-full z-50 mt-1 min-w-[200px] max-w-[calc(100vw-2rem)] max-h-60 overflow-y-auto rounded-[12px] bg-pos-surface p-1 text-pos-ink shadow-[0_12px_32px_-12px_rgba(20,20,22,0.35)] ring-1 ring-pos-line ${menuClassName}`}
        >
          {options.map((opt) => {
            const isSelected = opt.value === value;
            return (
              <button
                key={opt.value}
                type="button"
                role="option"
                aria-selected={isSelected}
                onClick={() => {
                  onChange(opt.value);
                  setIsOpen(false);
                }}
                className={`flex w-full items-center justify-between gap-2 rounded-[8px] px-2.5 py-2 text-[13px] text-left transition-colors cursor-pointer ${
                  isSelected
                    ? 'font-semibold text-sky-deep dark:text-sky'
                    : 'hover:bg-pos-muted'
                }`}
              >
                <div className="flex flex-col truncate">
                  <span className="truncate">{opt.label}</span>
                  {opt.description && (
                    <span className="text-[12px] text-pos-ink/55 truncate">
                      {opt.description}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {opt.badge && (
                    <span className="text-[11px] px-1.5 py-0.2 rounded-full bg-mint/25 text-[#147a3a] dark:text-mint">
                      {opt.badge}
                    </span>
                  )}
                  {isSelected && <Check className="w-3.5 h-3.5" />}
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
