import { useId, useRef, type ElementType, type KeyboardEvent } from 'react';
import { cn } from '@/lib/utils';

export interface PageTab<T extends string> {
  id: T;
  label: string;
  icon?: ElementType;
  /** A count shown in a small pill after the label ("Deposits 7"). */
  count?: number;
}

/**
 * The mock's pill tabs (a bordered strip of rounded buttons, counts optional) under a page header (Family settings, Accounts & deposits,
 * Investments, Transactions). Selection is the caller's: pages keep it in the URL (?tab=)
 * so Back, reload and links land on the right tab.
 *
 * Follows the ARIA tabs pattern: one tab in the Tab order (the selected one), the arrow
 * keys and Home/End move between tabs and select them, and the selected tab controls the
 * panel the caller renders with `tabPanelProps(panelId, value)`.
 */
export function PageTabs<T extends string>({ tabs, value, onChange, label, panelId }: {
  tabs: readonly PageTab<T>[];
  value: T;
  onChange: (id: T) => void;
  /** Accessible name for the tab list, e.g. "Family settings sections". */
  label: string;
  /** The id of the caller's tabpanel (usePanelId + tabPanelProps). */
  panelId: string;
}) {
  const listRef = useRef<HTMLDivElement>(null);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const at = tabs.findIndex((t) => t.id === value);
    const last = tabs.length - 1;
    const next =
      e.key === 'ArrowRight' ? (at === last ? 0 : at + 1)
        : e.key === 'ArrowLeft' ? (at <= 0 ? last : at - 1)
          : e.key === 'Home' ? 0
            : e.key === 'End' ? last
              : -1;
    if (next < 0) return;
    e.preventDefault();
    onChange(tabs[next].id);
    listRef.current?.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus();
  };

  return (
    <div className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
    <div
      ref={listRef}
      role="tablist"
      aria-label={label}
      onKeyDown={onKeyDown}
      className="inline-flex min-w-max items-center gap-1 rounded-[12px] border border-white/85 bg-white/55 p-1 shadow-card backdrop-blur-md dark:border-border dark:bg-card/80 dark:shadow-none sm:flex sm:w-full"
    >
      {tabs.map((tab) => {
        const selected = value === tab.id;
        const Icon = tab.icon;
        return (
          <button
            key={tab.id}
            id={tabId(panelId, tab.id)}
            type="button"
            role="tab"
            aria-selected={selected}
            aria-controls={selected ? panelId : undefined}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(tab.id)}
            className={cn(
              'inline-flex h-10 shrink-0 items-center gap-2 whitespace-nowrap rounded-[8px] px-3.5 text-[13.5px] font-semibold transition-colors',
              selected
                ? 'bg-card text-primary-text shadow-[0_2px_6px_rgba(35,72,119,0.08)] dark:bg-accent dark:shadow-none'
                : 'text-muted-foreground hover:bg-wash/80 hover:text-foreground',
            )}
          >
            {Icon && <Icon className="h-4 w-4" aria-hidden="true" />}
            {tab.label}
            {tab.count != null && (
              <>
                {' '}
                <span className={cn('rounded-full px-1.5 text-[12px]', selected ? 'bg-primary/10 text-primary-text' : 'bg-muted text-muted-foreground')}>{tab.count}</span>
              </>
            )}
          </button>
        );
      })}
    </div>
    </div>
  );
}

const tabId = (panelId: string, tab: string) => `${panelId}-tab-${tab}`;

/** Props for the panel a PageTabs controls; spread onto the element wrapping its content. */
export function tabPanelProps(panelId: string, selected: string) {
  return { role: 'tabpanel' as const, id: panelId, 'aria-labelledby': tabId(panelId, selected) };
}

/** A document-unique panel id for one PageTabs. */
export function usePanelId(): string {
  return `tabs${useId().replace(/:/g, '')}`;
}
