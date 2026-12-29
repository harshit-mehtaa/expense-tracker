/**
 * AddCategoryDialog — name, type, where it sits, a colour, and a keyword rule for the
 * signed-in member's imports. Page-level flows (rule failure, busy state) are in
 * pages/Categories.test.tsx.
 */
import { describe, it, expect, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { AddCategoryDialog, type NewCategory } from '@/components/categories/AddCategoryDialog';
import { renderPage, failOnConsoleError } from '../../support/renderPage';
import { url } from '../../support/handlers';

failOnConsoleError();

const CATS: NewCategory[] = [
  { id: 'food', name: 'Food', type: 'EXPENSE', parentId: null },
  { id: 'snacks', name: 'Snacks', type: 'EXPENSE', parentId: 'food' },
  { id: 'salary', name: 'Salary', type: 'INCOME', parentId: null },
  { id: 'gold', name: 'Gold', type: 'ASSET', parentId: null },
];

function setup({ parent, fail }: { parent?: NewCategory; fail?: 'network' } = {}) {
  const seen: { category?: any; rule?: any } = {};
  const onCreated = vi.fn();
  const onClose = vi.fn();
  renderPage(
    <AddCategoryDialog
      categories={CATS}
      parent={parent}
      existingRules={[{ matchType: 'KEYWORD', pattern: 'swiggy' }]}
      onClose={onClose}
      onCreated={onCreated}
    />,
    {
      route: '/categories',
      handlers: [
        http.post(url('/categories'), async ({ request }) => {
          if (fail) return HttpResponse.error();
          seen.category = await request.json();
          return HttpResponse.json({ data: { id: 'cat-new', ...seen.category } }, { status: 201 });
        }),
        http.post(url('/category-rules'), async ({ request }) => {
          seen.rule = await request.json();
          return HttpResponse.json({ data: { id: 'r-1', ...seen.rule } }, { status: 201 });
        }),
      ],
    },
  );
  return { seen, onCreated, onClose };
}

const create = () => screen.getByRole('button', { name: 'Create category' });
const types = () => within(screen.getByRole('group', { name: 'Type' }));

describe('AddCategoryDialog', () => {
  it('sends the category with its colour, then a keyword rule for it', async () => {
    const user = userEvent.setup();
    const { seen, onCreated } = setup();
    expect(within(screen.getByRole('dialog', { name: 'New category' })).getByText('Shared by the whole family')).toBeInTheDocument();
    await user.type(screen.getByLabelText(/^Name/), '  Kids’ education ');
    const teal = screen.getByRole('button', { name: 'Teal' });
    await user.click(teal);
    expect(teal).toHaveAttribute('aria-pressed', 'true');
    await user.type(screen.getByLabelText(/When payee contains/), ' SCHOOL FEES ');
    await user.click(create());

    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(seen.category).toEqual({ name: 'Kids’ education', type: 'EXPENSE', parentId: null, color: '#14b8a6' });
    expect(seen.rule).toEqual({ matchType: 'KEYWORD', pattern: 'SCHOOL FEES', categoryId: 'cat-new' });
    expect(onCreated).toHaveBeenCalledWith(expect.objectContaining({ id: 'cat-new' }), undefined);
  });

  it('a second tap clears the colour, and none is sent, so the server styles it', async () => {
    const user = userEvent.setup();
    const { seen } = setup();
    await user.type(screen.getByLabelText(/^Name/), 'Pets');
    await user.click(screen.getByRole('button', { name: 'Violet' }));
    await user.click(screen.getByRole('button', { name: 'Violet' }));
    expect(screen.getByRole('button', { name: 'Violet' })).toHaveAttribute('aria-pressed', 'false');
    await user.click(create());
    await waitFor(() => expect(seen.category).toBeDefined());
    expect(seen.category).not.toHaveProperty('color');
    expect(seen.rule).toBeUndefined();
  });

  it('offers only categories of its type to sit inside, and names the dialog after the one picked', async () => {
    const user = userEvent.setup();
    setup();
    const inside = screen.getByLabelText(/^Inside/);
    expect(within(inside).getByRole('option', { name: 'Food / Snacks' })).toBeInTheDocument();
    expect(within(inside).queryByRole('option', { name: 'Salary' })).toBeNull();
    await user.selectOptions(inside, 'food');
    expect(screen.getByRole('dialog', { name: 'New sub-category of Food' })).toBeInTheDocument();

    // Another type can't sit inside Food.
    await user.click(types().getByRole('button', { name: 'Income' }));
    expect(screen.getByLabelText(/^Inside/)).toHaveValue('');
    expect(within(screen.getByLabelText(/^Inside/)).getByRole('option', { name: 'Salary' })).toBeInTheDocument();
  });

  it('opened under a parent, takes its type and sits inside it', async () => {
    const { seen } = setup({ parent: CATS[3] });
    const user = userEvent.setup();
    expect(screen.getByRole('dialog', { name: 'New sub-category of Gold' })).toBeInTheDocument();
    expect(types().getByRole('button', { name: 'Asset' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByLabelText(/When payee contains/)).toBeNull();
    await user.type(screen.getByLabelText(/^Name/), 'Coins');
    await user.click(create());
    await waitFor(() => expect(seen.category).toEqual({ name: 'Coins', type: 'ASSET', parentId: 'gold' }));
  });

  it('says what is wrong: no name, too long a name, a keyword already in use', async () => {
    const user = userEvent.setup();
    const { seen } = setup();
    await user.type(screen.getByLabelText(/When payee contains/), 'Swiggy');
    await user.click(create());
    expect(screen.getByLabelText(/^Name/)).toHaveAccessibleDescription('Enter a name');
    expect(screen.getByLabelText(/When payee contains/)).toHaveAccessibleDescription('A keyword rule for "swiggy" already exists');

    await user.type(screen.getByLabelText(/^Name/), 'x'.repeat(51));
    expect(screen.getByText('Keep it to 50 characters')).toBeInTheDocument();
    expect(seen.category).toBeUndefined();
  });

  it('falls back to a plain message when the request never lands', async () => {
    const user = userEvent.setup();
    const { onCreated } = setup({ fail: 'network' });
    await user.type(screen.getByLabelText(/^Name/), 'Pets');
    await user.click(create());
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not create category. Try again.');
    expect(onCreated).not.toHaveBeenCalled();
  });
});
