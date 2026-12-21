import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { AssetType, CategoryType, Prisma } from '@prisma/client';
import { beforeEach, describe, expect, it } from 'vitest';
import prisma from '../src/config/prisma';
import { assertSafeTestDatabaseUrl } from './guard';
import { createRecurringRule, createUser, truncateAllTables, withRealTenant } from './helpers';

const BACKEND_ROOT = path.resolve(__dirname, '..');
const RECONCILE_MIGRATION_PATH = path.join(
  BACKEND_ROOT,
  'prisma/migrations/20261221120100_reconcile_schema_drift/migration.sql',
);

describe('Prisma schema drift & reconciled DB constraints', () => {
  beforeEach(async () => {
    await truncateAllTables();
  });

  it('has zero drift between applied migrations and prisma/schema.prisma', () => {
    const { url } = assertSafeTestDatabaseUrl(process.env.TEST_DATABASE_URL);
    const res = spawnSync('npm', ['run', '--silent', 'prisma:check-drift'], {
      cwd: BACKEND_ROOT,
      timeout: 25_000,
      env: { ...process.env, DATABASE_URL: url },
      encoding: 'utf8',
    });
    expect(res.status, `Schema drift detected:\n${res.stdout}\n${res.stderr}`).toBe(0);
    expect(res.stdout.trim()).toBe('-- This is an empty migration.');
  });

  it('accepts ASSET and LIABILITY CategoryType values and allows the same name across different types', async () => {
    const [assetCat, liabCat, expCat] = await withRealTenant(() => Promise.all([
      prisma.category.create({ data: { name: 'Property', type: CategoryType.ASSET } }),
      prisma.category.create({ data: { name: 'Mortgage', type: CategoryType.LIABILITY } }),
      prisma.category.create({ data: { name: 'Property', type: CategoryType.EXPENSE } }),
    ]));

    expect(assetCat.type).toBe(CategoryType.ASSET);
    expect(liabCat.type).toBe(CategoryType.LIABILITY);
    expect(expCat.type).toBe(CategoryType.EXPENSE);
  });

  it('enforces Category_name_type_key even when userId is NULL and drops legacy Category_userId_fkey', async () => {
    await withRealTenant(() =>
      prisma.category.create({ data: { name: 'Groceries', type: CategoryType.EXPENSE, userId: null } }),
    );

    await expect(
      withRealTenant(() =>
        prisma.category.create({ data: { name: 'Groceries', type: CategoryType.EXPENSE, userId: null } }),
      ),
    ).rejects.toSatisfy((err: unknown) => err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002');

    const [legacyFk, legacyIdx] = await withRealTenant(() => Promise.all([
      prisma.$queryRaw<Array<{ conname: string }>>`
        SELECT conname FROM pg_constraint
        WHERE conrelid = '"Category"'::regclass AND conname = 'Category_userId_fkey'
      `,
      prisma.$queryRaw<Array<{ indexname: string }>>`
        SELECT indexname FROM pg_indexes
        WHERE schemaname = current_schema() AND tablename = 'Category' AND indexname = 'Category_userId_name_type_key'
      `,
    ]));
    expect(legacyFk).toEqual([]);
    expect(legacyIdx).toEqual([]);
  });

  it('drops default on Asset.updatedAt while Prisma @updatedAt still populates it', async () => {
    const user = await createUser();

    const asset = await withRealTenant(() =>
      prisma.asset.create({
        data: { userId: user.id, assetType: AssetType.OTHER, name: 'Collectible', value: 25000 },
      }),
    );
    expect(asset.updatedAt).toBeInstanceOf(Date);

    await expect(
      withRealTenant(() =>
        prisma.$executeRaw`
          INSERT INTO "Asset" ("id", "userId", "assetType", "name", "value")
          VALUES ('asset-no-updated-at', ${user.id}, 'OTHER'::"AssetType", 'Raw Row', 1000)
        `,
      ),
    ).rejects.toThrow(/updatedAt|23502/i);
  });

  it('enforces RecurringRule_userId_fkey on insert and restricts hard-deleting a referenced User', async () => {
    const user = await createUser();
    await createRecurringRule(user.id);

    await expect(
      withRealTenant(() =>
        prisma.$executeRaw`
          INSERT INTO "RecurringRule" ("id", "userId", "frequency", "nextRunDate", "amount", "type", "description", "updatedAt")
          VALUES ('rule-orphan', 'nonexistent-user', 'MONTHLY'::"RecurringFrequency", NOW(), 100, 'EXPENSE'::"TransactionType", 'Orphan', NOW())
        `,
      ),
    ).rejects.toThrow(/RecurringRule_userId_fkey|23503/i);

    await expect(
      withRealTenant(() =>
        prisma.$executeRaw`DELETE FROM "User" WHERE "id" = ${user.id}`,
      ),
    ).rejects.toThrow(/RecurringRule_userId_fkey|23503/i);
  });

  it('runs 20261221120100_reconcile_schema_drift verbatim in an isolated schema, losslessly disambiguating all duplicate Category edge cases', async () => {
    const { url } = assertSafeTestDatabaseUrl(process.env.TEST_DATABASE_URL);
    const schema = 'migration_disambig_test';
    const migrationSql = fs.readFileSync(RECONCILE_MIGRATION_PATH, 'utf8');

    // Seed a sentinel category in public to prove the isolated schema run never touches public.
    const publicSentinel = await withRealTenant(() =>
      prisma.category.create({ data: { name: 'PublicSentinel', type: CategoryType.EXPENSE } }),
    );

    const longName50 = 'A'.repeat(50);
    const longParent45 = 'VeryLongParentCategoryNameThatExceedsTwentyCh';

    try {
      await withRealTenant(async () => {
        await prisma.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
        await prisma.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
        await prisma.$executeRawUnsafe(
          `CREATE TYPE "${schema}"."CategoryType" AS ENUM ('INCOME', 'EXPENSE', 'ASSET', 'LIABILITY')`,
        );
        await prisma.$executeRawUnsafe(`
          CREATE TABLE "${schema}"."User" (
            "id" TEXT NOT NULL PRIMARY KEY
          )
        `);
        await prisma.$executeRawUnsafe(`
          CREATE TABLE "${schema}"."Category" (
            "id" TEXT NOT NULL PRIMARY KEY,
            "userId" TEXT,
            "name" TEXT NOT NULL,
            "type" "${schema}"."CategoryType" NOT NULL,
            "parentId" TEXT,
            "isDefault" BOOLEAN NOT NULL DEFAULT false,
            "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
            CONSTRAINT "Category_userId_fkey" FOREIGN KEY ("userId") REFERENCES "${schema}"."User"("id") ON DELETE SET NULL ON UPDATE CASCADE
          )
        `);
        await prisma.$executeRawUnsafe(`
          CREATE UNIQUE INDEX "Category_userId_name_type_key"
          ON "${schema}"."Category"("userId", "name", "type")
        `);
        await prisma.$executeRawUnsafe(`
          CREATE TABLE "${schema}"."Asset" (
            "id" TEXT NOT NULL PRIMARY KEY,
            "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
          )
        `);
        await prisma.$executeRawUnsafe(`
          CREATE TABLE "${schema}"."RecurringRule" (
            "id" TEXT NOT NULL PRIMARY KEY,
            "userId" TEXT NOT NULL
          )
        `);

        await prisma.$executeRawUnsafe(`INSERT INTO "${schema}"."User" ("id") VALUES ('u-1')`);
        await prisma.$executeRawUnsafe(`INSERT INTO "${schema}"."RecurringRule" ("id", "userId") VALUES ('rr-1', 'u-1')`);

        // Seed all duplicate/collision edge cases:
        // H3 (live-DB mirror): top-level Shopping + Holiday > Shopping
        // E1 (chained collision): second Holiday > Shopping collides with first's "Shopping (Holiday)" -> "Shopping (2)",
        //     plus pre-existing "Misc (2)" forces numeric fallback to skip straight to "Misc (3)" / "Misc (4)"
        // E2 (triple top-level dup): Misc x3
        // E3 (50-char truncation + long parent + whitespace-only parent)
        // E4 (non-null legacy userId colliding with shared category)
        // E5 (isDefault=true beats earlier createdAt)
        // E6 (parent renamed earlier in loop)
        await prisma.$executeRawUnsafe(`
          INSERT INTO "${schema}"."Category" ("id", "userId", "name", "type", "parentId", "isDefault", "createdAt") VALUES
            ('cat-holiday',      NULL,  'Holiday',               'EXPENSE', NULL,           false, '2026-01-01T00:00:00Z'),
            ('cat-shop-top',     NULL,  'Shopping',              'EXPENSE', NULL,           false, '2026-01-02T00:00:00Z'),
            ('cat-shop-child1',  NULL,  'Shopping',              'EXPENSE', 'cat-holiday',  false, '2026-01-01T00:00:00Z'),
            ('cat-shop-child2',  NULL,  'Shopping',              'EXPENSE', 'cat-holiday',  false, '2026-01-03T00:00:00Z'),
            ('cat-misc-1',       NULL,  'Misc',                  'EXPENSE', NULL,           false, '2026-01-01T00:00:00Z'),
            ('cat-misc-2',       NULL,  'Misc',                  'EXPENSE', NULL,           false, '2026-01-02T00:00:00Z'),
            ('cat-misc-3',       NULL,  'Misc',                  'EXPENSE', NULL,           false, '2026-01-03T00:00:00Z'),
            ('cat-misc-pre2',    NULL,  'Misc (2)',              'EXPENSE', NULL,           false, '2026-01-01T00:00:00Z'),
            ('cat-long-parent',  NULL,  '${longParent45}',       'EXPENSE', NULL,           false, '2026-01-01T00:00:00Z'),
            ('cat-blank-parent', NULL,  '   ',                   'EXPENSE', NULL,           false, '2026-01-01T00:00:00Z'),
            ('cat-50-top',       NULL,  '${longName50}',         'EXPENSE', NULL,           false, '2026-01-01T00:00:00Z'),
            ('cat-50-longp',     NULL,  '${longName50}',         'EXPENSE', 'cat-long-parent', false, '2026-01-02T00:00:00Z'),
            ('cat-50-blankp',    NULL,  '${longName50}',         'EXPENSE', 'cat-blank-parent', false, '2026-01-03T00:00:00Z'),
            ('cat-travel-pub',   NULL,  'Travel',                'EXPENSE', NULL,           false, '2026-01-01T00:00:00Z'),
            ('cat-travel-user',  'u-1', 'Travel',                'EXPENSE', NULL,           false, '2026-01-02T00:00:00Z'),
            ('cat-food-old',     NULL,  'Food',                  'EXPENSE', NULL,           false, '2025-01-01T00:00:00Z'),
            ('cat-food-default', NULL,  'Food',                  'EXPENSE', NULL,           true,  '2026-01-01T00:00:00Z'),
            ('cat-alpha-1',      NULL,  'Alpha',                 'EXPENSE', NULL,           false, '2026-01-01T00:00:00Z'),
            ('cat-alpha-2',      NULL,  'Alpha',                 'EXPENSE', NULL,           false, '2026-01-02T00:00:00Z'),
            ('cat-sub-1',        NULL,  'Sub',                   'EXPENSE', NULL,           false, '2026-01-01T00:00:00Z'),
            ('cat-sub-2',        NULL,  'Sub',                   'EXPENSE', 'cat-alpha-2',  false, '2026-01-02T00:00:00Z')
        `);
      });

      const script = `BEGIN;\nSET LOCAL search_path TO "${schema}";\n${migrationSql}\nCOMMIT;\n`;
      execFileSync('npx', ['prisma', 'db', 'execute', '--stdin', '--schema', 'prisma/schema.prisma'], {
        cwd: BACKEND_ROOT,
        timeout: 25_000,
        env: { ...process.env, DATABASE_URL: url },
        input: script,
        encoding: 'utf8',
      });

      const rows = await withRealTenant(() =>
        prisma.$queryRawUnsafe<Array<{ id: string; name: string; userId: string | null; parentId: string | null }>>(
          `SELECT "id", "name", "userId", "parentId" FROM "${schema}"."Category" ORDER BY "id"`,
        ),
      );

      // Zero rows deleted
      expect(rows).toHaveLength(21);
      // Every legacy userId normalized to NULL and every name strictly <= 50 chars
      for (const r of rows) {
        expect(r.userId).toBeNull();
        expect(r.name.length).toBeGreaterThan(0);
        expect(r.name.length).toBeLessThanOrEqual(50);
      }

      const byId = new Map(rows.map((r) => [r.id, r]));
      // H3 & E1: top-level keeps Shopping; first Holiday child -> Shopping (Holiday); second -> Shopping (2)
      expect(byId.get('cat-shop-top')?.name).toBe('Shopping');
      expect(byId.get('cat-shop-child1')?.name).toBe('Shopping (Holiday)');
      expect(byId.get('cat-shop-child1')?.parentId).toBe('cat-holiday');
      expect(byId.get('cat-shop-child2')?.name).toBe('Shopping (2)');

      // E1/E2: triple top-level Misc with pre-existing "Misc (2)" skips straight to (3) & (4)
      expect(byId.get('cat-misc-1')?.name).toBe('Misc');
      expect(byId.get('cat-misc-pre2')?.name).toBe('Misc (2)');
      expect(byId.get('cat-misc-2')?.name).toBe('Misc (3)');
      expect(byId.get('cat-misc-3')?.name).toBe('Misc (4)');

      // E3: 50-char names truncated cleanly, whitespace-only parent does not yield "()"
      expect(byId.get('cat-50-top')?.name).toBe(longName50);
      expect(byId.get('cat-50-longp')?.name).toBe(`${'A'.repeat(27)} (${longParent45.slice(0, 20)})`);
      expect(byId.get('cat-50-blankp')?.name).toBe(`${'A'.repeat(46)} (2)`);
      expect(byId.get('cat-50-blankp')?.name).not.toContain('()');

      // E4: non-null userId normalized & disambiguated
      expect(byId.get('cat-travel-pub')?.name).toBe('Travel');
      expect(byId.get('cat-travel-user')?.name).toBe('Travel (2)');

      // E5: isDefault=true wins over earlier createdAt
      expect(byId.get('cat-food-default')?.name).toBe('Food');
      expect(byId.get('cat-food-old')?.name).toBe('Food (2)');

      // E6: parent renamed earlier in loop ("Alpha" -> "Alpha (2)") used live for child
      expect(byId.get('cat-alpha-1')?.name).toBe('Alpha');
      expect(byId.get('cat-alpha-2')?.name).toBe('Alpha (2)');
      expect(byId.get('cat-sub-1')?.name).toBe('Sub');
      expect(byId.get('cat-sub-2')?.name).toBe('Sub (Alpha (2))');

      // Public schema completely untouched
      const publicRow = await withRealTenant(() =>
        prisma.category.findUnique({ where: { id: publicSentinel.id } }),
      );
      expect(publicRow?.name).toBe('PublicSentinel');
    } finally {
      await withRealTenant(() =>
        prisma.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`),
      );
    }
  });
});
