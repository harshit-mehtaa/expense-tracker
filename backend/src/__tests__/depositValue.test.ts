import { describe, it, expect } from 'vitest';
import { fdValueOn } from '../utils/depositValue';

const utc = (iso: string) => new Date(`${iso}T00:00:00Z`);

// ₹1,00,000 at 8% from 1 Apr 2025 to 1 Apr 2027. The 1 Oct 2026 figure (₹1,12,628.46)
// is pinned in frontend/src/__tests__/lib/depositMaths.test.ts too: the two copies of
// fdValueOn must never drift apart.
const cumulative = {
  principal: 100_000, ratePct: 8, payout: 'CUMULATIVE',
  start: utc('2025-04-01'), maturity: utc('2027-04-01'),
};

describe('fdValueOn (backend mirror of frontend lib/depositMaths)', () => {
  it('grows a cumulative FD quarterly, pro rata, to the day', () => {
    expect(fdValueOn(cumulative, utc('2026-10-01'))).toBeCloseTo(112_628.46, 2);
  });

  it('is the principal on or before the start date', () => {
    expect(fdValueOn(cumulative, utc('2025-04-01'))).toBe(100_000);
    expect(fdValueOn(cumulative, utc('2024-01-01'))).toBe(100_000);
  });

  it('stops growing at maturity', () => {
    expect(fdValueOn(cumulative, utc('2027-04-01'))).toBeCloseTo(117_165.94, 2); // 8 quarters at 2%
    expect(fdValueOn(cumulative, utc('2030-01-01'))).toBeCloseTo(117_165.94, 2);
  });

  it("never exceeds the bank's own maturity amount when one is given", () => {
    const bank = { ...cumulative, maturityAmount: 115_000 };
    expect(fdValueOn(bank, utc('2030-01-01'))).toBe(115_000);
    expect(fdValueOn(bank, utc('2026-10-01'))).toBeCloseTo(112_628.46, 2); // below the cap: untouched
  });

  it('keeps an FD that pays interest out at its principal', () => {
    expect(fdValueOn({ ...cumulative, payout: 'QUARTERLY' }, utc('2026-10-01'))).toBe(100_000);
    expect(fdValueOn({ ...cumulative, payout: 'MONTHLY' }, utc('2026-10-01'))).toBe(100_000);
  });
});
