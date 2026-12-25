/** Docker supports PDF imports. The read-only Vercel build substitutes a disabled adapter. */
export function loadPdfEngine() {
  return import('pdf-parse');
}
