import { describe, it, expect, vi } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { databaseExistsOn } from '../config/catalog';

const clientAnswering = (rows: unknown[]) => ({ $queryRaw: vi.fn(async () => rows) });

describe('databaseExistsOn', () => {
  it('asks the server\'s catalogue for the database by name, as a bound parameter', async () => {
    const client = clientAnswering([{ found: 1 }]);
    expect(await databaseExistsOn(client as unknown as PrismaClient, 'familyfinance_demo')).toBe(true);
    const [strings, name] = client.$queryRaw.mock.calls[0] as unknown as [TemplateStringsArray, string];
    expect(strings.join('?')).toBe('SELECT 1 AS found FROM pg_database WHERE datname = ?');
    expect(name).toBe('familyfinance_demo');
  });

  it('is false when the catalogue has no such database', async () => {
    expect(await databaseExistsOn(clientAnswering([]) as unknown as PrismaClient, 'nope')).toBe(false);
  });
});
