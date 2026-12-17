/**
 * Home's FY card: the twelve months of a financial year, where today falls in it, the
 * family's advance tax by quarter and the year's other dates. Pure: the page passes in
 * today, each earner's advance-tax plan and the insurance policies in view.
 *
 * Dates are local calendar days, as lib/taxPlanning counts them, so a quarter here is
 * "due in N days" exactly when the Tax Centre says so. The rest of Home reads the IST
 * calendar; in a browser outside IST the two can be a day apart around midnight, as the
 * Tax Centre already is. The app is for Indian families, so that is accepted.
 */
import { type AdvanceTaxPlan, daysBetween, fyStartYear } from './taxPlanning';
import { asLocalDate, premiumDueDates } from './premiumSchedule';
import { DUE_SOON_DAYS } from './taxCalendar';

const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** The column (0 = April … 11 = March) of a local date's month. */
const colOf = (d: Date) => (d.getMonth() + 9) % 12;

export interface TimelineMonth {
  label: string;
  year: number;
  state: 'past' | 'current' | 'future';
}

export type QuarterStatus = 'paid' | 'due' | 'overdue' | 'upcoming' | 'not-needed' | 'unknown';

export interface TimelineQuarter {
  key: 'Q1' | 'Q2' | 'Q3' | 'Q4';
  date: Date;
  col: number;
  /**
   * Paid: the instalment, summed over every earner who owes advance tax. Otherwise what
   * is still owed of it: a share an earner has already covered does not count.
   */
  amount: number;
  status: QuarterStatus;
  daysLeft: number;
  /** Multi-member owed state: how many owing earners have already covered this quarter. */
  paidCount?: number;
  owingCount?: number;
}

export interface TimelineAdvance {
  /**
   * owed: someone owes it; not-needed: nobody does; unknown: only salary-only plans, or
   * the people to count could not be read.
   */
  state: 'owed' | 'not-needed' | 'unknown';
  /** Advance tax on record: for owing earners when owed (unclamped), else across all plans. */
  paid: number;
  /** When owed, advance tax recorded by members who do not themselves owe advance tax. */
  otherPaid: number;
  /** The year's advance tax, of those who owe it. */
  total: number;
  /** Someone's plan covers salary only, so the figures may be low. */
  partial: boolean;
  quarters: TimelineQuarter[];
}

export interface TimelineOther {
  id: string;
  date: Date;
  title: string;
  sub: string;
  col: number;
  /** Columns the card spans: two, or one in the last column. */
  span: number;
  /** Which line of the "Other dates" row it sits on, so cards never overlap. */
  lane: number;
  daysLeft: number;
}

export interface TimelinePolicy {
  id: string;
  providerName: string;
  policyName: string;
  premiumFrequency: string;
  premiumDueDate?: number | null;
  startDate: string;
  endDate?: string | null;
}

export interface FYTimeline {
  isCurrent: boolean;
  /** 1-based day of the year today, or null for another year. */
  dayOfFY: number | null;
  daysInFY: number;
  currentCol: number | null;
  /** Today as a share of the year's width (0–1), or null for another year. */
  todayPos: number | null;
  months: TimelineMonth[];
  advance: TimelineAdvance;
  others: TimelineOther[];
  /** Lines the "Other dates" row needs. */
  lanes: number;
}

const QUARTER_DATES: Array<{ key: TimelineQuarter['key']; month: number; endYear: boolean }> = [
  { key: 'Q1', month: 5, endYear: false },
  { key: 'Q2', month: 8, endYear: false },
  { key: 'Q3', month: 11, endYear: false },
  { key: 'Q4', month: 2, endYear: true },
];

/** What one earner still owes of instalment `i`: its share less what their payments cover. */
function stillOwed(p: AdvanceTaxPlan, i: number): number {
  const before = i > 0 ? p.instalments[i - 1].cumulativeAmount : 0;
  return Math.max(p.instalments[i].cumulativeAmount - Math.max(p.advancePaid, before), 0);
}

function advanceOf(plans: AdvanceTaxPlan[], start: number, today: Date, unknownPeople: boolean): TimelineAdvance {
  const owing = plans.filter((p) => p.needed);
  // Planned from salary alone while other income exists: the figures are a floor.
  const partial = plans.some((p) => p.partial);
  const state: TimelineAdvance['state'] = owing.length > 0 ? 'owed' : partial || unknownPeople ? 'unknown' : 'not-needed';
  let dueTaken = false;
  const quarters = QUARTER_DATES.map((q, i): TimelineQuarter => {
    // Every plan for a year shares its due dates (the seeded ones when present).
    const date = plans[0]?.instalments[i]?.dueDate ?? new Date(q.endYear ? start + 1 : start, q.month, 15);
    const daysLeft = daysBetween(today, date);
    const col = colOf(date);
    if (state !== 'owed') return { key: q.key, date, col, amount: 0, status: state, daysLeft };
    const statuses = owing.map((p) => p.instalments[i].status);
    const paidCount = statuses.filter((x) => x === 'paid').length;
    const owingCount = owing.length;
    let status: QuarterStatus;
    if (statuses.every((x) => x === 'paid')) status = 'paid';
    else if (daysLeft < 0) status = 'overdue';
    // As the Tax Centre calendar: due within DUE_SOON_DAYS, and only the nearest quarter.
    else if (!dueTaken && daysLeft <= DUE_SOON_DAYS) { status = 'due'; dueTaken = true; }
    else status = 'upcoming';
    const amount = status === 'paid'
      ? owing.reduce((t, p) => t + p.instalments[i].amount, 0)
      : owing.reduce((t, p) => t + stillOwed(p, i), 0);
    return { key: q.key, date, col, amount, status, daysLeft, paidCount, owingCount };
  });
  const paid = state === 'owed'
    ? owing.reduce((t, p) => t + p.advancePaid, 0)
    : plans.reduce((t, p) => t + p.advancePaid, 0);
  const otherPaid = state === 'owed'
    ? plans.filter((p) => !p.needed).reduce((t, p) => t + p.advancePaid, 0)
    : 0;
  return {
    state,
    paid,
    otherPaid,
    total: owing.reduce((t, p) => t + p.beyondTds, 0),
    partial: state === 'owed' && partial,
    quarters,
  };
}

/**
 * Yearly policies' dates inside the year, from their premium schedule: a renewal, or the
 * start for one bought this year. A policy's last day is when cover ends, not renews.
 */
function renewals(policies: TimelinePolicy[], start: number): Array<{ id: string; date: Date; title: string; sub: string }> {
  const fyStart = new Date(Date.UTC(start, 3, 1));
  const fyEnd = new Date(Date.UTC(start + 1, 2, 31));
  return policies
    .filter((p) => p.premiumFrequency === 'ANNUALLY')
    .flatMap((p) => {
      const ends = p.endDate ? istDay(p.endDate) : null;
      return premiumDueDates(p, fyEnd)
        .map((d, k) => ({ d, k }))
        .filter(({ d }) => d >= fyStart && (ends === null || d.getTime() !== ends))
        .map(({ d, k }) => ({ id: `renew-${p.id}-${k}`, date: asLocalDate(d), title: k === 0 ? 'Cover starts' : 'Cover renews', sub: p.providerName }));
    });
}

/** The IST calendar day of an instant, as UTC midnight: how premiumSchedule stores dates. */
function istDay(value: string): number {
  const d = new Date(new Date(value).getTime() + 5.5 * 60 * 60 * 1000);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

const fyLabel = (startYear: number) => `${startYear}–${String(startYear + 1).slice(-2)}`;

export function buildFYTimeline(opts: {
  fy: string;
  today: Date;
  /** One per earner with a plan (lib/taxPlanning's advanceTaxPlan). */
  plans: AdvanceTaxPlan[];
  policies: TimelinePolicy[];
  /** Someone files under the old regime, so the 31 March investing deadline matters. */
  anyOldRegime: boolean;
  /** Whose tax counts could not be read (the member list failed): never say "not needed". */
  unknownPeople?: boolean;
}): FYTimeline {
  const { fy, today, plans, policies, anyOldRegime, unknownPeople = false } = opts;
  const start = fyStartYear(fy);
  const first = new Date(start, 3, 1);
  const daysInFY = daysBetween(first, new Date(start + 1, 3, 1));
  const day = daysBetween(first, today) + 1;
  const isCurrent = day >= 1 && day <= daysInFY;
  const currentCol = isCurrent ? colOf(today) : null;
  const daysInMonth = new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate();

  const months = Array.from({ length: 12 }, (_, i): TimelineMonth => {
    const year = i < 9 ? start : start + 1;
    const state = currentCol !== null
      ? (i < currentCol ? 'past' : i === currentCol ? 'current' : 'future')
      : (day > daysInFY ? 'past' : 'future');
    return { label: MONTH_SHORT[(i + 3) % 12], year, state };
  });

  const dated = [
    { id: 'itr-last', date: new Date(start, 6, 31), title: 'ITR deadline', sub: `For FY ${fyLabel(start - 1)}` },
    ...renewals(policies, start),
    ...(anyOldRegime ? [{ id: 'invest-close', date: new Date(start + 1, 2, 31), title: '80C, 80D close', sub: 'Last day to invest' }] : []),
  ].sort((a, b) => a.date.getTime() - b.date.getTime());

  // Each card takes the first line where its columns are free.
  const laneEnds: number[] = [];
  const others = dated.map((o): TimelineOther => {
    const col = colOf(o.date);
    const span = col < 11 ? 2 : 1;
    let lane = laneEnds.findIndex((end) => end <= col);
    if (lane === -1) lane = laneEnds.length;
    laneEnds[lane] = col + span;
    return { ...o, col, span, lane, daysLeft: daysBetween(today, o.date) };
  });

  return {
    isCurrent,
    dayOfFY: isCurrent ? day : null,
    daysInFY,
    currentCol,
    todayPos: currentCol !== null ? (currentCol + (today.getDate() - 1) / daysInMonth) / 12 : null,
    months,
    advance: advanceOf(plans, start, today, unknownPeople),
    others,
    lanes: laneEnds.length,
  };
}
