/**
 * The reskin's page title row (it replaced the app-wide top bar): a muted summary line,
 * the page title, then the theme toggle and the page's own actions on the right.
 * Also the two controls that moved out of the old top bar: the FY select (on pages that
 * depend on the FY) and the search field that opens the ⌘K palette.
 */
import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PageHeader } from '@/components/shared/PageHeader';
import { FYSelect } from '@/components/shared/FYSelect';
import { SearchField } from '@/components/shared/SearchField';
import { CommandPaletteContext } from '@/contexts/CommandPaletteContext';
import { useFY } from '@/contexts/FYContext';
import { listFYOptions } from '@/lib/financialYear';
import { http, HttpResponse } from 'msw';
import { renderPage, failOnConsoleError } from '../support/renderPage';
import { url } from '../support/handlers';
import { HIDE_AMOUNTS_KEY } from '@/contexts/HideAmountsContext';
import { formatINR, HIDDEN_AMOUNT } from '@/lib/indianFormat';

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
  it('names the heading with titleLabel when the visible title is cut short, and links a phone to My settings', async () => {
    renderPage(<PageHeader title={<>Good morning<span className="hidden sm:inline">, Asha</span>.</>} titleLabel="Good morning, Asha." />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Good morning, Asha.' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'My settings' })).toHaveAttribute('href', '/me');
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

  it('renders a level-1 title with the summary line under it, then the tools and the action', async () => {
    renderPage(<PageHeader subtitle="9 accounts across 3 family members" title="Accounts" action={<button type="button">Add account</button>} />);
    const banner = await findRow();
    const heading = within(banner).getByRole('heading', { level: 1, name: 'Accounts' });
    const sub = within(banner).getByText('9 accounts across 3 family members');
    expect(heading.compareDocumentPosition(sub) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    const buttons = within(banner).getAllByRole('button');
    expect(buttons.map((b) => b.getAttribute('aria-label') ?? b.textContent)).toEqual([
      'Hide amounts', 'Switch to dark mode', 'Add account',
    ]);
  });

  it('still accepts the old eyebrow and actions props while pages move over', async () => {
    renderPage(<PageHeader eyebrow="Old summary" title="Budgets" actions={<button type="button">Old action</button>} />);
    const banner = await findRow();
    expect(within(banner).getByText('Old summary')).toBeInTheDocument();
    expect(within(banner).getByRole('button', { name: 'Old action' })).toBeInTheDocument();
  });

  it('puts page controls before the shared tools', async () => {
    renderPage(<PageHeader title="Reports" controls={<button type="button">FY</button>} action={<button type="button">Export</button>} />);
    const banner = await findRow();
    expect(within(banner).getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.textContent)).toEqual([
      'FY', 'Hide amounts', 'Switch to dark mode', 'Export',
    ]);
  });

  it('places lead controls first, then the eye, the bell and the theme toggle, then the actions', async () => {
    renderPage(<PageHeader title="Home" lead={<button type="button">Search</button>} actions={<button type="button">Add</button>} />);
    const banner = await findRow();
    expect(within(banner).getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.textContent)).toEqual([
      'Search', 'Hide amounts', 'Switch to dark mode', 'Add',
    ]);
    // The bell is a link, between the eye and the theme toggle.
    const bell = await within(banner).findByRole('link', { name: 'Reminders' });
    const eye = within(banner).getByRole('button', { name: 'Hide amounts' });
    const theme = within(banner).getByRole('button', { name: 'Switch to dark mode' });
    expect(eye.compareDocumentPosition(bell) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(bell.compareDocumentPosition(theme) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('omits the summary line when none is given, and renders children below the row', async () => {
    renderPage(<PageHeader title="Budgets"><p>chips</p></PageHeader>);
    const banner = await findRow();
    expect(banner.querySelectorAll('p')).toHaveLength(0);
    expect(screen.getByText('chips')).toBeInTheDocument();
  });

  it('the theme toggle flips the theme and relabels itself', async () => {
    const user = userEvent.setup();
    renderPage(<PageHeader title="Home" />);
    await user.click(await screen.findByRole('button', { name: 'Switch to dark mode' }));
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

describe('SearchField', () => {
  it('opens the palette when clicked', async () => {
    const user = userEvent.setup();
    const open = vi.fn();
    renderPage(
      <CommandPaletteContext.Provider value={{ open }}>
        <SearchField />
      </CommandPaletteContext.Provider>,
    );
    await user.click(await screen.findByRole('button', { name: 'Search or quick add' }));
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('renders nothing outside the app shell (no palette to open)', async () => {
    const { container } = renderPage(<SearchField />);
    await Promise.resolve();
    expect(container.querySelector('button')).toBeNull();
  });

  it('has an eye that hides amounts, and remembers it on this device', async () => {
    const user = userEvent.setup();
    renderPage(<PageHeader title="Home" />);
    const eye = await screen.findByRole('button', { name: 'Hide amounts' });
    expect(eye).toHaveAttribute('aria-pressed', 'false');
    expect(eye).toHaveAttribute('title', 'Hide amounts for screen-sharing');

    // One name; aria-pressed carries the state ("Hide amounts, toggle button, pressed").
    await user.click(eye);
    const shown = screen.getByRole('button', { name: 'Hide amounts' });
    expect(shown).toHaveAttribute('aria-pressed', 'true');
    expect(localStorage.getItem(HIDE_AMOUNTS_KEY)).toBe('1');
    expect(formatINR(1500)).toBe(`₹ ${HIDDEN_AMOUNT}`);

    await user.click(shown);
    expect(screen.getByRole('button', { name: 'Hide amounts' })).toHaveAttribute('aria-pressed', 'false');
    expect(localStorage.getItem(HIDE_AMOUNTS_KEY)).toBeNull();
  });

  describe('reminders bell', () => {
    const alert = (daysUntilDue: number) => ({
      type: 'EMI', title: `Due in ${daysUntilDue}`, dueDate: '2026-12-20', daysUntilDue, entityId: `e${daysUntilDue}`,
    });

    it('counts what is overdue or due within 7 days and links to Reminders', async () => {
      renderPage(<PageHeader title="Home" />, {
        handlers: [http.get(url('/dashboard/upcoming-alerts'), () =>
          HttpResponse.json({ data: [alert(-2), alert(0), alert(3), alert(7), alert(8), alert(30)] }))],
      });
      const bell = await screen.findByRole('link', { name: 'Reminders, 4 due this week' });
      expect(bell).toHaveAttribute('href', '/reminders');
      expect(bell).toHaveTextContent('4');
    });

    it('shows no count when nothing is due this week', async () => {
      renderPage(<PageHeader title="Home" />, {
        handlers: [http.get(url('/dashboard/upcoming-alerts'), () => HttpResponse.json({ data: [alert(12)] }))],
      });
      const bell = await screen.findByRole('link', { name: 'Reminders' });
      expect(bell).toHaveTextContent('');
    });

    it('asks once, not again on every page, when the alerts cannot load', async () => {
      let hits = 0;
      function Pages() {
        const [page, setPage] = React.useState(1);
        return (
          <>
            <button type="button" onClick={() => setPage((p) => p + 1)}>next page</button>
            <PageHeader key={page} title={`Page ${page}`} />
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

    it('still links to Reminders when the alerts cannot load', async () => {
      renderPage(<PageHeader title="Home" />, {
        handlers: [http.get(url('/dashboard/upcoming-alerts'), () => HttpResponse.json({ message: 'down' }, { status: 500 }))],
      });
      expect(await screen.findByRole('link', { name: 'Reminders' })).toHaveAttribute('href', '/reminders');
    });
  });
});
