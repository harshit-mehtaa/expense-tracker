/**
 * Keeps the demo family's database on the app's schema: run by the migrate step after
 * the family's own migrations. It only migrates a demo database that already exists
 * (`npm run seed:demo` creates one), and it never fails the step: the family's app must
 * start even when the demo is broken. A failure is logged as an error to fix by running
 * the demo seed again.
 */
import { demoDatabaseExists, familyDatabaseUrl, migrateDemoDatabase } from './demoDb';

async function main() {
  const familyUrl = familyDatabaseUrl();
  if (!(await demoDatabaseExists(familyUrl))) {
    console.log('[demo] No demo database: nothing to migrate.');
    return;
  }
  migrateDemoDatabase(familyUrl);
  console.log('[demo] Demo database migrated.');
}

main()
  .catch((error) => {
    console.error('[demo] ERROR: the demo database could not be migrated; the demo may fail until `npm run seed:demo` is run again.');
    console.error(error instanceof Error ? error.message : error);
  })
  .finally(() => {
    process.exitCode = 0;
  });
