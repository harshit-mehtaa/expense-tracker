import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { MoreHorizontal, type LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import { destructiveMenuItemClass, menuContentClass, menuItemClass } from '@/components/ui/menuItemClasses';

export interface MenuAction {
  label: string;
  onSelect: () => void;
  icon?: LucideIcon;
  destructive?: boolean;
}

/**
 * The "⋯" menu on an account card or deposit row. The reskin draws these cards with no
 * buttons on them, so everything one can do to an account (reconcile, opening balance,
 * statement balance, reveal the number, edit, delete) sits behind this one control.
 */
export function ActionsMenu({ label, actions, className }: {
  /** Accessible name of the trigger, e.g. "Actions for HDFC Bank". */
  label: string;
  actions: MenuAction[];
  className?: string;
}) {
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <button
          type="button"
          aria-label={label}
          title={label}
          className={cn(
            'flex h-8 w-8 flex-none items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:bg-muted',
            className,
          )}
        >
          <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" sideOffset={6} className={cn(menuContentClass, 'min-w-[220px]')}>
          {actions.map(({ label: itemLabel, onSelect, icon: Icon, destructive }, i) => (
            <DropdownMenu.Item
              key={`${i}-${itemLabel}`}
              onSelect={onSelect}
              className={destructive ? destructiveMenuItemClass : menuItemClass}
            >
              {Icon && <Icon className="h-4 w-4" aria-hidden="true" />}
              {itemLabel}
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
