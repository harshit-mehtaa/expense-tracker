/**
 * Bootstrap tests for index.ts under test conditions (isTest === true).
 *
 * Kept separate from index.prod.test.ts because vi.mock is hoisted to file scope —
 * one file cannot hold both isTest=true and isTest=false mocks of ./config/env.
 *
 * ./app and ./services/recurringScheduler MUST be mocked: importing index.ts for real
 * would build a full Express app, construct a real PrismaClient, bind a port and leak
 * an hourly interval into the test worker.
 */
import { describe, it, expect, vi } from 'vitest';

const listenMock = vi.fn((_port: number, cb?: () => void) => cb?.());
const startSchedulerMock = vi.fn();

vi.mock('../app', () => ({
  createApp: vi.fn(() => ({ listen: listenMock })),
}));

vi.mock('../services/recurringScheduler', () => ({
  startRecurringScheduler: startSchedulerMock,
}));

// NODE_ENV=test comes from setup.ts, so the real env module reports isTest === true.
await import('../index');

// Vitest 4+ clears every mock's call history before each test (clearMocks defaults to
// true), and index.ts runs once, at import. Record what it did now; asserting on the live
// mocks inside the tests would see nothing — and turn the "NOT called" checks vacuous.
const { createApp } = await import('../app');
const atImport = {
  listen: [...listenMock.mock.calls],
  scheduler: startSchedulerMock.mock.calls.length,
  createApp: vi.mocked(createApp).mock.calls.length,
};

describe('index.ts bootstrap under test (isTest = true)', () => {
  it('does NOT bind a port', () => {
    expect(atImport.listen).toHaveLength(0);
  });

  it('does NOT start the recurring scheduler', () => {
    expect(atImport.scheduler).toBe(0);
  });

  it('still builds the app, so an import cannot silently skip wiring', () => {
    expect(atImport.createApp).toBe(1);
  });
});
