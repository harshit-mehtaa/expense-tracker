import type { PrismaClient } from '@prisma/client';

/**
 * Whether a database of this name exists on the server the client is connected to. Asked
 * of the server's catalogue (pg_database), which every database on it answers alike, so
 * the answer does not depend on which database the client is connected to.
 */
export async function databaseExistsOn(client: Pick<PrismaClient, '$queryRaw'>, name: string): Promise<boolean> {
  const rows = await client.$queryRaw<Array<{ found: number }>>`SELECT 1 AS found FROM pg_database WHERE datname = ${name}`;
  return rows.length > 0;
}
