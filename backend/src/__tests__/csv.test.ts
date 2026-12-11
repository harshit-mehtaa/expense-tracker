import { describe, it, expect } from 'vitest';
import { csvCell } from '../utils/csv';

describe('csvCell', () => {
  it('quotes a value and doubles its quotes', () => {
    expect(csvCell('Zomato "Gold"')).toBe('"Zomato ""Gold"""');
  });

  it.each(['=HYPERLINK("x")', '+1', '-2+3', '@SUM(A1)', '\tcmd', '\rcmd'])(
    'defuses %j so a spreadsheet shows it as text, not a formula',
    (v) => {
      expect(csvCell(v).startsWith(`"'`)).toBe(true);
    },
  );

  it('leaves ordinary text alone', () => {
    expect(csvCell('Rent · June')).toBe('"Rent · June"');
  });

  it('writes nothing for null and undefined', () => {
    expect(csvCell(null)).toBe('""');
    expect(csvCell(undefined)).toBe('""');
  });
});
