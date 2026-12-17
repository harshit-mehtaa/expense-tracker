import { describe, it, expect, afterEach } from 'vitest';
import { setAmountsHidden } from '@/lib/indianFormat';
import { buildIcs, buildTaxCalendar, icsEscape, icsFold, listNames } from '@/lib/taxCalendar';
import { advanceTaxPlan } from '@/lib/taxPlanning';

const today = new Date(2026, 11, 5);
const plan = (advancePaid: number, tax = 200000) => advanceTaxPlan({ fy: '2026-27', tax, tds: 40000, advancePaid, today });

describe('buildTaxCalendar', () => {
  afterEach(() => setAmountsHidden(false));

  it('masks amounts on screen while hidden, but never in a calendar file', () => {
    setAmountsHidden(true);
    const args = { fy: '2026-27', today, advance: [{ name: 'Asha', personId: 'u-asha', plan: plan(72000) }], oldRegimeNames: [] };
    expect(buildTaxCalendar(args).find((r) => r.id.startsWith('advance') && r.status === 'due')!.note).toBe('₹•••• · in 10 days');
    expect(buildTaxCalendar({ ...args, forFile: true }).find((r) => r.id.startsWith('advance') && r.status === 'due')!.note)
      .toBe('₹48,000 · in 10 days');
  });

  it('derives advance-tax rows from what is paid, and highlights the next one as due', () => {
    const rows = buildTaxCalendar({ fy: '2026-27', today, advance: [{ name: 'Asha', personId: 'u-asha', plan: plan(72000) }], oldRegimeNames: [] });
    const adv = rows.filter((r) => r.id.startsWith('advance'));
    expect(adv.map((r) => [r.title, r.status])).toEqual([
      ['Advance tax · Q1 (15%)', 'done'],
      ['Advance tax · Q2 (45%)', 'done'],
      ['Advance tax · Q3 (75%)', 'due'],
      ['Advance tax · Q4 (100%)', 'upcoming'],
    ]);
    expect(adv[2].note).toBe('₹48,000 · in 10 days');
  });

  it('marks every advance-tax row not needed when nobody owes it', () => {
    const rows = buildTaxCalendar({ fy: '2026-27', today, advance: [{ name: 'Asha', personId: 'u-asha', plan: plan(0, 45000) }], oldRegimeNames: [] });
    expect(rows.filter((r) => r.id.startsWith('advance')).map((r) => r.status)).toEqual(Array(4).fill('not-needed'));
  });

  it('names the earner on each row when more than one owes advance tax', () => {
    const rows = buildTaxCalendar({
      fy: '2026-27', today,
      advance: [{ name: 'Asha', personId: 'u-asha', plan: plan(0) }, { name: 'Ravi', personId: 'u-ravi', plan: plan(0) }],
      oldRegimeNames: [],
    });
    expect(rows.filter((r) => r.title.endsWith('· Ravi'))).toHaveLength(4);
    // Row ids carry the person's id, not their first name, so two people called the same
    // never collide.
    expect(rows.filter((r) => r.id.endsWith('-u-ravi')).map((r) => r.id)).toEqual(
      ['advance-Q1-u-ravi', 'advance-Q2-u-ravi', 'advance-Q3-u-ravi', 'advance-Q4-u-ravi'],
    );
  });

  it('never says "not needed" when the plan covers salary only and other income exists', () => {
    const partial = advanceTaxPlan({ fy: '2026-27', tax: 0, tds: 0, advancePaid: 0, today, partial: true });
    const rows = buildTaxCalendar({
      fy: '2026-27', today, advance: [{ name: 'Ravi', personId: 'u-ravi', plan: partial }], oldRegimeNames: [],
    });
    const adv = rows.filter((r) => r.id.startsWith('advance'));
    expect(adv).toHaveLength(4);
    expect(adv.map((r) => r.status)).toEqual(['past', 'past', 'due', 'upcoming']);
    expect(adv.every((r) => r.note === 'Plan covers salary only · enter Ravi’s expected total tax')).toBe(true);

    const mine = buildTaxCalendar({
      fy: '2026-27', today, advance: [{ name: 'Asha', personId: 'u-asha', isSelf: true, plan: partial }], oldRegimeNames: [],
    });
    expect(mine.find((r) => r.id === 'advance-Q3-u-asha')!.note).toBe('Plan covers salary only · enter your expected total tax');
  });

  it('says a salary-only figure is salary only when it is already owed', () => {
    const owed = advanceTaxPlan({ fy: '2026-27', tax: 200000, tds: 40000, advancePaid: 0, today, partial: true });
    const rows = buildTaxCalendar({
      fy: '2026-27', today, advance: [{ name: 'Asha', personId: 'u-asha', plan: owed }], oldRegimeNames: [],
    });
    expect(rows.find((r) => r.id === 'advance-Q4-u-asha')!.note).toBe('₹40,000 · salary only so far');
  });

  it('mentions advance tax on record in not-needed and unknown calendar notes', () => {
    const notNeeded = advanceTaxPlan({ fy: '2026-27', tax: 5000, tds: 0, advancePaid: 25000, today });
    const r1 = buildTaxCalendar({ fy: '2026-27', today, advance: [{ name: 'Asha', personId: 'u-asha', plan: notNeeded }], oldRegimeNames: [] });
    expect(r1.find((r) => r.id === 'advance-Q1')!.note).toContain('₹25,000 on record');

    const unknown = advanceTaxPlan({ fy: '2026-27', tax: 0, tds: 0, advancePaid: 30000, today, partial: true });
    const r2 = buildTaxCalendar({ fy: '2026-27', today, advance: [{ name: 'Asha', personId: 'u-asha', isSelf: true, plan: unknown }], oldRegimeNames: [] });
    expect(r2.find((r) => r.id === 'advance-Q3-u-asha')!.note).toContain('₹30,000 on record');
  });

  it('only asks for proofs and tax-saving payments from someone on the old regime', () => {
    const none = buildTaxCalendar({ fy: '2026-27', today, advance: [], oldRegimeNames: [] });
    expect(none.find((r) => r.id === 'proofs')?.status).toBe('not-needed');
    const some = buildTaxCalendar({ fy: '2026-27', today, advance: [], oldRegimeNames: ['Ravi'] });
    expect(some.find((r) => r.id === 'tax-saving')).toMatchObject({ status: 'upcoming', note: 'Matters for Ravi, on the old regime' });
  });

  it('calls a past date "Past", never "Done", when the app cannot know it was done', () => {
    const rows = buildTaxCalendar({ fy: '2026-27', today, advance: [], oldRegimeNames: [] });
    expect(rows.find((r) => r.id === 'itr-last')).toMatchObject({ title: 'File ITR for 2025–26', status: 'past' });
    expect(rows.find((r) => r.id === 'belated-last')?.status).toBe('due'); // 31 Dec, 26 days out
    expect(rows.find((r) => r.id === 'itr-this')).toMatchObject({ title: 'File ITR for 2026–27', status: 'upcoming' });
  });

  it('sorts by date, from June to the July filing deadline', () => {
    const rows = buildTaxCalendar({ fy: '2026-27', today, advance: [], oldRegimeNames: [] });
    const times = rows.map((r) => r.date.getTime());
    expect(times).toEqual([...times].sort((a, b) => a - b));
    expect(rows[0].date.getMonth()).toBe(5);
    expect(rows[rows.length - 1].date).toEqual(new Date(2027, 6, 31));
  });
});

describe('listNames', () => {
  it('joins with commas and a final "and"', () => {
    expect(listNames(['A'])).toBe('A');
    expect(listNames(['A', 'B', 'C'])).toBe('A, B and C');
  });
});

describe('iCalendar', () => {
  it('escapes TEXT values', () => {
    expect(icsEscape('a, b; c\\d\ne')).toBe('a\\, b\\; c\\\\d\\ne');
  });

  it('folds long lines at 75 octets without splitting a multi-byte character', () => {
    const line = `SUMMARY:${'₹'.repeat(40)}`;
    const folded = icsFold(line);
    const enc = new TextEncoder();
    for (const part of folded.split('\r\n')) expect(enc.encode(part).length).toBeLessThanOrEqual(75);
    expect(folded.split('\r\n ').join('')).toBe(line);
  });

  it('writes one all-day VEVENT per deadline with CRLF line endings', () => {
    const ics = buildIcs(
      [{ id: 'advance-Q3-u-asha', date: new Date(2026, 11, 15), title: 'Advance tax · Q3 (75%)', note: '₹48,000, in 10 days' }],
      '2026-27',
      new Date(Date.UTC(2026, 11, 5, 6, 30, 0)),
    );
    expect(ics.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\n')).toBe(true);
    expect(ics).toContain('DTSTART;VALUE=DATE:20261215\r\n');
    expect(ics).toContain('DTEND;VALUE=DATE:20261216\r\n');
    expect(ics).toContain('DTSTAMP:20261205T063000Z\r\n');
    // Keyed on year and event (which carries the person id), never the date: a moved due
    // date then updates the event instead of adding a second one.
    expect(ics).toContain('UID:2026-27-advance-Q3-u-asha@family-finance\r\n');
    expect(ics).toContain('DESCRIPTION:₹48\\,000\\, in 10 days\r\n');
    expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true);
    expect(ics.replace(/\r\n/g, '')).not.toMatch(/\n/);
  });
});
