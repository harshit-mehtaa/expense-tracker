/**
 * The page area redraws when amounts are hidden or shown. The formatters read a module
 * switch, and a routed page comes through <Outlet> as an element React would otherwise
 * skip on a context change — so without the key, the page kept its old figures.
 */
import { describe, it, expect } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { AppShell } from '@/components/layout/AppShell';
import { PageHeader } from '@/components/shared/PageHeader';
import { formatINR } from '@/lib/indianFormat';
import { renderPage } from '../support/renderPage';

function MoneyPage() {
  return (
    <>
      <PageHeader title="Money" />
      <p data-testid="figure">{formatINR(1500)}</p>
    </>
  );
}

describe('AppShell', () => {
  it('redraws the page with masked figures when the eye is pressed, and back again', async () => {
    const user = userEvent.setup();
    renderPage(
      <Routes>
        <Route element={<AppShell />}>
          <Route index element={<MoneyPage />} />
        </Route>
      </Routes>,
    );
    const figure = await screen.findByTestId('figure');
    expect(figure).toHaveTextContent('₹1,500.00');

    await user.click(screen.getByRole('button', { name: 'Hide amounts' }));
    expect(screen.getByTestId('figure')).toHaveTextContent('₹ ••••');

    await user.click(screen.getByRole('button', { name: 'Hide amounts' }));
    expect(screen.getByTestId('figure')).toHaveTextContent('₹1,500.00');
  });

  it('keeps keyboard focus on the eye although the page under it remounts', async () => {
    const user = userEvent.setup();
    renderPage(
      <Routes>
        <Route element={<AppShell />}>
          <Route index element={<MoneyPage />} />
        </Route>
      </Routes>,
    );
    await screen.findByTestId('figure');
    screen.getByRole('button', { name: 'Hide amounts' }).focus();
    await user.keyboard('{Enter}');
    expect(screen.getByTestId('figure')).toHaveTextContent('₹ ••••');
    expect(screen.getByRole('button', { name: 'Hide amounts' })).toHaveFocus();
    expect(screen.getByRole('button', { name: 'Hide amounts' })).toHaveAttribute('aria-pressed', 'true');

    await user.keyboard('{Enter}');
    expect(screen.getByRole('button', { name: 'Hide amounts' })).toHaveFocus();
    expect(screen.getByTestId('figure')).toHaveTextContent('₹1,500.00');
  });
});
