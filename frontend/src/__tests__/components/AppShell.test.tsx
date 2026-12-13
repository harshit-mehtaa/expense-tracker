/**
 * The page area redraws when amounts are hidden or shown. The formatters read a module
 * switch, and a routed page comes through <Outlet> as an element React would otherwise
 * skip on a context change — so without the key, the page kept its old figures.
 */
import { describe, it, expect, vi } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Link, Route, Routes } from 'react-router-dom';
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

  it('opens the phone drawer as a labelled dialog with focus inside it, and Escape gives focus back', async () => {
    const user = userEvent.setup();
    renderPage(
      <Routes>
        <Route element={<AppShell />}>
          <Route index element={<MoneyPage />} />
        </Route>
      </Routes>,
    );
    await screen.findByTestId('figure');
    const more = screen.getByRole('button', { name: 'More' });
    await user.click(more);

    const drawer = screen.getByRole('dialog', { name: 'Navigation' });
    expect(drawer).toHaveAttribute('aria-modal', 'true');
    // Not the full-screen backdrop: that is for the mouse and stays out of the Tab order.
    expect(drawer).toContainElement(document.activeElement as HTMLElement);
    expect(screen.getByRole('button', { name: 'Close navigation' })).toHaveAttribute('tabindex', '-1');

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Navigation' })).toBeNull();
    expect(more).toHaveFocus();
  });
  it('offers a skip link to the main region, which can take focus', async () => {
    renderPage(
      <Routes>
        <Route element={<AppShell />}>
          <Route index element={<MoneyPage />} />
        </Route>
      </Routes>,
    );
    await screen.findByTestId('figure');
    const skip = screen.getByRole('link', { name: 'Skip to content' });
    expect(skip).toHaveAttribute('href', '#main');
    const main = screen.getByRole('main');
    expect(main).toHaveAttribute('id', 'main');
    expect(main).toHaveAttribute('tabindex', '-1');
  });

  it('scrolls the document back to the top when the route changes', async () => {
    const user = userEvent.setup();
    const scrollTo = vi.spyOn(window, 'scrollTo');
    renderPage(
      <Routes>
        <Route element={<AppShell />}>
          <Route index element={<><MoneyPage /><Link to="/other">Go elsewhere</Link></>} />
          <Route path="other" element={<PageHeader title="Other" />} />
        </Route>
      </Routes>,
    );
    await screen.findByTestId('figure');
    scrollTo.mockClear();
    await user.click(screen.getByRole('link', { name: 'Go elsewhere' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Other' })).toBeInTheDocument();
    expect(scrollTo).toHaveBeenCalledWith(0, 0);
    scrollTo.mockRestore();
  });
});
