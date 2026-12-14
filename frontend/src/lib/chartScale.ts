/** A round axis top above `v`: 1, 2, 2.5 or 5 times a power of ten (1,000 for nothing). */
export function niceMax(v: number): number {
  if (v <= 0) return 1000;
  const p = 10 ** Math.floor(Math.log10(v));
  const step = [1, 2, 2.5, 5, 10].find((m) => m * p >= v) ?? 10;
  return step * p;
}
