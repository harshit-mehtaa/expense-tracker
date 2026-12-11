/**
 * The Tax calendar tab's deadlines for one financial year, and the .ics file its
 * "Add to my calendar" button downloads. Pure: the page passes in today and the plans.
 *
 * Filing dates are the statutory ones (CBDT can extend them). Where the app holds the
 * data a row's status is derived from it — advance tax paid, who is on the old regime;
 * otherwise a row is only Upcoming, Due or Past by its date. "Past" never claims a thing
 * was done: the app cannot see a filed return or a downloaded Form 16.
 */
import { type AdvanceTaxPlan, daysBetween, fyStartYear } from './taxPlanning';
import { formatINRWhole, unmasked } from './indianFormat';

export type DeadlineStatus = 'done' | 'due' | 'overdue' | 'not-needed' | 'upcoming' | 'past';

export interface TaxDeadline {
  id: string;
  date: Date;
  title: string;
  note: string;
  status: DeadlineStatus;
  daysLeft: number;
}

/** A row turns "Due in N days" (and is highlighted) this close to its date. */
export const DUE_SOON_DAYS = 30;

/** On screen these follow Hide amounts; in a calendar file they never do. */
const rupeesOnScreen = (n: number) => `₹${formatINRWhole(n)}`;
const rupeesInFile = (n: number) => `₹${unmasked.formatINRWhole(n)}`;

function byDate(date: Date, today: Date): { status: DeadlineStatus; daysLeft: number } {
  const daysLeft = daysBetween(today, date);
  return { status: daysLeft < 0 ? 'past' : daysLeft <= DUE_SOON_DAYS ? 'due' : 'upcoming', daysLeft };
}

const fyLabel = (startYear: number) => `${startYear}–${String(startYear + 1).slice(-2)}`;

/** "1 and 2", "1, 2 and 3". */
export function listNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

export function buildTaxCalendar(opts: {
  fy: string;
  today: Date;
  /**
   * One plan per earner; `name` labels the rows when more than one owes advance tax and
   * `personId` keys them, so two people with the same first name never collide.
   */
  advance: { name: string; personId: string; isSelf?: boolean; plan: AdvanceTaxPlan }[];
  /** Earners whose profile elects the old regime this year ("you" for the reader). */
  oldRegimeNames: string[];
  /** Building the .ics download: amounts stay real even while Hide amounts is on. */
  forFile?: boolean;
}): TaxDeadline[] {
  const { fy, today, advance, oldRegimeNames } = opts;
  const rupees = opts.forFile ? rupeesInFile : rupeesOnScreen;
  const start = fyStartYear(fy);
  const end = start + 1;
  const rows: TaxDeadline[] = [];
  const dated = (id: string, date: Date, title: string, note: string) => {
    rows.push({ id, date, title, note, ...byDate(date, today) });
  };

  // Advance tax: one set of rows per earner who owes it, or whose plan covers salary only
  // while other income exists (so whether they owe is unknown); one "Not needed" set otherwise.
  const owing = advance.filter((a) => a.plan.needed || a.plan.partial);
  if (owing.length === 0) {
    const plan = advance[0]?.plan;
    const dates = plan?.instalments.map((i) => i.dueDate)
      ?? [new Date(start, 5, 15), new Date(start, 8, 15), new Date(start, 11, 15), new Date(end, 2, 15)];
    [15, 45, 75, 100].forEach((pct, i) => {
      rows.push({
        id: `advance-Q${i + 1}`,
        date: dates[i],
        title: `Advance tax · Q${i + 1} (${pct}%)`,
        note: 'Not needed · tax beyond TDS is under ₹10,000',
        status: 'not-needed',
        daysLeft: daysBetween(today, dates[i]),
      });
    });
  } else {
    for (const { name, personId, isSelf, plan } of owing) {
      const suffix = owing.length > 1 ? ` · ${name}` : '';
      const unknownNote = `Plan covers salary only · enter ${isSelf ? 'your' : `${name}’s`} expected total tax`;
      for (const inst of plan.instalments) {
        const pct = `${inst.key} (${inst.cumulativePct}%)`;
        let status: DeadlineStatus;
        let note: string;
        if (inst.status === 'unknown') {
          ({ status } = byDate(inst.dueDate, today));
          note = unknownNote;
        } else if (inst.status === 'paid') {
          status = 'done';
          note = `Covered by ${rupees(plan.advancePaid)} advance tax on record`;
        } else if (inst.status === 'overdue') {
          status = 'overdue';
          note = `${rupees(inst.cumulativeAmount)} due by now · ${rupees(plan.advancePaid)} on record`;
        } else {
          status = inst.daysLeft <= DUE_SOON_DAYS ? 'due' : 'upcoming';
          note = status === 'due'
            ? `${rupees(inst.amount)} · in ${inst.daysLeft} day${inst.daysLeft === 1 ? '' : 's'}`
            : rupees(inst.amount);
        }
        // Owed on salary alone, but other income may raise it: say what the figure covers.
        if (plan.partial && inst.status !== 'unknown') note += ' · salary only so far';
        rows.push({ id: `advance-${inst.key}-${personId}`, date: inst.dueDate, title: `Advance tax · ${pct}${suffix}`, note, status, daysLeft: inst.daysLeft });
      }
    }
  }

  // Last year's return, which falls inside this tax year.
  dated('form16-last', new Date(start, 5, 15), 'Form 16 from employers', `For ${fyLabel(start - 1)}`);
  dated('itr-last', new Date(start, 6, 31), `File ITR for ${fyLabel(start - 1)}`, 'Due date for most salaried returns, unless CBDT extends it');
  dated('belated-last', new Date(start, 11, 31), `Belated or revised ITR for ${fyLabel(start - 1)}`, 'Last day to file late or correct a filed return');

  // Old-regime paperwork: only matters to someone actually on it.
  const oldNote = `Matters for ${listNames(oldRegimeNames)}, on the old regime`;
  const oldOnly = (id: string, date: Date, title: string) => {
    if (oldRegimeNames.length === 0) {
      rows.push({ id, date, title, note: 'Only needed on the old regime', status: 'not-needed', daysLeft: daysBetween(today, date) });
    } else {
      dated(id, date, title, oldNote);
    }
  };
  oldOnly('proofs', new Date(end, 0, 15), 'Investment proofs to employer');
  oldOnly('tax-saving', new Date(end, 2, 31), 'Last day for tax-saving payments');

  // This year's return.
  dated('form16-this', new Date(end, 5, 15), 'Form 16 and AIS ready', 'Download both before you file');
  dated('itr-this', new Date(end, 6, 31), `File ITR for ${fyLabel(start)}`, 'Due date for most salaried returns, unless CBDT extends it');

  return rows.sort((a, b) => a.date.getTime() - b.date.getTime());
}

/** Rows grouped by calendar month, in date order: "Jun 2026" → rows. */
export function groupByMonth(rows: TaxDeadline[]): { key: string; label: string; rows: TaxDeadline[] }[] {
  const groups: { key: string; label: string; rows: TaxDeadline[] }[] = [];
  for (const row of rows) {
    const key = `${row.date.getFullYear()}-${String(row.date.getMonth() + 1).padStart(2, '0')}`;
    let group = groups.find((g) => g.key === key);
    if (!group) {
      const label = row.date.toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });
      group = { key, label, rows: [] };
      groups.push(group);
    }
    group.rows.push(row);
  }
  return groups;
}

// ─── iCalendar ────────────────────────────────────────────────────────────────

const pad = (n: number) => String(n).padStart(2, '0');
const icsDate = (d: Date) => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
const icsStamp = (d: Date) =>
  `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;

/** RFC 5545 TEXT escaping: backslash, semicolon, comma and newlines. */
export function icsEscape(text: string): string {
  return text.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
}

/** Fold a content line at 75 octets (RFC 5545 §3.1), never splitting a UTF-8 character. */
export function icsFold(line: string): string {
  const enc = new TextEncoder();
  const parts: string[] = [];
  let current = '';
  let size = 0;
  for (const ch of line) {
    const len = enc.encode(ch).length;
    // Continuation lines start with a space, which counts toward their 75.
    if (size + len > (parts.length === 0 ? 75 : 74)) {
      parts.push(current);
      current = '';
      size = 0;
    }
    current += ch;
    size += len;
  }
  parts.push(current);
  return parts.join('\r\n ');
}

/**
 * An all-day event per deadline. Each UID is the tax year plus the deadline's id (which
 * carries the person's id for per-person rows) — never the date — so importing the file
 * again, even after a due date moves, updates the events instead of duplicating them.
 */
export function buildIcs(events: Pick<TaxDeadline, 'id' | 'date' | 'title' | 'note'>[], fy: string, now = new Date()): string {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Family Finance//Tax calendar//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
  ];
  for (const e of events) {
    const next = new Date(e.date.getFullYear(), e.date.getMonth(), e.date.getDate() + 1);
    lines.push(
      'BEGIN:VEVENT',
      `UID:${fy}-${e.id.replace(/[^A-Za-z0-9-]/g, '-')}@family-finance`,
      `DTSTAMP:${icsStamp(now)}`,
      `DTSTART;VALUE=DATE:${icsDate(e.date)}`,
      `DTEND;VALUE=DATE:${icsDate(next)}`,
      `SUMMARY:${icsEscape(e.title)}`,
      ...(e.note ? [`DESCRIPTION:${icsEscape(e.note)}`] : []),
      'END:VEVENT',
    );
  }
  lines.push('END:VCALENDAR');
  return `${lines.map(icsFold).join('\r\n')}\r\n`;
}
