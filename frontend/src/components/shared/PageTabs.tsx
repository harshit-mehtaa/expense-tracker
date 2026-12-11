import { useId, useRef, type ElementType, type KeyboardEvent } from 'react';
import { cn } from '@/lib/utils';

export interface PageTab<T extends string> {
  id: T;
  label: string;
  icon?: ElementType;
}

/**
 * The reskin's underline tabs under a page header (Family settings, Accounts & deposits,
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
    <div
      ref={listRef}
      role="tablist"
      aria-label={label}
      onKeyDown={onKeyDown}
      className="flex gap-2 overflow-x-auto shadow-[inset_0_-1px_0_hsl(var(--border))]"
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
              'flex shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 px-1 pb-3 pt-1 text-[15px] transition-colors sm:mr-5',
              selected
                ? 'border-primary font-bold text-foreground'
                : 'border-transparent font-medium text-muted-foreground hover:text-foreground',
            )}
          >
            {Icon && <Icon className="h-4 w-4" aria-hidden="true" />}
            {tab.label}
          </button>
        );
      })}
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
