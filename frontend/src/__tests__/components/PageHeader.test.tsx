/**
 * The reskin's page title row (it replaced the app-wide top bar): a muted summary line,
 * the page title, then the theme toggle and the page's own actions on the right.
 * Also the two controls that moved out of the old top bar: the FY select (on pages that
 * depend on the FY) and the search field that opens the ⌘K palette.
 */
import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { HeaderAction, PageHeader } from '@/components/shared/PageHeader';
import { TopUtilityBar } from '@/components/layout/TopUtilityBar';
import { FYSelect } from '@/components/shared/FYSelect';
import { useFY } from '@/contexts/FYContext';
import { listFYOptions } from '@/lib/financialYear';
import { http, HttpResponse } from 'msw';
import { renderPage, failOnConsoleError } from '../support/renderPage';
import { url } from '../support/handlers';

failOnConsoleError();

// The title row: a sticky <header data-page-header>. The print stylesheet hides every
// other <header> but keeps this one, so a printed page still carries its title.
async function findRow() {
  const heading = await screen.findByRole('heading', { level: 1 });
  const row = heading.closest('[data-page-header]') as HTMLElement;
  expect(row).not.toBeNull();
  return row;
}

function FYProbe() {
  const { selectedFY } = useFY();
  return <p data-testid="fy">{selectedFY}</p>;
}

describe('PageHeader', () => {
  it('names the heading with titleLabel when the visible title is cut short', async () => {
    renderPage(<PageHeader title={<>Good morning<span className="hidden sm:inline">, Asha</span>.</>} titleLabel="Good morning, Asha." />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Good morning, Asha.' })).toBeInTheDocument();
    // My settings is the sidebar's user block (the More drawer on a phone), not a header avatar.
    expect(screen.queryByRole('link', { name: 'My settings' })).toBeNull();
  });

  it('is the page\'s sticky <header>, kept when printing, with only its controls hidden', async () => {
    renderPage(<PageHeader subtitle="Summary" title="Tax Centre" action={<button type="button">Act</button>} />);
    const row = await findRow();
    expect(row.tagName).toBe('HEADER');
    expect(row).toHaveClass('sticky', 'print:static');
    const controls = within(row).getByRole('button', { name: 'Act' }).parentElement!;
    expect(controls).toHaveClass('print:hidden');
    expect(within(row).getByRole('heading', { level: 1 }).closest('.print\\:hidden')).toBeNull();
    // The summary line is hidden on phones but printed.
    expect(within(row).getByText('Summary')).toHaveClass('hidden', 'sm:block', 'print:block');
  });

  it('floats transparently at rest and activates its frosted glass backdrop once scrolled past the utility bar', async () => {
    Object.defineProperty(window, 'scrollY', { value: 0, writable: true, configurable: true });
    renderPage(<PageHeader title="Home" />);
    const row = await findRow();
    expect(row).not.toHaveAttribute('data-scrolled');
    expect(row.className).toContain('before:bg-transparent');

    Object.defineProperty(window, 'scrollY', { value: 64, writable: true, configurable: true });
    fireEvent.scroll(window);
    await waitFor(() => expect(row).toHaveAttribute('data-scrolled'));
    expect(row.className).toContain('before:backdrop-blur-md');

    Object.defineProperty(window, 'scrollY', { value: 0, writable: true, configurable: true });
    fireEvent.scroll(window);
    await waitFor(() => expect(row).not.toHaveAttribute('data-scrolled'));
  });

  it('names the browser tab after the page', async () => {
    renderPage(<PageHeader title="Accounts" />);
    await findRow();
    expect(document.title).toBe('Accounts | Family Finance');
  });

  it('renders its children after the header, not inside it', async () => {
    renderPage(<PageHeader title="Loans"><p>page body</p></PageHeader>);
    const row = await findRow();
    const body = screen.getByText('page body');
    expect(row).not.toContainElement(body);
    expect(row.compareDocumentPosition(body) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('renders a level-1 title with the summary line under it, then MemberSwitch and the action', async () => {
    renderPage(<PageHeader subtitle="9 accounts across 3 family members" title="Accounts" action={<button type="button">Add account</button>} />);
    const banner = await findRow();
    const heading = within(banner).getByRole('heading', { level: 1, name: 'Accounts' });
    const sub = within(banner).getByText('9 accounts across 3 family members');
    expect(heading.compareDocumentPosition(sub) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    await waitFor(() => {
      const buttons = within(banner).getAllByRole('button');
      expect(buttons.map((b) => b.getAttribute('aria-label') ?? b.textContent)).toEqual([
        'Whose money to show', 'Add account',
      ]);
    });
  });

  it('puts MemberSwitch before page controls and the action', async () => {
    renderPage(<PageHeader title="Reports" controls={<button type="button">FY</button>} action={<button type="button">Export</button>} />);
    const banner = await findRow();
    await waitFor(() => {
      expect(within(banner).getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.textContent)).toEqual([
        'Whose money to show', 'FY', 'Export',
      ]);
    });
  });

  it('gives page controls a line of their own on a phone, and none when there are none', async () => {
    const { container, unmount } = renderPage(<PageHeader title="Loans" controls={<button type="button">Record prepayment</button>} />);
    await findRow();
    const box = container.querySelector('[data-header-controls]') as HTMLElement;
    expect(box).toContainElement(screen.getByRole('button', { name: 'Record prepayment' }));
    // Second line (order-4, full width) on a phone; inline before the action from sm up.
    expect(box).toHaveClass('order-4', 'sm:order-3', 'overflow-x-auto', 'print:hidden');
    unmount();
    const again = renderPage(<PageHeader title="Reminders" />);
    await findRow();
    expect(again.container.querySelector('[data-header-controls]')).toBeNull();
  });

  it('makes the primary action icon-only on a phone, keeping its label as its name', async () => {
    const onClick = vi.fn();
    const user = userEvent.setup();
    renderPage(<PageHeader title="Loans" action={<HeaderAction label="Add loan" onClick={onClick} />} />);
    const add = await screen.findByRole('button', { name: 'Add loan' });
    expect(add).toHaveClass('w-11', 'px-0', 'sm:w-auto');
    expect(within(add).getByText('Add loan')).toHaveClass('hidden', 'sm:inline');
    await user.click(add);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('renders a link action, and a label-only action that shows its label everywhere', async () => {
    const { unmount } = renderPage(<PageHeader title="Home" action={<HeaderAction label="Add transaction" to="/transactions?add=1" />} />);
    expect(await screen.findByRole('link', { name: 'Add transaction' })).toHaveAttribute('href', '/transactions?add=1');
    unmount();
    renderPage(<PageHeader title="Me" action={<HeaderAction label="Save changes" icon={null} type="submit" form="f" />} />);
    const save = await screen.findByRole('button', { name: 'Save changes' });
    expect(save).toHaveAttribute('type', 'submit');
    expect(save).toHaveAttribute('form', 'f');
    expect(within(save).getByText('Save changes')).not.toHaveClass('hidden');
  });

  it('omits the summary line when none is given, and renders children below the row', async () => {
    renderPage(<PageHeader title="Budgets"><p>chips</p></PageHeader>);
    const banner = await findRow();
    expect(banner.querySelectorAll('p')).toHaveLength(0);
    expect(screen.getByText('chips')).toBeInTheDocument();
  });

  it('the theme toggle in TopUtilityBar flips the theme and relabels itself, and shows the eye and My settings avatar', async () => {
    const user = userEvent.setup();
    renderPage(<TopUtilityBar />);
    const eye = await screen.findByRole('button', { name: 'Hide amounts' });
    expect(screen.getByRole('link', { name: 'My settings' })).toHaveAttribute('href', '/me');
    await user.click(eye);
    expect(eye).toHaveAttribute('aria-pressed', 'true');
    expect(eye.className).toContain('bg-primary/10');
    await user.click(eye);
    expect(eye).toHaveAttribute('aria-pressed', 'false');
    await user.click(screen.getByRole('button', { name: 'Switch to dark mode' }));
    expect(document.documentElement).toHaveClass('dark');
    await user.click(screen.getByRole('button', { name: 'Switch to light mode' }));
    expect(document.documentElement).not.toHaveClass('dark');
  });
});

describe('FYSelect', () => {
  it('lists recent FYs as "FY yyyy–yy" and switches the selected FY', async () => {
    const user = userEvent.setup();
    renderPage(<><FYSelect /><FYProbe /></>);
    const select = await screen.findByRole('combobox', { name: 'Financial year' });
    const options = within(select).getAllByRole('option');
    const fys = listFYOptions(5);
    expect(options.map((o) => (o as HTMLOptionElement).value)).toEqual(fys);
    expect(options[0]).toHaveTextContent(`FY ${fys[0].replace('-', '–')}`);

    await user.selectOptions(select, fys[1]);
    expect(screen.getByTestId('fy')).toHaveTextContent(fys[1]);
  });
});

describe('header controls', () => {
  describe('reminders bell', () => {
    const alert = (daysUntilDue: number) => ({
      type: 'EMI', title: `Due in ${daysUntilDue}`, dueDate: '2026-12-20', daysUntilDue, entityId: `e${daysUntilDue}`, amount: 12500,
    });

    it('counts what is overdue or due within 7 days, and lists them soonest first in a popover', async () => {
      const user = userEvent.setup();
      renderPage(<TopUtilityBar />, {
        handlers: [http.get(url('/dashboard/upcoming-alerts'), () =>
          HttpResponse.json({ data: [alert(3), alert(-2), alert(0), alert(7), alert(8), alert(30)] }))],
      });
      const bell = await screen.findByRole('button', { name: 'Reminders, 4 due this week' });
      expect(bell).toHaveTextContent('4');
      expect(bell).toHaveAttribute('aria-expanded', 'false');

      await user.click(bell);
      expect(bell).toHaveAttribute('aria-expanded', 'true');
      const pop = screen.getByRole('dialog', { name: 'Due soon' });
      expect(within(pop).getByText('4 reminders')).toBeInTheDocument();
      const rows = within(pop).getAllByRole('link').slice(0, -1);
      expect(rows.map((r) => within(r).getByText(/^Due in/).textContent)).toEqual(['Due in -2', 'Due in 0', 'Due in 3', 'Due in 7']);
      expect(rows[0]).toHaveTextContent('Overdue');
      expect(rows[1]).toHaveTextContent('Today');
      expect(rows[2]).toHaveTextContent('in 3 days');
      expect(rows[0]).toHaveTextContent('Loan EMI · ₹12,500');
      // Each row opens the page the alert is about; the foot opens Reminders.
      expect(rows[0]).toHaveAttribute('href', '/loans');
      expect(within(pop).getByRole('link', { name: 'Open Reminders' })).toHaveAttribute('href', '/reminders');
    });

    it('does not count money coming in (a maturity, recurring income)', async () => {
      renderPage(<TopUtilityBar />, {
        handlers: [http.get(url('/dashboard/upcoming-alerts'), () => HttpResponse.json({ data: [
          alert(1),
          { ...alert(2), type: 'FD_MATURITY', entityId: 'fd' },
          { ...alert(3), type: 'RECURRING_INCOME', entityId: 'sal' },
          { ...alert(4), type: 'RECURRING_EXPENSE', entityId: 'rent', title: 'Rent' },
        ] }))],
      });
      const bell = await screen.findByRole('button', { name: 'Reminders, 2 due this week' });
      await userEvent.setup().click(bell);
      const rent = within(screen.getByRole('dialog', { name: 'Due soon' })).getByText('Rent').closest('a')!;
      expect(rent).toHaveAttribute('href', '/transactions?tab=recurring');
      expect(rent).toHaveTextContent('Recurring payment');
    });

    it('closes on Escape, giving focus back to the bell, and on a press outside', async () => {
      const user = userEvent.setup();
      renderPage(<><TopUtilityBar /><p>elsewhere</p></>, {
        handlers: [http.get(url('/dashboard/upcoming-alerts'), () => HttpResponse.json({ data: [alert(2)] }))],
      });
      const bell = await screen.findByRole('button', { name: 'Reminders, 1 due this week' });
      await user.click(bell);
      expect(screen.getByRole('dialog', { name: 'Due soon' })).toBeInTheDocument();
      await user.keyboard('{Escape}');
      expect(screen.queryByRole('dialog', { name: 'Due soon' })).toBeNull();
      expect(bell).toHaveFocus();

      await user.click(bell);
      await user.click(screen.getByText('elsewhere'));
      expect(screen.queryByRole('dialog', { name: 'Due soon' })).toBeNull();
    });

    it('closes when a row is followed', async () => {
      const user = userEvent.setup();
      renderPage(<TopUtilityBar />, {
        handlers: [http.get(url('/dashboard/upcoming-alerts'), () => HttpResponse.json({ data: [alert(2)] }))],
      });
      await user.click(await screen.findByRole('button', { name: 'Reminders, 1 due this week' }));
      await user.click(screen.getByRole('link', { name: 'Open Reminders' }));
      expect(screen.queryByRole('dialog', { name: 'Due soon' })).toBeNull();
    });

    it('shows no count, and says so in the popover, when nothing is due this week', async () => {
      const user = userEvent.setup();
      renderPage(<TopUtilityBar />, {
        handlers: [http.get(url('/dashboard/upcoming-alerts'), () => HttpResponse.json({ data: [alert(12)] }))],
      });
      const bell = await screen.findByRole('button', { name: 'Reminders' });
      expect(bell).toHaveTextContent('');
      await user.click(bell);
      expect(screen.getByText('Nothing due in the next 7 days.')).toBeInTheDocument();
      expect(screen.getByText('0 reminders')).toBeInTheDocument();
    });

    it('asks once, not again on every page, when the alerts cannot load', async () => {
      let hits = 0;
      function Pages() {
        const [page, setPage] = React.useState(1);
        return (
          <>
            <button type="button" onClick={() => setPage((p) => p + 1)}>next page</button>
            <TopUtilityBar key={page} />
            <PageHeader key={`h-${page}`} title={`Page ${page}`} />
          </>
        );
      }
      const user = userEvent.setup();
      renderPage(<Pages />, {
        gcTime: 60_000,
        handlers: [http.get(url('/dashboard/upcoming-alerts'), () => {
          hits += 1;
          return HttpResponse.json({ message: 'down' }, { status: 500 });
        })],
      });
      await screen.findByRole('heading', { name: 'Page 1' });
      await waitFor(() => expect(hits).toBe(1));
      await user.click(screen.getByRole('button', { name: 'next page' }));
      await user.click(screen.getByRole('button', { name: 'next page' }));
      expect(await screen.findByRole('heading', { name: 'Page 3' })).toBeInTheDocument();
      await new Promise((r) => setTimeout(r, 50));
      expect(hits).toBe(1);
    });

    it('still leads to Reminders when the alerts cannot load', async () => {
      const user = userEvent.setup();
      renderPage(<TopUtilityBar />, {
        handlers: [http.get(url('/dashboard/upcoming-alerts'), () => HttpResponse.json({ message: 'down' }, { status: 500 }))],
      });
      await user.click(await screen.findByRole('button', { name: 'Reminders' }));
      expect(screen.getByRole('link', { name: 'Open Reminders' })).toHaveAttribute('href', '/reminders');
    });
  });
});
