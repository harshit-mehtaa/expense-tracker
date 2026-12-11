import { describe, it, expect } from 'vitest';
import { keepPreviousFYOf } from '@/lib/queryPlaceholders';

const q = (queryKey: unknown[]) => ({ queryKey });

describe('keepPreviousFYOf', () => {
  it('keeps the previous FY’s data for the same member scope', () => {
    expect(keepPreviousFYOf('u1')({ n: 1 }, q(['summary', '2025-26', 'u1']))).toEqual({ n: 1 });
    expect(keepPreviousFYOf(undefined)({ n: 1 }, q(['summary', '2025-26', undefined]))).toEqual({ n: 1 });
  });

  it('drops it when the member changed, so one member’s figures never show under another', () => {
    expect(keepPreviousFYOf('u2')({ n: 1 }, q(['summary', '2025-26', 'u1']))).toBeUndefined();
    expect(keepPreviousFYOf(undefined)({ n: 1 }, q(['summary', '2025-26', 'u1']))).toBeUndefined();
  });

  it('has nothing to keep without a previous query', () => {
    expect(keepPreviousFYOf('u1')(undefined, undefined)).toBeUndefined();
    expect(keepPreviousFYOf('u1')({ n: 1 }, q([]))).toBeUndefined();
  });
});
