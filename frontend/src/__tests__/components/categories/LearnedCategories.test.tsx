import { describe, it, expect, vi } from 'vitest';
import { screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { renderPage } from '../../support/renderPage';
import { url } from '../../support/handlers';
import { LearnedCategories } from '@/components/categories/LearnedCategories';
import type { LearnedCategory } from '@/api/learnedCategories';

const swiggy: LearnedCategory = {
  type: 'EXPENSE', merchant: 'swiggy yesb ybl', categoryId: 'cat-food', categoryName: 'Food',
  count: 9, total: 10, keyword: 'swiggy',
};
const salary: LearnedCategory = {
  type: 'INCOME', merchant: 'acme corp', categoryId: 'cat-gone', categoryName: null, count: 3, total: 3, keyword: 'acme',
};

const learned = (rows: LearnedCategory[]) =>
  http.get(url('/category-rules/learned'), () => HttpResponse.json({ data: rows }));

describe('LearnedCategories', () => {
  it('lists each merchant with its category and how sure the guess is', async () => {
    renderPage(<LearnedCategories />, { handlers: [learned([swiggy, salary])] });
    const [first, second] = await screen.findAllByRole('listitem');
    expect(within(first).getByText('swiggy yesb ybl')).toBeInTheDocument();
    expect(within(first).getByText(/Food · 9 of 10 past payments/)).toBeInTheDocument();
    expect(within(second).getByText(/A deleted category · 3 of 3 past credits/)).toBeInTheDocument();
  });

  it('turns a merchant into a keyword rule, with the keyword editable first', async () => {
    let posted: unknown;
    renderPage(<LearnedCategories />, {
      handlers: [
        learned([swiggy]),
        http.post(url('/category-rules'), async ({ request }) => {
          posted = await request.json();
          return HttpResponse.json({ data: { id: 'rule-1' } }, { status: 201 });
        }),
      ],
    });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /make a rule/i }));
    const input = screen.getByLabelText(/descriptions containing/i);
    expect(input).toHaveValue('swiggy');
    // The learned category is preselected; only expense categories are offered.
    const category = screen.getByLabelText(/go to/i);
    expect(category).toHaveValue('cat-food');
    expect(within(category).queryByRole('option', { name: 'Salary' })).not.toBeInTheDocument();
    await user.clear(input);
    await user.type(input, 'swiggy instamart');
    await user.click(screen.getByRole('button', { name: /save rule/i }));

    expect(await screen.findByRole('button', { name: /make a rule/i })).toBeInTheDocument();
    expect(posted).toEqual({ matchType: 'KEYWORD', pattern: 'swiggy instamart', categoryId: 'cat-food' });
  });

  it('lets the rule correct the guess, and asks for a category when the learned one was deleted', async () => {
    let posted: unknown;
    renderPage(<LearnedCategories />, {
      handlers: [
        learned([salary]),
        http.post(url('/category-rules'), async ({ request }) => {
          posted = await request.json();
          return HttpResponse.json({ data: { id: 'rule-1' } }, { status: 201 });
        }),
      ],
    });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /make a rule/i }));
    const category = screen.getByLabelText(/go to/i);
    expect(category).toHaveValue('');
    await user.click(screen.getByRole('button', { name: /save rule/i }));
    expect(screen.getByText('Pick a category for the rule')).toBeInTheDocument();
    expect(posted).toBeUndefined();

    // Income merchant: only income categories.
    await screen.findByRole('option', { name: 'Salary' });
    expect(within(category).queryByRole('option', { name: 'Food' })).not.toBeInTheDocument();
    await user.selectOptions(category, 'cat-sal');
    expect(screen.queryByText('Pick a category for the rule')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /save rule/i }));
    await screen.findByRole('button', { name: /make a rule/i });
    expect(posted).toEqual({ matchType: 'KEYWORD', pattern: 'acme', categoryId: 'cat-sal' });
  });

  it('checks the keyword before sending, and shows a server refusal', async () => {
    renderPage(<LearnedCategories />, {
      handlers: [
        learned([swiggy]),
        http.get(url('/category-rules'), () => HttpResponse.json({
          data: [{ id: 'r1', matchType: 'KEYWORD', pattern: 'zomato', categoryId: 'cat-dining', category: { id: 'cat-dining', name: 'Dining', type: 'EXPENSE' } }],
        })),
        http.post(url('/category-rules'), () => HttpResponse.json({ message: 'A rule like this already exists' }, { status: 409 })),
      ],
    });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /make a rule/i }));
    const input = screen.getByLabelText(/descriptions containing/i);

    await user.clear(input);
    await user.click(screen.getByRole('button', { name: /save rule/i }));
    expect(screen.getByText('Pattern is required')).toBeInTheDocument();

    await user.type(input, 'swiggy');
    expect(screen.queryByText('Pattern is required')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /save rule/i }));
    // Shown in the form (the api toast says it too).
    const item = within(screen.getByRole('list', { name: 'Learned categories' })).getByRole('listitem');
    expect(await within(item).findByText('A rule like this already exists')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /cancel/i }));
    expect(screen.queryByLabelText(/descriptions containing/i)).not.toBeInTheDocument();
  });

  it('refuses a new rule once the rule limit is reached', async () => {
    const full = Array.from({ length: 100 }, (_, i) => ({
      id: `r${i}`, matchType: 'KEYWORD', pattern: `p${i}`, categoryId: 'cat-dining',
      category: { id: 'cat-dining', name: 'Dining', type: 'EXPENSE' },
    }));
    const { queryClient } = renderPage(<LearnedCategories />, {
      handlers: [learned([swiggy]), http.get(url('/category-rules'), () => HttpResponse.json({ data: full }))],
    });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /make a rule/i }));
    // The limit is checked against the loaded rule list.
    await waitFor(() => expect(queryClient.getQueryData(['category-rules', undefined])).toHaveLength(100));
    await user.click(screen.getByRole('button', { name: /save rule/i }));
    expect(await screen.findByText(/at most 100/)).toBeInTheDocument();
  });

  it('says when nothing is learned yet, or the list fails to load', async () => {
    const { unmount } = renderPage(<LearnedCategories />, { handlers: [learned([])] });
    expect(await screen.findByText(/Nothing learned yet/)).toBeInTheDocument();
    unmount();
    renderPage(<LearnedCategories />, {
      handlers: [http.get(url('/category-rules/learned'), () => HttpResponse.json({ message: 'x' }, { status: 500 }))],
    });
    expect(await screen.findByText(/Could not load learned categories/)).toBeInTheDocument();
  });

  it('scrolls itself into view when linked to as #learned', async () => {
    const original = Element.prototype.scrollIntoView;
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    try {
      renderPage(<LearnedCategories />, { route: '/settings?tab=categories#learned', handlers: [learned([swiggy])] });
      await screen.findByText('swiggy yesb ybl');
      expect(scroll).toHaveBeenCalled();
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });
});
