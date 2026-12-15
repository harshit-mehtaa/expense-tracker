/**
 * Where the demo family lives: a database of its own on the same server, named after the
 * family's database with DEMO_DATABASE_SUFFIX. Deriving it from DATABASE_URL means there
 * is no second setting to get wrong. This file has no imports so the demo seed and the
 * migrate step can use it without loading the server's environment.
 */

export const DEMO_DATABASE_SUFFIX = '_demo';

/** Postgres keeps at most this many bytes of a name and silently cuts the rest. */
const MAX_NAME_BYTES = 63;

/** Connections the demo may hold, so it never crowds out the family's own. */
const DEMO_CONNECTION_LIMIT = '5';

/** The database a Postgres URL names. Throws when it names none. */
export function databaseNameOf(databaseUrl: string): string {
  const name = decodeURIComponent(new URL(databaseUrl).pathname.replace(/^\//, ''));
  if (!name) throw new Error('The database URL names no database');
  return name;
}

/**
 * The demo database's URL: DATABASE_URL with the database name suffixed, its other
 * settings kept, and a small connection limit. Throws rather than let Postgres cut a long
 * name, which could make the "demo" name the family's own.
 */
export function demoDatabaseUrl(databaseUrl: string): string {
  const demoName = `${databaseNameOf(databaseUrl)}${DEMO_DATABASE_SUFFIX}`;
  if (new TextEncoder().encode(demoName).length > MAX_NAME_BYTES) {
    throw new Error(`The demo database name would be longer than ${MAX_NAME_BYTES} bytes`);
  }
  const url = new URL(databaseUrl);
  url.pathname = `/${encodeURIComponent(demoName)}`;
  url.searchParams.set('connection_limit', DEMO_CONNECTION_LIMIT);
  return url.toString();
}
