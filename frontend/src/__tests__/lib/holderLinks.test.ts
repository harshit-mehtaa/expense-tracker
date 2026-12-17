import { describe, it, expect, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import { noteUnlinkedPayments } from '@/lib/holderLinks';

describe('noteUnlinkedPayments', () => {
  it('says nothing and refreshes nothing when no payment was unlinked', () => {
    const qc = new QueryClient();
    const spy = vi.spyOn(qc, 'invalidateQueries');
    expect(noteUnlinkedPayments(qc, undefined)).toBeNull();
    expect(noteUnlinkedPayments(qc, 0)).toBeNull();
    expect(spy).not.toHaveBeenCalled();
  });

  it('counts the unlinked payments and refreshes the lists they appear in', () => {
    const qc = new QueryClient();
    const spy = vi.spyOn(qc, 'invalidateQueries');
    expect(noteUnlinkedPayments(qc, 1)).toBe('1 payment by a removed co-owner was unlinked and counts as spending again.');
    expect(noteUnlinkedPayments(qc, 4)).toBe('4 payments by removed co-owners were unlinked and count as spending again.');
    expect(spy).toHaveBeenCalledWith({ queryKey: ['transactions'] });
    // Accounts and loans don't move: only the links did.
    expect(spy).not.toHaveBeenCalledWith({ queryKey: ['accounts'] });
  });
});
