import { describe, it, expect } from 'vitest';
import { buildTaxInsights, type InsightPerson } from '@/lib/taxInsights';
import { advanceTaxPlan } from '@/lib/taxPlanning';

const summary = (over: Partial<NonNullable<InsightPerson['summary']>> = {}) => ({
  grossSalary: 3_000_000, electedRegime: 'NEW' as const, oldTax: 800000, newTax: 700000,
  oldTaxableIncome: 2_500_000, s80C: 150000, s80D: 50000, nps80Ccd1b: 50000, ...over,
});

describe('buildTaxInsights', () => {
  it('has nothing to say without data', () => {
    expect(buildTaxInsights([{ name: 'Asha', isSelf: true }])).toEqual([]);
  });

  it('praises a family already on the better regime, with the summed saving', () => {
    const cards = buildTaxInsights([
      { name: 'Asha', isSelf: true, summary: summary() },
      { name: 'Ravi', isSelf: false, summary: summary({ oldTax: 100880, newTax: 81900 }) },
    ]);
    expect(cards[0]).toMatchObject({ id: 'regime', kicker: 'Saves ₹1,18,980', title: 'Every earner is on the better regime' });
    expect(cards[0].body).toBe('The new regime costs less for you and Ravi, with the deductions on record.');
  });

  it('asks a member on the costlier regime to switch, and prices it', () => {
    const [card] = buildTaxInsights([{ name: 'Ravi', isSelf: false, summary: summary({ electedRegime: 'OLD', s80C: 0 }) }]);
    expect(card).toMatchObject({ kicker: 'Could save ₹1,00,000', title: 'Switch Ravi to the new regime' });
    expect(card.body).toMatch(/^Ravi’s profile is set to the old regime/);
  });

  it('prompts the next advance-tax instalment with the interest it avoids', () => {
    const advance = advanceTaxPlan({ fy: '2026-27', tax: 200000, tds: 40000, advancePaid: 72000, today: new Date(2026, 11, 5) });
    const cards = buildTaxInsights([{ name: 'Asha', isSelf: true, advance }]);
    expect(cards[0]).toMatchObject({ kicker: 'Avoids about ₹1,440 interest', title: 'Pay Q3 advance tax by 15 Dec' });
    expect(cards[0].body).toContain('₹48,000 covers it.');
  });

  it('flags gains, foreign assets, gold bonds and rent, each linking to where it is handled', () => {
    const cards = buildTaxInsights([{
      name: 'Ravi', isSelf: false,
      capitalGains: { stcg: 242800, ltcg: 686400, totalTaxableGain: 829200 },
      foreignAssetCount: 1,
      sgb: { investments: 172480, gold: 0 },
      rentals: [{ propertyName: 'Nagpur flat', income: 130200 }],
    }]);
    expect(cards.map((c) => [c.kicker, c.action])).toEqual([
      ['₹8,29,200 taxable gains', { label: 'See Schedule CG', tab: 'itr2', schedule: 'cg' }],
      ['Must file Schedule FA', { label: 'See Schedule FA', tab: 'itr2', schedule: 'fa' }],
      ['Taxable about ₹4,312', { label: 'Open Investments', to: '/investments' }],
      ['Taxable ₹1,30,200', { label: 'Open Real estate', to: '/assets?tab=real-estate' }],
    ]);
    expect(cards[1].title).toBe('Ravi holds foreign assets');
  });

  it('counts gold bonds held as investments and as gold, each linking to its own page', () => {
    const cards = buildTaxInsights([{ name: 'Asha', isSelf: true, sgb: { investments: 100000, gold: 200000 } }]);
    expect(cards.map((c) => [c.id, c.kicker, c.action.to])).toEqual([
      ['sgb-investments-Asha', 'Taxable about ₹2,500', '/investments'],
      ['sgb-gold-Asha', 'Taxable about ₹5,000', '/assets?tab=gold'],
    ]);
  });

  it('prices unused old-regime room as the tax it removes, through the slabs', () => {
    const cards = buildTaxInsights([{ name: 'Asha', isSelf: true, summary: summary({ electedRegime: 'OLD', oldTax: 600000, newTax: 700000, s80C: 100000, nps80Ccd1b: 0 }) }]);
    const room = cards.find((c) => c.id.startsWith('room'));
    // ₹1L of room (80C + NPS) wholly in the 30% slab: 31.2% with cess.
    expect(room).toMatchObject({ kicker: 'Saves up to ₹31,200', title: 'Room left in your deductions' });
    expect(room?.body).toMatch(/^80C ₹50,000 and 80CCD\(1B\) ₹50,000 unused/);
  });

  it('does not claim more than the whole tax near the 87A rebate', () => {
    // Taxable ₹6L, ₹2.5L of room: the flat 20.8% would claim ₹52,000; the tax is ₹33,800.
    const cards = buildTaxInsights([{
      name: 'Asha', isSelf: true, parents80D: false,
      summary: summary({ electedRegime: 'OLD', oldTax: 33800, newTax: 40000, oldTaxableIncome: 600_000, s80C: 0, s80D: 25000, nps80Ccd1b: 0 }),
    }]);
    expect(cards.find((c) => c.id.startsWith('room'))?.kicker).toBe('Saves up to ₹33,800');
  });

  it('counts parents’ 80D room only when a parents’ policy exists', () => {
    const base = summary({ electedRegime: 'OLD', oldTax: 600000, newTax: 700000, s80C: 150000, s80D: 25000, nps80Ccd1b: 50000 });
    const without = buildTaxInsights([{ name: 'Asha', isSelf: true, summary: base, parents80D: false }]);
    expect(without.some((c) => c.id.startsWith('room'))).toBe(false);
    const withParents = buildTaxInsights([{ name: 'Asha', isSelf: true, summary: base, parents80D: true }]);
    expect(withParents.find((c) => c.id.startsWith('room'))?.body).toMatch(/^80D ₹25,000 unused/);
  });

  it('asks for the expected total when salary-only planning cannot tell whether advance tax is due', () => {
    const advance = advanceTaxPlan({ fy: '2026-27', tax: 0, tds: 0, advancePaid: 0, today: new Date(2026, 11, 5), partial: true });
    const [card] = buildTaxInsights([{ name: 'Ravi', isSelf: false, advance, otherIncome: ['capital gains', 'rent'] }]);
    expect(card).toMatchObject({ id: 'advance-unknown-Ravi', title: 'Enter Ravi’s expected tax for the year' });
    expect(card.body).toMatch(/^Ravi has capital gains and rent this year/);

    const paidOnly = advanceTaxPlan({ fy: '2026-27', tax: 0, tds: 0, advancePaid: 50000, today: new Date(2026, 11, 5), partial: true });
    const [paidCard] = buildTaxInsights([{ name: 'Asha', isSelf: true, advance: paidOnly, otherIncome: [] }]);
    expect(paidCard.body).toBe('You’ve ₹50,000 of advance tax on record, with no expected total tax entered yet. Enter the expected tax to track quarterly instalments.');
  });

  it('skips the room card on the new regime, where those deductions do not count', () => {
    const cards = buildTaxInsights([{ name: 'Asha', isSelf: true, summary: summary({ s80C: 0 }) }]);
    expect(cards.some((c) => c.id.startsWith('room'))).toBe(false);
  });
});
