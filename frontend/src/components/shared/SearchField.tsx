import { Search } from 'lucide-react';
import { useCommandPalette } from '@/contexts/CommandPaletteContext';
import { cn } from '@/lib/utils';
import { IconButton } from '@/components/ui/button';

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

/**
 * A button that opens the ⌘K palette. The shortcut itself works everywhere (AppShell binds
 * it); this is the visible way in. `compact` is the header's square icon button, as Home
 * uses it; otherwise it is shaped like a search field.
 */
export function SearchField({ className, compact }: { className?: string; compact?: boolean }) {
  const palette = useCommandPalette();
  if (!palette) return null;
  if (compact) {
    return (
      <IconButton
        label="Search or quick add"
        title={`Search or quick add (${isMac ? '⌘K' : 'Ctrl K'})`}
        onClick={palette.open}
        className={className}
      >
        <Search className="h-[19px] w-[19px]" strokeWidth={1.8} aria-hidden="true" />
      </IconButton>
    );
  }
  return (
    <button
      type="button"
      onClick={palette.open}
      aria-label="Search or quick add"
      className={cn(
        'flex h-11 min-w-0 items-center gap-2.5 rounded-xl border border-border bg-card pl-3.5 pr-2 text-left text-faint transition-colors hover:border-border-strong',
        className,
      )}
    >
      <Search className="h-[18px] w-[18px] shrink-0" strokeWidth={1.8} aria-hidden="true" />
      <span className="min-w-0 flex-1 truncate text-sm">Search, or type “450 swiggy dinner”</span>
      <kbd className="hidden rounded-md border border-border-strong px-1.5 py-0.5 font-sans text-xs text-muted-foreground sm:inline">
        {isMac ? '⌘K' : 'Ctrl K'}
      </kbd>
    </button>
  );
}
