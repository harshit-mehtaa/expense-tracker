/**
 * The eye in the sidebar's header: masks every displayed amount for screen-sharing and
 * remembers the choice on this device.
 */
import { describe, it, expect } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { HideAmountsToggle } from '@/components/shared/HideAmountsToggle';
import { HIDE_AMOUNTS_KEY } from '@/contexts/HideAmountsContext';
import { formatINR, HIDDEN_AMOUNT } from '@/lib/indianFormat';
import { renderPage, failOnConsoleError } from '../support/renderPage';

failOnConsoleError();

describe('HideAmountsToggle', () => {
  it('hides amounts, and remembers it on this device', async () => {
    const user = userEvent.setup();
    renderPage(<HideAmountsToggle />);
    const eye = await screen.findByRole('button', { name: 'Hide amounts' });
    expect(eye).toHaveAttribute('aria-pressed', 'false');

    // One name; aria-pressed carries the state ("Hide amounts, toggle button, pressed").
    await user.click(eye);
    expect(eye).toHaveAttribute('aria-pressed', 'true');
    expect(localStorage.getItem(HIDE_AMOUNTS_KEY)).toBe('1');
    expect(formatINR(1500)).toBe(`₹ ${HIDDEN_AMOUNT}`);

    await user.click(eye);
    expect(eye).toHaveAttribute('aria-pressed', 'false');
    expect(localStorage.getItem(HIDE_AMOUNTS_KEY)).toBeNull();
  });
});
