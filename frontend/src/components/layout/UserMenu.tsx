import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { ChevronDown, LogOut, Settings } from 'lucide-react';
import { Link, useMatch } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { useLogout } from '@/hooks/useLogout';
import { cn } from '@/lib/utils';
import { avatarInitial, resolveAvatarColor } from '@/lib/memberAvatar';
import { destructiveMenuItemClass, menuContentClass, menuItemClass } from '@/components/ui/menuItemClasses';

const ROLE_LABEL = { ADMIN: 'Admin', MEMBER: 'Member' } as const;

/**
 * Account menu: the avatar at the top-right corner of the header (who is signed in,
 * Settings, Log out). While on any Settings tab the trigger is highlighted and the item
 * is marked current, standing in for a nav link to Settings.
 */
export function UserMenu() {
  const { user } = useAuth();
  const logout = useLogout();
  const onSettings = useMatch('/settings/*') !== null;

  // Rendered inside the authenticated shell, but user is null for the moment between
  // mount and session restore (and right after logout) — nothing to show yet.
  if (!user) return null;

  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <button
          type="button"
          aria-label={`Account menu for ${user.name}`}
          data-active={onSettings || undefined}
          className={cn(
            'flex h-11 shrink-0 items-center gap-2 rounded-xl border border-border bg-card pl-1.5 pr-2.5 text-left transition-colors hover:border-border-strong',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            onSettings && 'border-primary/40 bg-primary/[0.08]',
          )}
        >
          <span
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[13px] font-bold text-white"
            style={{ backgroundColor: resolveAvatarColor(user.colorTag, '#2343D0') }}
            aria-hidden="true"
          >
            {avatarInitial(user.name ?? '') || 'U'}
          </span>
          <span className="hidden max-w-32 truncate text-sm font-semibold text-foreground xl:block">{user.name}</span>
          <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          side="bottom"
          align="end"
          sideOffset={8}
          className={cn(menuContentClass, 'w-64')}
        >
          <DropdownMenu.Label className="px-2.5 py-2">
            <p className="truncate text-sm font-medium" title={user.name}>{user.name}</p>
            <p className="truncate text-xs text-muted-foreground" title={user.email}>
              {user.email} · {ROLE_LABEL[user.role]}
            </p>
          </DropdownMenu.Label>
          <DropdownMenu.Separator className="my-1 h-px bg-border" />
          {/* A real <a>, so middle-click / open-in-new-tab work. Radix closes the menu
              via the onClick it merges onto the Link; never give this Link an onClick
              that calls preventDefault, or the menu would navigate but stay open. */}
          <DropdownMenu.Item asChild className={menuItemClass}>
            <Link to="/settings" aria-current={onSettings ? 'page' : undefined}>
              <Settings className="h-4 w-4" aria-hidden="true" /> Settings
            </Link>
          </DropdownMenu.Item>
          <DropdownMenu.Separator className="my-1 h-px bg-border" />
          <DropdownMenu.Item className={destructiveMenuItemClass} onSelect={() => { void logout(); }}>
            <LogOut className="h-4 w-4" aria-hidden="true" /> Log out
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
