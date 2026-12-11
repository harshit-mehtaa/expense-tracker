import { describe, it, expect } from 'vitest';
import { failedRateChanges, pendingRateChange, rateTypeChip, spreadChip } from '@/components/loans/loanDisplay';
import type { LoanRateChange } from '@/api/loans';

describe('rateTypeChip', () => {
  it('names the rate’s terms, or nothing for a loan never asked', () => {
    expect(rateTypeChip({ rateType: null })).toBeNull();
    expect(rateTypeChip({ rateType: 'FIXED' })).toBe('Fixed');
    expect(rateTypeChip({ rateType: 'FIXED_THEN_FLOATING', fixedUntil: '2029-12-31T00:00:00.000Z' })).toBe('Fixed till Dec 2029');
    expect(rateTypeChip({ rateType: 'FIXED_THEN_FLOATING', fixedUntil: null })).toBe('Fixed, then floating');
    expect(rateTypeChip({ rateType: 'FLOATING', rateBenchmark: 'MCLR' })).toBe('Floating · mclr-linked');
    expect(rateTypeChip({ rateType: 'FLOATING', rateBenchmark: 'TBILL' })).toBe('Floating · t-bill-linked');
    expect(rateTypeChip({ rateType: 'FLOATING', rateBenchmark: 'OTHER' })).toBe('Floating');
    expect(rateTypeChip({ rateType: 'FLOATING', rateBenchmark: null })).toBe('Floating');
  });
});

describe('spreadChip', () => {
  it('needs both the benchmark and the margin', () => {
    expect(spreadChip({ rateBenchmark: 'REPO', rateSpread: 2.75 })).toBe('Repo + 2.75%');
    expect(spreadChip({ rateBenchmark: 'OTHER', rateSpread: 1 })).toBe('Benchmark + 1.00%');
    expect(spreadChip({ rateBenchmark: 'REPO', rateSpread: null })).toBeNull();
    expect(spreadChip({ rateBenchmark: null, rateSpread: 2 })).toBeNull();
  });
});

describe('pending and failed rate changes', () => {
  const c = (over: Partial<LoanRateChange>) => ({ id: 'x', appliedAt: null, failedReason: null, ...over }) as LoanRateChange;
  it('tells a waiting change from one that could not be applied', () => {
    const loan = { rateChanges: [c({ id: 'f', failedReason: 'no' }), c({ id: 'p' }), c({ id: 'a', appliedAt: '2026-01-01' })] };
    expect(pendingRateChange(loan)?.id).toBe('p');
    expect(failedRateChanges(loan).map((x) => x.id)).toEqual(['f']);
    expect(pendingRateChange({})).toBeUndefined();
    expect(failedRateChanges({})).toEqual([]);
  });
});
