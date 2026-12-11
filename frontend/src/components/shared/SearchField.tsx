import { Search } from 'lucide-react';
import { useCommandPalette } from '@/contexts/CommandPaletteContext';
import { cn } from '@/lib/utils';

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

/**
 * A field-shaped button that opens the ⌘K palette, for a title row (Home has one in the
 * reskin). The shortcut itself works everywhere; AppShell binds it.
 */
export function SearchField({ className }: { className?: string }) {
  const palette = useCommandPalette();
  if (!palette) return null;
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
