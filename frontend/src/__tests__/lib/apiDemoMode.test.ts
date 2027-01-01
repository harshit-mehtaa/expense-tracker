import { describe, it, expect, afterEach, vi } from 'vitest';
import { DEMO_ADMIN, DEMO_PASSWORD } from '@/demo/demoData';

describe('lib/api — VITE_DEMO_MODE=true integration', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('routes requests through demoAdapter, parses Axios-stringified POST bodies, and toasts 403 DEMO_READ_ONLY', async () => {
    vi.stubEnv('VITE_DEMO_MODE', 'true');
    vi.resetModules();
    const { default: api } = await import('@/lib/api');

    const me = await api.get<{ data: { email: string } }>('/auth/me');
    expect(me.data.data.email).toBe(DEMO_ADMIN.email);

    // Exercise real Axios transformRequest JSON stringification through the adapter
    const login = await api.post<{ data: { user: { role: string }; accessToken: string } }>('/auth/login', {
      email: DEMO_ADMIN.email,
      password: DEMO_PASSWORD,
    });
    expect(login.data.data.user.role).toBe('ADMIN');

    const derived = await api.post<{ data: { emiAmount: number } }>('/loans/derive', {
      principalAmount: 1000000,
      interestRate: 9,
      tenureMonths: 120,
    });
    expect(derived.data.data.emiAmount).toBeGreaterThan(12000);

    const toastSpy = vi.fn();
    window.addEventListener('api:error', toastSpy);
    try {
      await expect(api.post('/transactions', { amount: 100 })).rejects.toMatchObject({
        response: { status: 403, data: { code: 'DEMO_READ_ONLY' } },
      });
      expect(toastSpy).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener('api:error', toastSpy);
    }
  });
});
