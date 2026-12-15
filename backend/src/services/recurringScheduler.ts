import { generateDueRecurringTransactionsForAllUsers } from './recurringService';
import { recordAuditLog } from './auditService';
import { applyDueRateChanges } from './loanService';
import { demoDatabaseExists } from './demoService';
import { runAsTenant } from '../config/tenant';

const CATCH_UP_DELAY_MS = 2_000;
const CATCH_UP_INTERVAL_MS = 60 * 60 * 1000;

/** Guards against a slow run overlapping the next tick. Module-level rather than a
 *  closure so both the timeout and the interval share one flag. */
let running = false;

/**
 * One catch-up for the family's database, then for the demo family's when it exists, so
 * the demo's recurring rules and loan rate changes move on with the calendar too. The
 * demo's run is on its own: nothing it does can stop or fail the family's.
 */
export async function runRecurringCatchUp(): Promise<void> {
  if (running) return;
  running = true;
  try {
    // Nobody signs in here, so each run says which database it is for.
    await runAsTenant('real', catchUp);
    try {
      if (await demoDatabaseExists()) await runAsTenant('demo', catchUp);
    } catch (err) {
      console.error('[recurring] demo catch-up failed', err);
    }
  } finally {
    running = false;
  }
}

async function catchUp(): Promise<void> {
  try {
    const result = await generateDueRecurringTransactionsForAllUsers();
    if (result.generated > 0) {
      console.log(`[recurring] generated ${result.generated} transaction(s) for ${result.usersProcessed} user(s)`);
    }
    // One Automatic entry per user, each on its own: a failed write loses that entry only.
    for (const { userId, generated } of result.byUser) {
      try {
        await recordAuditLog({
          performedByUserId: null,
          action: 'GENERATE',
          entityType: 'RecurringRule',
          entityId: userId,
          newValue: { userId, generated },
        });
      } catch (err) {
        console.error('[recurring] could not record activity for a user', err);
      }
    }
  } catch (err) {
    console.error('[recurring] catch-up failed', err);
  } finally {
    // Loan rate changes saved for a later day take effect on the same hourly tick. On its
    // own: applyDueRateChanges never throws, and a recurring failure must not stop it.
    await applyDueRateChanges();
  }
}

/**
 * Start the background catch-up: once shortly after boot, then hourly.
 *
 * Returns both handles and calls `.unref()` on them so they never hold the process (or a
 * test worker) open — an un-unref'd hourly interval keeps Node alive indefinitely.
 */
export function startRecurringScheduler() {
  const initial = setTimeout(runRecurringCatchUp, CATCH_UP_DELAY_MS);
  const recurring = setInterval(runRecurringCatchUp, CATCH_UP_INTERVAL_MS);
  initial.unref?.();
  recurring.unref?.();
  return { initial, recurring };
}
