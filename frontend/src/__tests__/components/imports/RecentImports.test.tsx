import { describe, it, expect } from 'vitest';
import { screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { renderPage } from '../../support/renderPage';
import { url } from '../../support/handlers';
import { RecentImports } from '@/components/imports/RecentImports';
import type { RecentImport } from '@/api/imports';

const row = (id: string, over: Partial<RecentImport> = {}): RecentImport => ({
  id, filename: `${id}.csv`, bankName: 'HDFC', importedAt: '2026-12-01T10:00:00Z', importedCount: 4,
  undoneAt: null, memberName: 'Asha', activeCount: 4, linkedCount: 4, ...over,
});

function history(rows: RecentImport[]) {
  return http.get(url('/transactions/import/history'), () => HttpResponse.json({ data: rows }));
}

describe('RecentImports', () => {
  it('says each import state plainly, offering undo only where it can work', async () => {
    renderPage(<RecentImports showMember />, {
      handlers: [history([
        row('live'),
        row('undone', { undoneAt: '2026-12-05T00:00:00Z' }),
        row('legacy', { linkedCount: 0, activeCount: 0 }),
        row('cleared', { activeCount: 0 }),
        row('dupes', { importedCount: 0, linkedCount: 0, activeCount: 0 }),
      ])],
    });

    const items = await screen.findAllByRole('listitem');
    expect(items).toHaveLength(5);
    expect(within(items[0]).getByRole('button', { name: /undo import/i })).toBeInTheDocument();
    expect(within(items[0]).getByText(/Asha/)).toBeInTheDocument();
    expect(within(items[1]).getByText(/Undone on/)).toBeInTheDocument();
    expect(within(items[2]).getByText(/before undo was available/)).toBeInTheDocument();
    expect(within(items[3]).getByText(/No transactions left/)).toBeInTheDocument();
    expect(within(items[4]).getByText(/every row was already there/)).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /undo import/i })).toHaveLength(1);
  });

  it("leaves out the member's name when not asked to show it", async () => {
    renderPage(<RecentImports showMember={false} />, { handlers: [history([row('live')])] });
    await screen.findByText('live.csv');
    expect(screen.queryByText(/Asha/)).not.toBeInTheDocument();
  });

  it('confirms before undoing, then refreshes to show the import undone', async () => {
    let undone = false;
    let posts = 0;
    renderPage(<RecentImports showMember={false} />, {
      handlers: [
        http.get(url('/transactions/import/history'), () =>
          HttpResponse.json({ data: [row('live', undone ? { undoneAt: '2026-12-10T00:00:00Z' } : {})] })),
        http.post(url('/transactions/import/live/undo'), () => {
          posts += 1;
          undone = true;
          return HttpResponse.json({ data: { removed: 4, partnersRemoved: 0 } });
        }),
      ],
    });
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: /undo import/i }));
    const confirm = screen.getByRole('group', { name: /confirm undo import/i });
    expect(within(confirm).getByText(/including any you have edited since/)).toBeInTheDocument();

    // Backing out changes nothing.
    await user.click(within(confirm).getByRole('button', { name: /keep them/i }));
    expect(posts).toBe(0);

    await user.click(screen.getByRole('button', { name: /undo import/i }));
    await user.click(screen.getByRole('button', { name: /remove 4 transactions/i }));
    expect(await screen.findByText(/Undone on/)).toBeInTheDocument();
    expect(posts).toBe(1);
  });

  it('says when undo kept a balance set from a statement', async () => {
    renderPage(<RecentImports showMember={false} />, {
      handlers: [
        history([row('live')]),
        http.post(url('/transactions/import/live/undo'), () => HttpResponse.json({ data: {
          removed: 4, partnersRemoved: 0,
          statementBalancesKept: [{ bankName: 'ICICI', statementBalance: '900', statementBalanceDate: '2026-11-29T18:30:00.000Z', currentBalance: '900' }],
        } })),
      ],
    });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /undo import/i }));
    expect(screen.getByText(/keeps that figure: its opening balance is adjusted instead/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /remove 4 transactions/i }));
    expect(await screen.findByText('Statement balance kept')).toBeInTheDocument();
    expect(screen.getByText(/ICICI still shows the ₹900.00 you entered for 30\/11\/2026/)).toBeInTheDocument();
  });

  it('keeps the confirmation open when the server refuses', async () => {
    renderPage(<RecentImports showMember={false} />, {
      handlers: [
        history([row('live', { activeCount: 1 })]),
        http.post(url('/transactions/import/live/undo'), () =>
          HttpResponse.json({ success: false, message: 'Some transactions from this import have refunds linked to them.' }, { status: 400 })),
      ],
    });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /undo import/i }));
    await user.click(screen.getByRole('button', { name: /remove 1 transaction$/i }));
    await waitFor(() => expect(screen.getByRole('button', { name: /remove 1 transaction$/i })).toBeEnabled());
    expect(screen.getByRole('group', { name: /confirm undo import/i })).toBeInTheDocument();
  });

  it('refetches the list after a refusal, so a stale undo stops being offered', async () => {
    let gets = 0;
    renderPage(<RecentImports showMember={false} />, {
      handlers: [
        http.get(url('/transactions/import/history'), () => {
          gets += 1;
          // Undone elsewhere meanwhile: the second read knows.
          return HttpResponse.json({ data: [row('live', gets > 1 ? { undoneAt: '2026-12-10T00:00:00Z' } : {})] });
        }),
        http.post(url('/transactions/import/live/undo'), () =>
          HttpResponse.json({ success: false, message: 'This import has already been undone.' }, { status: 409 })),
      ],
    });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /undo import/i }));
    await user.click(screen.getByRole('button', { name: /remove 4 transactions/i }));
    expect(await screen.findByText(/Undone on/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /undo import/i })).toBeNull();
  });

  it('shows the empty, loading-failed states', async () => {
    const { unmount } = renderPage(<RecentImports showMember={false} />, { handlers: [history([])] });
    expect(await screen.findByText(/No statements imported yet/)).toBeInTheDocument();
    unmount();
    renderPage(<RecentImports showMember={false} />, {
      handlers: [http.get(url('/transactions/import/history'), () => HttpResponse.json({ message: 'x' }, { status: 500 }))],
    });
    expect(await screen.findByText(/Could not load recent imports/)).toBeInTheDocument();
  });
});
