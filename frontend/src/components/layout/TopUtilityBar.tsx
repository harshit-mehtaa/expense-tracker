import { NavLink } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { HideAmountsToggle } from '@/components/shared/HideAmountsToggle';
import { ThemeToggle } from '@/components/shared/ThemeToggle';
import { RemindersBell } from '@/components/shared/RemindersBell';
import { MemberAvatar } from '@/components/shared/MemberAvatar';
import { cn } from '@/lib/utils';

/**
 * Top-right global utility strip (Eye · Theme · Reminders Bell · Profile Avatar),
 * matching the Signature reference layout. Mounted in AppShell outside <Outlet> so
 * toggling Hide amounts remounts the page underneath without moving keyboard focus off
 * the eye button.
 */
export function TopUtilityBar() {
  const { user } = useAuth();

  return (
    <div
      data-utility-bar=""
      className="flex items-center justify-end gap-1.5 pt-3 print:hidden"
    >
      <HideAmountsToggle className="h-11 w-11 border-transparent bg-transparent hover:border-border hover:bg-card sm:h-9 sm:w-9" />
      <ThemeToggle className="h-11 w-11 border-transparent bg-transparent hover:border-border hover:bg-card sm:h-9 sm:w-9" />
      <RemindersBell className="h-11 w-11 border-transparent bg-transparent hover:border-border hover:bg-card sm:h-9 sm:w-9" />
      {user && (
        <NavLink
          to="/me"
          aria-label="My settings"
          title={`${user.name} · My settings`}
          className={({ isActive }) =>
            cn(
              'ml-1 inline-flex h-11 w-11 items-center justify-center rounded-full transition-shadow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:h-9 sm:w-9',
              isActive && 'ring-2 ring-primary ring-offset-2 ring-offset-background',
            )
          }
        >
          <MemberAvatar name={user.name ?? ''} color={user.colorTag} className="h-9 w-9 text-[13px]" />
        </NavLink>
      )}
    </div>
  );
}
