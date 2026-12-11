/**
 * The first monthly date after `today` in the series that starts on `start`, both
 * YYYY-MM-DD. The day is kept, clamped to short months (31 Jan → 28 Feb → 31 Mar), so a
 * repeat started on the 31st still lands at each month's end.
 */
export function nextMonthlyAfter(start: string, today: string): string {
  const [y, m, d] = start.split('-').map(Number);
  for (let i = 1; ; i += 1) {
    const month = m - 1 + i;
    const year = y + Math.floor(month / 12);
    const mon = month % 12;
    const last = new Date(Date.UTC(year, mon + 1, 0)).getUTCDate();
    const key = `${year}-${String(mon + 1).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
    if (key > today) return key;
  }
}
