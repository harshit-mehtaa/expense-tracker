import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { useAuth } from './AuthContext';

/**
 * Whose money the app is showing: the whole family (`undefined`) or one member's id.
 *
 * One app-wide choice, made in the sidebar's "Showing" switch, rather than a set of chips
 * on every page that each forgot the choice on navigation. Admin-only in effect: every
 * consumer gates on `isAdmin`, and the server's resolveTargetUserId refuses a
 * targetUserId from a non-admin regardless.
 *
 * The choice is dropped when the signed-in user changes, so a sign-out followed by a
 * different sign-in never inherits the previous person's view.
 */
interface ViewMemberValue {
  viewUserId: string | undefined;
  setViewUserId: (id: string | undefined) => void;
}

const ViewMemberContext = createContext<ViewMemberValue | null>(null);

export function ViewMemberProvider({ children, initialViewUserId }: { children: ReactNode; initialViewUserId?: string }) {
  const { user } = useAuth();
  const [viewUserId, setViewUserId] = useState<string | undefined>(initialViewUserId);
  const userId = user?.id;

  const [seenUserId, setSeenUserId] = useState(userId);
  useEffect(() => {
    if (userId !== seenUserId) {
      setSeenUserId(userId);
      // The first sign-in after a cold load is not a switch of person.
      if (seenUserId !== undefined) setViewUserId(undefined);
    }
  }, [userId, seenUserId]);

  return <ViewMemberContext.Provider value={{ viewUserId, setViewUserId }}>{children}</ViewMemberContext.Provider>;
}

/** The app-wide view, or null outside a provider (useMemberSelector then keeps its own). */
export function useViewMember(): ViewMemberValue | null {
  return useContext(ViewMemberContext);
}
