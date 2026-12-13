import { Moon, Sun } from 'lucide-react';
import { useTheme } from '@/contexts/ThemeContext';
import { IconButton } from '@/components/ui/button';

/** The header's theme button: a sun in dark mode, a moon in light mode. */
export function ThemeToggle({ className }: { className?: string }) {
  const { resolved, toggle } = useTheme();
  const isDark = resolved === 'dark';
  return (
    <IconButton label={isDark ? 'Switch to light mode' : 'Switch to dark mode'} onClick={toggle} className={className}>
      {isDark
        ? <Sun className="h-[19px] w-[19px]" strokeWidth={1.8} aria-hidden="true" />
        : <Moon className="h-[19px] w-[19px]" strokeWidth={1.8} aria-hidden="true" />}
    </IconButton>
  );
}
