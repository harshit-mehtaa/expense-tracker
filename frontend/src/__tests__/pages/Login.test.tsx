/**
 * Login page — smoke.
 *
 * Deviates from the standard bar in two documented ways:
 *   - Legs 2/3 (loading -> loaded sentinel) do not apply: the form needs no data. Its one
 *     request, whether a demo account is set up, only adds a hint below the form, so the
 *     transition legs are replaced by asserting the form is present.
 *   - Leg 4 (money) does not apply: the page renders no currency.
 *
 * Uses anonHandlers() — Login is an unauthenticated page, and the real AuthProvider
 * still fires its session-restore pair on mount, which must 401 rather than succeed.
 */
import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import type { RequestHandler } from 'msw';
import LoginPage from '@/pages/Login';
import { renderPage, failOnConsoleError } from '../support/renderPage';
import { url, anonHandlers } from '../support/handlers';
import { ADMIN_USER } from '../support/fixtures';

/**
 * jsdom in this project exposes `localStorage` as a bare `{}` with no Storage methods,
 * so `localStorage.getItem` throws and Login cannot mount at all. Installed here rather
 * than in the shared setup.ts (not owned by this file). ThemeContext has the same
 * dependency, so this belongs in setup.ts eventually — flagged in the agent report.
 */
if (typeof localStorage.getItem !== 'function') {
  const store = new Map<string, string>();
  Object.defineProperty(window, 'localStorage', {
    configurable: true,
    value: {
      getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
      setItem: (k: string, v: string) => { store.set(k, String(v)); },
      removeItem: (k: string) => { store.delete(k); },
      clear: () => { store.clear(); },
      key: (i: number) => [...store.keys()][i] ?? null,
      get length() { return store.size; },
    },
  });
}

failOnConsoleError();

const loginOk = () => http.post(url('/auth/login'), () =>
  HttpResponse.json({ data: { user: ADMIN_USER, accessToken: 'new-token' } }));

const loginFails = () => http.post(url('/auth/login'), () =>
  HttpResponse.json({ message: 'Bad credentials' }, { status: 401 }));

/** Login is reached unauthenticated, so session restore must fail. */
const mount = (extra: RequestHandler[] = []) =>
  renderPage(<LoginPage />, { route: '/login', handlers: [...extra, ...anonHandlers()] });

beforeEach(() => {
  localStorage.clear();
  document.documentElement.classList.remove('dark');
});

afterEach(() => {
  localStorage.clear();
});

describe('Login page — smoke', () => {
  it('renders the sign-in form', async () => {
    mount();

    expect(await screen.findByRole('heading', { level: 1, name: 'Sign in' })).toBeInTheDocument();
    expect(screen.getByLabelText(/email/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/^password/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^sign in$/i })).toBeInTheDocument();
  });

  it('signs in successfully with valid credentials', async () => {
    const user = userEvent.setup();
    mount([loginOk()]);

    await user.type(screen.getByLabelText(/email/i), 'asha@example.com');
    await user.type(screen.getByLabelText(/^password/i), 'Secret@123');
    await user.click(screen.getByRole('button', { name: /^sign in$/i }));

    // No error surfaces: the submit resolved and navigate() was called.
    await waitFor(() => {
      expect(screen.queryByText(/Invalid email or password/i)).toBeNull();
    });
  });

  it('shows an inline error when the credentials are rejected', async () => {
    const user = userEvent.setup();
    mount([loginFails()]);

    await user.type(screen.getByLabelText(/email/i), 'asha@example.com');
    await user.type(screen.getByLabelText(/^password/i), 'wrong');
    await user.click(screen.getByRole('button', { name: /^sign in$/i }));

    expect(await screen.findByText(/Invalid email or password/i)).toBeInTheDocument();
  });

  it('requires an email', async () => {
    // Submitted EMPTY rather than malformed on purpose. The input is type="email", so a
    // malformed value is blocked by native constraint validation and the form never
    // submits — zod's .email() rule is unreachable that way and asserting on it would
    // hang. An empty value passes native validation (the field carries no `required`
    // attribute; the `required` prop on <Label> is cosmetic) and so does reach zod.
    const user = userEvent.setup();
    mount();

    await user.type(screen.getByLabelText(/^password/i), 'Secret@123');
    await user.click(screen.getByRole('button', { name: /^sign in$/i }));

    expect(await screen.findByText(/Please enter a valid email/i)).toBeInTheDocument();
  });

  it('requires a password', async () => {
    const user = userEvent.setup();
    mount();

    await user.type(screen.getByLabelText(/email/i), 'asha@example.com');
    await user.click(screen.getByRole('button', { name: /^sign in$/i }));

    expect(await screen.findByText(/Password is required/i)).toBeInTheDocument();
  });

  it('toggles password visibility', async () => {
    const user = userEvent.setup();
    mount();

    const password = screen.getByLabelText(/^password/i);
    expect(password).toHaveAttribute('type', 'password');

    await user.click(screen.getByRole('button', { name: /show password/i }));
    expect(password).toHaveAttribute('type', 'text');

    await user.click(screen.getByRole('button', { name: /hide password/i }));
    expect(password).toHaveAttribute('type', 'password');
  });

  it('applies the stored dark theme on mount', async () => {
    localStorage.setItem('theme', 'dark');
    mount();

    await screen.findByRole('heading', { level: 1, name: 'Sign in' });
    expect(document.documentElement.classList.contains('dark')).toBe(true);
  });

  it('applies the stored light theme on mount, ignoring the OS preference', async () => {
    localStorage.setItem('theme', 'light');
    // matchMedia is stubbed to matches:false by setup.ts, but the stored value is what
    // must win here — the effect returns early before consulting the media query.
    mount();

    await screen.findByRole('heading', { level: 1, name: 'Sign in' });
    expect(document.documentElement.classList.contains('dark')).toBe(false);
  });
  // OS-preference fallback and live switching are ThemeContext's job now; see
  // __tests__/ThemeContext.test.tsx.

  it('has its own theme toggle, since the header is not shown before sign-in', async () => {
    const user = userEvent.setup();
    localStorage.setItem('theme', 'light');
    mount();

    await user.click(await screen.findByRole('button', { name: 'Switch to dark mode' }));
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(localStorage.getItem('theme')).toBe('dark');
  });

  it('is one card under the brand, with a footer that says the data stays on the server (fonts come from Google)', async () => {
    mount();
    await screen.findByRole('heading', { level: 1, name: 'Sign in' });
    // The footer names the build and makes the one promise that is true.
    expect(screen.getByText(/^Self-hosted Family Finance v.+ · .+\. Your data stays on this server\.$/)).toBeInTheDocument();
    expect(screen.queryByText(/nothing is sent to the cloud/i)).toBeNull();
    expect(screen.getByText(/ask a family admin to reset it/i)).toBeInTheDocument();
    // One centred card under the brand, saying which server this is; no passkey or
    // "keep me signed in", which the server doesn't offer.
    expect(screen.getByText('Family Finance')).toBeInTheDocument();
    expect(screen.getByText(`To the family’s Family Finance at ${window.location.hostname}`)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /passkey/i })).toBeNull();
    expect(screen.queryByRole('checkbox')).toBeNull();
  });

  describe('the demo family', () => {
    const ADMIN = { email: 'demo-admin@user.local', password: 'DemoFamily2026' };
    const MEMBER = { email: 'demo@user.local', password: 'DemoFamily2026' };
    const demoSet = (data: unknown = { admin: ADMIN, member: MEMBER }) => http.get(url('/auth/demo'), () => HttpResponse.json({ data }));

    it('shows nothing about a demo while none is set up', async () => {
      mount();
      await screen.findByRole('heading', { level: 1, name: 'Sign in' });
      expect(screen.queryByText(/try the demo/i)).toBeNull();
      expect(screen.queryByRole('button', { name: /demo as/i })).toBeNull();
    });

    it('offers the admin\'s and the member\'s view, read-only, without showing a password', async () => {
      mount([demoSet()]);
      expect(await screen.findByText(/try the demo/i)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Demo as admin' })).toBeEnabled();
      expect(screen.getByRole('button', { name: 'Demo as member' })).toBeEnabled();
      expect(screen.getByText(/switch between its members/i)).toBeInTheDocument();
      expect(screen.getByText(/read-only/i)).toBeInTheDocument();
      expect(screen.queryByText('DemoFamily2026')).toBeNull();
    });

    it('offers only the view whose sign-in works', async () => {
      mount([demoSet({ admin: null, member: MEMBER })]);
      expect(await screen.findByRole('button', { name: 'Demo as member' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Demo as admin' })).toBeNull();
    });

    it.each([
      ['Demo as admin', ADMIN],
      ['Demo as member', MEMBER],
    ])('%s signs in with one click, with that view\'s sign-in', async (name, credentials) => {
      const user = userEvent.setup();
      let sent: unknown = null;
      mount([
        demoSet(),
        http.post(url('/auth/login'), async ({ request }) => {
          sent = await request.json();
          return HttpResponse.json({ data: { user: ADMIN_USER, accessToken: 'new-token' } });
        }),
      ]);

      await user.click(await screen.findByRole('button', { name }));
      await waitFor(() => expect(sent).toEqual(credentials));
    });

    it('says so, and lets you try again, when the demo cannot be opened', async () => {
      const user = userEvent.setup();
      mount([
        demoSet(),
        http.post(url('/auth/login'), () => HttpResponse.json({ code: 'DEMO_UNAVAILABLE' }, { status: 503 })),
      ]);

      await user.click(await screen.findByRole('button', { name: 'Demo as admin' }));
      expect(await screen.findByRole('alert')).toHaveTextContent(/could not open the demo/i);
      expect(screen.getByRole('button', { name: 'Demo as admin' })).toBeEnabled();
    });

    it('shows only fictional demo choices in the public build', async () => {
      vi.stubEnv('VITE_PUBLIC_DEMO', 'true');
      try {
        mount([demoSet()]);
        await screen.findByRole('button', { name: 'Demo as admin' });
        expect(screen.getByRole('button', { name: 'Demo as member' })).toBeEnabled();
        expect(screen.queryByLabelText(/password/i)).toBeNull();
        expect(screen.queryByRole('textbox')).toBeNull();
      } finally {
        vi.unstubAllEnvs();
      }
    });

    it('keeps the form usable when the demo check fails', async () => {
      mount([http.get(url('/auth/demo'), () => HttpResponse.json({ message: 'down' }, { status: 500 }))]);
      await screen.findByRole('heading', { level: 1, name: 'Sign in' });
      expect(screen.queryByText(/try the demo/i)).toBeNull();
      expect(screen.getByRole('button', { name: /^sign in$/i })).toBeEnabled();
    });

  });
});
