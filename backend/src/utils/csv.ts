/**
 * One CSV cell: quoted, quotes doubled, and defused when it would start a spreadsheet
 * formula (=, +, -, @, tab, carriage return) by a leading apostrophe. Text a user typed
 * (a description, a file name) reaches exports, and a cell like =HYPERLINK(...) would
 * otherwise run when the file is opened. For text only: write amounts unquoted.
 */
export function csvCell(value: string | null | undefined): string {
  const text = value ?? '';
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return `"${safe.replace(/"/g, '""')}"`;
}
