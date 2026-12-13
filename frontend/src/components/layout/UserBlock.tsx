import { NavLink } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { cn } from '@/lib/utils';
import { MemberAvatar } from '@/components/shared/MemberAvatar';

const ROLE_LABEL = { ADMIN: 'Admin', MEMBER: 'Member' } as const;

/**
 * The user block at the foot of the sidebar, as in the Kosh mock: the avatar, the name,
 * and "Admin, my settings". It is a plain link to My settings, highlighted while there.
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
          'mt-1 flex w-full min-w-0 items-center gap-3 rounded-xl px-2.5 py-2 text-left transition-colors',
          isActive ? 'bg-primary/10' : 'hover:bg-muted',
        )
      }
    >
      <MemberAvatar name={user.name ?? ''} color={user.colorTag} className="h-8 w-8 text-[13px]" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[14px] font-semibold text-foreground">{user.name}</span>
        <span className="block truncate text-[12px] text-muted-foreground">{ROLE_LABEL[user.role]}, my settings</span>
      </span>
      <ChevronRight className="h-[17px] w-[17px] shrink-0 text-muted-foreground" strokeWidth={1.8} aria-hidden="true" />
    </NavLink>
  );
}
