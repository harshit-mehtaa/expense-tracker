import { NavLink } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { cn } from '@/lib/utils';
import { MemberAvatar } from '@/components/shared/MemberAvatar';

const ROLE_LABEL = { ADMIN: 'Admin', MEMBER: 'Member' } as const;

/**
 * The user block at the foot of the sidebar, as in the reskin: soft initials, the name,
 * and "My settings · Admin". It is a plain link to My settings, highlighted while there.
 * Log out lives on that page (Devices), as the design has no menu here.
 */
export function UserBlock({ onNavigate }: { onNavigate?: () => void } = {}) {
  const { user } = useAuth();

  // Rendered inside the authenticated shell, but user is null for the moment between
  // mount and session restore (and right after logout): nothing to show yet.
  if (!user) return null;

  return (
    <NavLink
      to="/me"
      onClick={onNavigate}
      className={({ isActive }) =>
        cn(
          'flex w-full min-w-0 items-center gap-3 rounded-xl p-2 text-left transition-colors hover:bg-muted',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          isActive && 'bg-primary/[0.08]',
        )
      }
    >
      <MemberAvatar name={user.name ?? ''} color={user.colorTag} className="h-9 w-9 text-[13px]" />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="break-words text-sm font-semibold text-foreground">{user.name}</span>
        <span className="text-xs text-muted-foreground">My settings · {ROLE_LABEL[user.role]}</span>
      </span>
    </NavLink>
  );
}
