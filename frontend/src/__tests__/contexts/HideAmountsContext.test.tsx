/**
 * Hide amounts (the page header's eye). One switch in lib/indianFormat masks every displayed
 * figure; the provider owns it, remembers it on this device, and flips it before React
 * renders so no figure is ever drawn with the old setting.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import { HideAmountsProvider, useHideAmounts, HIDE_AMOUNTS_KEY } from '@/contexts/HideAmountsContext';
import { amountsHidden, formatINR, setAmountsHidden } from '@/lib/indianFormat';

function Probe() {
  const { hidden, toggle } = useHideAmounts();
  return (
    <>
      <span data-testid="state">{hidden ? 'hidden' : 'shown'}</span>
      <span data-testid="figure">{formatINR(1500)}</span>
      <button type="button" onClick={toggle}>flip</button>
    </>
  );
}

describe('HideAmountsProvider', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => { setAmountsHidden(false); localStorage.clear(); });

  it('starts shown, and hides every figure when toggled, remembering the choice', () => {
    render(<HideAmountsProvider><Probe /></HideAmountsProvider>);
    expect(screen.getByTestId('figure')).toHaveTextContent('₹1,500.00');
    act(() => screen.getByRole('button', { name: 'flip' }).click());
    expect(screen.getByTestId('state')).toHaveTextContent('hidden');
    expect(screen.getByTestId('figure')).toHaveTextContent('₹ ••••');
    expect(amountsHidden()).toBe(true);
    expect(localStorage.getItem(HIDE_AMOUNTS_KEY)).toBe('1');
    act(() => screen.getByRole('button', { name: 'flip' }).click());
    expect(screen.getByTestId('figure')).toHaveTextContent('₹1,500.00');
    expect(localStorage.getItem(HIDE_AMOUNTS_KEY)).toBeNull();
  });

  it('comes back hidden after a reload, before the first figure is drawn', () => {
    localStorage.setItem(HIDE_AMOUNTS_KEY, '1');
    render(<HideAmountsProvider><Probe /></HideAmountsProvider>);
    expect(screen.getByTestId('figure')).toHaveTextContent('₹ ••••');
  });

  it('is a no-op outside the provider (logged-out pages show amounts)', () => {
    render(<Probe />);
    expect(screen.getByTestId('state')).toHaveTextContent('shown');
    act(() => screen.getByRole('button', { name: 'flip' }).click());
    expect(screen.getByTestId('figure')).toHaveTextContent('₹1,500.00');
  });

  it('follows the eye pressed in another tab of the app', () => {
    render(<HideAmountsProvider><Probe /></HideAmountsProvider>);
    act(() => {
      localStorage.setItem(HIDE_AMOUNTS_KEY, '1');
      window.dispatchEvent(new StorageEvent('storage', { key: HIDE_AMOUNTS_KEY, newValue: '1' }));
    });
    expect(screen.getByTestId('state')).toHaveTextContent('hidden');
    expect(amountsHidden()).toBe(true);
    expect(screen.getByTestId('figure')).toHaveTextContent('₹ ••••');

    act(() => {
      localStorage.removeItem(HIDE_AMOUNTS_KEY);
      window.dispatchEvent(new StorageEvent('storage', { key: HIDE_AMOUNTS_KEY, newValue: null }));
    });
    expect(screen.getByTestId('state')).toHaveTextContent('shown');
    expect(amountsHidden()).toBe(false);
  });

  it('ignores other keys changing in another tab', () => {
    render(<HideAmountsProvider><Probe /></HideAmountsProvider>);
    act(() => { window.dispatchEvent(new StorageEvent('storage', { key: 'theme', newValue: '1' })); });
    expect(screen.getByTestId('state')).toHaveTextContent('shown');
  });
});
