import { Moon, Sun } from 'lucide-react';
import { useTheme } from '@/contexts/ThemeContext';
import { cn } from '@/lib/utils';

/** The reskin's square theme button: a sun in dark mode, a moon in light mode. */
export function ThemeToggle({ className }: { className?: string }) {
  const { resolved, toggle } = useTheme();
  const isDark = resolved === 'dark';
  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
      className={cn(
        'flex h-11 w-11 flex-none items-center justify-center rounded-xl border border-border bg-card text-foreground transition-colors hover:border-border-strong',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        className,
      )}
    >
      {isDark
        ? <Sun className="h-[18px] w-[18px]" strokeWidth={1.8} aria-hidden="true" />
        : <Moon className="h-[18px] w-[18px]" strokeWidth={1.8} aria-hidden="true" />}
    </button>
  );
}
