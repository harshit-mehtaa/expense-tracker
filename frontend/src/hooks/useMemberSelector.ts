import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@/contexts/AuthContext';
import { useViewMember } from '@/contexts/ViewMemberContext';
import api from '@/lib/api';

interface Member {
  id: string;
  name: string;
  colorTag?: string | null;
  isActive?: boolean;
}

/**
 * Family members, plus the admin-only "view as member" state.
 *
 * The member list used to come from `/admin/users` with `enabled: isAdmin`, so a MEMBER
 * got an empty list — and their co-owner dropdown contained only themselves, making a
 * jointly-owned loan or property impossible to record.
 *
 * Everyone now reads `/api/users/members`, which returns only id, name and colour. An
 * ADMIN needs no more than that here either; the richer `/admin/users` payload (email,
 * PAN, last login, counts) belongs to the admin screens that actually use it.
 *
 * `viewUserId` is the app-wide choice from the sidebar's "Showing" switch
 * (ViewMemberContext). Outside that provider it falls back to local state.
 *
 * `viewUserId` remains admin-only. It is gated on `isAdmin` in every consumer, and
 * `resolveTargetUserId` on the server refuses a targetUserId from a non-admin regardless
 * — so a populated member list cannot become a way to read someone else's data.
 */
export function useMemberSelector() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'ADMIN';
  const shared = useViewMember();
  const [localViewUserId, setLocalViewUserId] = useState<string | undefined>(undefined);
  const viewUserId = shared ? shared.viewUserId : localViewUserId;
  const setViewUserId = shared ? shared.setViewUserId : setLocalViewUserId;

  const { data, isLoading: isMembersLoading, isError: isMembersError } = useQuery<Member[]>({
    queryKey: ['family-members'],
    queryFn: () => api.get<{ data: Member[] }>('/users/members').then((r) => r.data.data),
    // Prevent mounting MemberSwitch inside PageHeader from endlessly refetching a failed
    // member list and bouncing pages like AdminHome back into their loader.
    retryOnMount: false,
  });
  // The endpoint already filters to active users; the guard stays for any caller that
  // seeds this from a richer payload. Memoised so `members` keeps its identity between
  // renders: consumers list it in effect deps, and a fresh array re-ran those every render.
  const members = useMemo(() => (data ?? []).filter((m) => m.isActive !== false), [data]);

  return {
    isAdmin,
    viewUserId,
    setViewUserId,
    members,
    isMembersLoading,
    isMembersError,
  };
}
