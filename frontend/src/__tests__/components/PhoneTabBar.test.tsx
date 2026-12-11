import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { PhoneTabBar } from '@/components/layout/PhoneTabBar';

function renderBar(path = '/', onMore = vi.fn()) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <PhoneTabBar onMore={onMore} />
    </MemoryRouter>,
  );
  return { onMore, nav: screen.getByRole('navigation', { name: 'Phone navigation' }) };
}

describe('PhoneTabBar', () => {
  it('links to Home, Money, Quick add and Reminders', () => {
    renderBar();
    expect(screen.getByRole('link', { name: 'Home' })).toHaveAttribute('href', '/');
    expect(screen.getByRole('link', { name: 'Money' })).toHaveAttribute('href', '/transactions');
    expect(screen.getByRole('link', { name: 'Quick add' })).toHaveAttribute('href', '/quick-add');
    expect(screen.getByRole('link', { name: 'Reminders' })).toHaveAttribute('href', '/reminders');
  });

  it('marks only the current destination as active', () => {
    renderBar('/transactions');
    expect(screen.getByRole('link', { name: 'Money' })).toHaveAttribute('aria-current', 'page');
    // Home uses `end`, so it is not active on a nested path.
    expect(screen.getByRole('link', { name: 'Home' })).not.toHaveAttribute('aria-current');
  });

  it('opens the full navigation from More', async () => {
    const user = userEvent.setup();
    const { onMore } = renderBar();
    await user.click(screen.getByRole('button', { name: 'More' }));
    expect(onMore).toHaveBeenCalledTimes(1);
  });
});
