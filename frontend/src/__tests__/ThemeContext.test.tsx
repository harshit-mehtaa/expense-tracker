/**
 * ThemeContext — the single owner of light/dark.
 *
 * Contract shared with the pre-paint script in index.html: localStorage 'theme' holds
 * 'light' | 'dark' | 'system', and absent means 'system'.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ThemeProvider, useTheme } from '@/contexts/ThemeContext';

function Probe() {
  const { preference, resolved, setPreference, toggle } = useTheme();
  return (
    <div>
      <p data-testid="pref">{preference}</p>
      <p data-testid="resolved">{resolved}</p>
      <button onClick={toggle}>toggle</button>
      <button onClick={() => setPreference('system')}>system</button>
    </div>
  );
}

function mount() {
  return render(<ThemeProvider><Probe /></ThemeProvider>);
}

function stubMatchMedia(matches: boolean) {
  const listeners: Array<(e: MediaQueryListEvent) => void> = [];
  const addEventListener = vi.fn((_: string, fn: (e: MediaQueryListEvent) => void) => { listeners.push(fn); });
  const removeEventListener = vi.fn();
  vi.spyOn(window, 'matchMedia').mockReturnValue({
    matches, media: '(prefers-color-scheme: dark)', onchange: null,
    addListener: vi.fn(), removeListener: vi.fn(), addEventListener, removeEventListener, dispatchEvent: vi.fn(),
  } as unknown as MediaQueryList);
  return { listeners, addEventListener, removeEventListener };
}

afterEach(() => {
  localStorage.clear();
  document.documentElement.classList.remove('dark');
  vi.restoreAllMocks();
});

describe('ThemeContext', () => {
  it('applies a stored dark preference', () => {
    localStorage.setItem('theme', 'dark');
    mount();
    expect(screen.getByTestId('pref')).toHaveTextContent('dark');
    expect(document.documentElement).toHaveClass('dark');
  });

  it('a stored light preference wins over a dark OS', () => {
    stubMatchMedia(true);
    localStorage.setItem('theme', 'light');
    mount();
    expect(screen.getByTestId('resolved')).toHaveTextContent('light');
    expect(document.documentElement).not.toHaveClass('dark');
  });

  it('treats a missing or unknown value as system, and follows the OS live', () => {
    const { listeners, removeEventListener } = stubMatchMedia(true);
    localStorage.setItem('theme', 'garbage');
    const { unmount } = mount();
    expect(screen.getByTestId('pref')).toHaveTextContent('system');
    expect(document.documentElement).toHaveClass('dark');

    act(() => listeners[0]({ matches: false } as MediaQueryListEvent));
    expect(screen.getByTestId('resolved')).toHaveTextContent('light');
    expect(document.documentElement).not.toHaveClass('dark');

    unmount();
    expect(removeEventListener).toHaveBeenCalledWith('change', expect.any(Function));
  });

  it('toggle flips the resolved theme and persists an explicit choice', async () => {
    const user = userEvent.setup();
    mount();
    expect(screen.getByTestId('resolved')).toHaveTextContent('light');

    await user.click(screen.getByRole('button', { name: 'toggle' }));
    expect(localStorage.getItem('theme')).toBe('dark');
    expect(document.documentElement).toHaveClass('dark');

    await user.click(screen.getByRole('button', { name: 'toggle' }));
    expect(localStorage.getItem('theme')).toBe('light');

    await user.click(screen.getByRole('button', { name: 'system' }));
    expect(localStorage.getItem('theme')).toBe('system');
    expect(screen.getByTestId('pref')).toHaveTextContent('system');
  });

  it('picking System reads the OS as it is now, not as it was when a choice was pinned', async () => {
    const user = userEvent.setup();
    localStorage.setItem('theme', 'light');
    stubMatchMedia(false);
    mount();
    // The OS switches to dark while "Light" is pinned, so no listener is attached.
    stubMatchMedia(true);
    await user.click(screen.getByRole('button', { name: 'system' }));
    expect(screen.getByTestId('resolved')).toHaveTextContent('dark');
    expect(document.documentElement).toHaveClass('dark');
  });

  it('useTheme outside the provider throws a clear error', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => render(<Probe />)).toThrow(/within ThemeProvider/);
  });
});
