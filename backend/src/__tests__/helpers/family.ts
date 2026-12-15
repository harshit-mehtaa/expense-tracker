import { it as baseIt } from 'vitest';
import { runAsTenant } from '../../config/tenant';

/**
 * `it` for tests of the family's own work: each test body runs as the 'real' tenant,
 * as requireAuth would run it for a family member. The app's prisma refuses work that
 * set no tenant (config/tenant.ts), so a service test that skips requireAuth must say
 * whose database it is about. Opt in per file; never set a tenant globally in setup.ts,
 * which would switch that refusal off for every test.
 *
 * Only `familyIt(name, fn, timeout?)` and `familyIt.each(array)(name, fn)`: no `.skip`,
 * `.only`, `.todo`, tagged-template `.each` or test-context fixtures (the wrapper hides
 * the body's parameters from Vitest). Reach for vitest's own `it` with
 * `runAsTenant('real', ...)` inside when a test needs one of those.
 */
type Body = (...args: never[]) => unknown;

const asFamily = <F extends Body>(fn: F) => ((...args: Parameters<F>) => runAsTenant('real', () => fn(...args))) as F;

function familyItBase(name: string, fn: Body, timeout?: number) {
  return baseIt(name, asFamily(fn), timeout);
}

familyItBase.each = <T>(cases: readonly T[]) => (name: string, fn: (...args: never[]) => unknown, timeout?: number) => (
  baseIt.each(cases as T[])(name, asFamily(fn) as never, timeout)
);

export const familyIt = familyItBase;
