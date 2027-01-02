import { Eye, EyeOff } from 'lucide-react';
import { useHideAmounts } from '@/contexts/HideAmountsContext';
import { IconButton } from '@/components/ui/button';
import { cn } from '@/lib/utils';

/**
 * The eye: masks every amount on screen for screen-sharing (see HideAmountsContext).
 * Mounted in TopUtilityBar outside the routed page, which remounts when the eye is
 * pressed (see AppShell), so the button keeps keyboard focus automatically.
 */
export function HideAmountsToggle({ className }: { className?: string }) {
  const { hidden, toggle } = useHideAmounts();
  const Icon = hidden ? EyeOff : Eye;
  return (
    <IconButton
      // One fixed name; aria-pressed carries the state, so a screen reader says
      // "Hide amounts, toggle button, pressed" rather than a name that contradicts it.
      label="Hide amounts"
      aria-pressed={hidden}
      onClick={toggle}
      className={cn(
        className,
        hidden && 'border-primary/40 bg-primary/10 text-primary-text hover:border-primary/40 hover:bg-primary/15 hover:text-primary-text',
      )}
    >
      <Icon className="h-[18px] w-[18px]" strokeWidth={1.8} aria-hidden="true" />
    </IconButton>
  );
}
