/**
 * AddInvestmentDialog — kind, name, owner, then a monthly SIP, a one-time holding or
 * both; a SIP alone creates its holding as the kind picked.
 */
import { describe, it, expect, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { AddInvestmentDialog } from '@/components/investments/AddInvestmentDialog';
import { renderPage, failOnConsoleError } from '../../support/renderPage';
import { url } from '../../support/handlers';
import { server } from '../../mswServer';
import { MEMBER_USER } from '../../support/fixtures';

failOnConsoleError();

const MEMBERS = [{ id: 'u-admin', name: 'Asha' }, { id: 'u-member', name: 'Ravi' }];
const ACCOUNTS = [{ id: 'acc-1', bankName: 'SBI', accountType: 'SAVINGS', accountNumberLast4: '1188', nickname: null, userId: 'u-admin' }];

function setup({ user, targetUserId, failInvestment, failSip }: { user?: typeof MEMBER_USER; targetUserId?: string; failInvestment?: boolean; failSip?: boolean } = {}) {
  const seen: { investment?: any; sip?: any; invParams?: URLSearchParams; accountParams: string[]; order: string[] } = { accountParams: [], order: [] };
  const onClose = vi.fn();
  const r = renderPage(<AddInvestmentDialog targetUserId={targetUserId} ownerOptions={MEMBERS} onClose={onClose} />, {
    route: '/investments',
    user,
    handlers: [
      http.get(url('/accounts'), ({ request }) => {
        seen.accountParams.push(new URL(request.url).searchParams.get('userId') ?? '');
        return HttpResponse.json({ data: ACCOUNTS });
      }),
      http.post(url('/investments'), async ({ request }) => {
        seen.order.push('investment');
        seen.investment = await request.json();
        seen.invParams = new URL(request.url).searchParams;
        return failInvestment
          ? HttpResponse.json({ message: 'Name already used' }, { status: 409 })
          : HttpResponse.json({ data: { id: 'inv-1', ...seen.investment } }, { status: 201 });
      }),
      http.post(url('/investments/sip'), async ({ request }) => {
        seen.order.push('sip');
        seen.sip = await request.json();
        return failSip
          ? HttpResponse.json({ message: 'SIP date taken' }, { status: 400 })
          : HttpResponse.json({ data: { id: 'sip-1', ...seen.sip, investment: { id: 'inv-1', name: seen.sip.fundName, unitsOrQuantity: 0, purchasePricePerUnit: 0, currentPricePerUnit: 0 } } }, { status: 201 });
      }),
    ],
  });
  return { ...r, seen, onClose };
}

const kinds = () => screen.getByRole('group', { name: 'What kind?' });
const add = () => screen.getByRole('button', { name: 'Add investment' });

async function fillHolding(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText(/^(Units|Shares) held/), '400');
  await user.type(screen.getByLabelText(/^Amount invested so far/), '50,000');
  await user.type(screen.getByLabelText(/^Bought on/), '2023-04-01');
  await user.type(screen.getByLabelText(/^(Price of a unit|Share price) today/), '150');
}

describe('AddInvestmentDialog', () => {
  it('offers ten kinds, no gold, and starts on a monthly SIP into a mutual fund', () => {
    setup();
    expect(screen.getByText('Gold ETFs and SGBs go under Assets › Gold')).toBeInTheDocument();
    expect(within(kinds()).getAllByRole('button')).toHaveLength(10);
    expect(within(kinds()).getByRole('button', { name: 'Mutual fund' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Monthly SIP' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByLabelText(/^SIP amount/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/^Units held/)).not.toBeInTheDocument();
  });

  it('a SIP alone creates only the SIP, its holding made as the kind picked, paid from the owner’s account', async () => {
    const user = userEvent.setup();
    const { seen, onClose } = setup({ targetUserId: 'u-member' });
    await user.click(within(kinds()).getByRole('button', { name: 'ELSS' }));
    await user.type(screen.getByLabelText(/^Fund/), ' Mirae Tax Saver ');
    await user.type(screen.getByLabelText(/^Folio number/), '123/45');
    await user.type(screen.getByLabelText(/^SIP amount/), '5,000');
    await user.selectOptions(screen.getByLabelText(/^SIP date/), '20');
    expect(screen.getByRole('option', { name: '20th of each month' })).toBeInTheDocument();
    await screen.findByRole('option', { name: /SBI/ });
    expect(seen.accountParams).toContain('u-member');
    await user.selectOptions(screen.getByLabelText(/^Paid from/), 'acc-1');
    await user.clear(screen.getByLabelText(/^Starts/));
    await user.type(screen.getByLabelText(/^Starts/), '2026-12-20');
    await user.click(add());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(seen.order).toEqual(['sip']);
    expect(seen.sip).toEqual({
      fundName: 'Mirae Tax Saver', monthlyAmount: 5000, sipDate: 20, startDate: '2026-12-20', status: 'ACTIVE',
      investmentType: 'ELSS', folioNumber: '123/45', bankAccountId: 'acc-1',
    });
    expect(await screen.findAllByText('SIP added')).not.toHaveLength(0);
  });

  it('one-time records the holding, priced at what was paid over the units', async () => {
    const user = userEvent.setup();
    const { seen, onClose } = setup();
    await user.click(screen.getByRole('button', { name: 'One-time' }));
    expect(screen.queryByLabelText(/^SIP amount/)).not.toBeInTheDocument();
    await user.type(screen.getByLabelText(/^Fund/), 'Parag Parikh Flexi Cap');
    await fillHolding(user);
    await user.click(add());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(seen.order).toEqual(['investment']);
    expect(seen.investment).toEqual({
      type: 'MUTUAL_FUND', name: 'Parag Parikh Flexi Cap', currency: 'INR', unitsOrQuantity: 400,
      purchasePricePerUnit: 125, currentPricePerUnit: 150, purchaseDate: '2023-04-01', isTaxSaving: false,
    });
    expect(seen.invParams?.get('targetUserId')).toBe('u-admin');
  });

  it('both creates the holding first, then the SIP joins it', async () => {
    const user = userEvent.setup();
    const { seen, onClose } = setup();
    await user.click(screen.getByRole('button', { name: 'Both' }));
    await user.type(screen.getByLabelText(/^Fund/), 'Axis Bluechip');
    await user.type(screen.getByLabelText(/^SIP amount/), '2000');
    await fillHolding(user);
    await user.click(add());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(seen.order).toEqual(['investment', 'sip']);
    expect(seen.sip.investmentId).toBe('inv-1');
    expect(seen.sip).not.toHaveProperty('investmentType');
    expect(seen.sip).not.toHaveProperty('bankAccountId');
  });

  it('when the SIP fails after the holding saved, says so and closes rather than invite a duplicate', async () => {
    const user = userEvent.setup();
    const { onClose } = setup({ failSip: true });
    await user.click(screen.getByRole('button', { name: 'Both' }));
    await user.type(screen.getByLabelText(/^Fund/), 'Axis Bluechip');
    await user.type(screen.getByLabelText(/^SIP amount/), '2000');
    await fillHolding(user);
    await user.click(add());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(await screen.findAllByText('Investment added, but not its SIP: SIP date taken. Add it from Manage SIPs.')).not.toHaveLength(0);
  });

  it('a SIP alone that fails shows the error and stays open', async () => {
    const user = userEvent.setup();
    const { onClose } = setup({ failSip: true });
    await user.type(screen.getByLabelText(/^Fund/), 'Axis Bluechip');
    await user.type(screen.getByLabelText(/^SIP amount/), '2000');
    await user.click(add());
    expect(await screen.findByRole('alert')).toHaveTextContent('SIP date taken');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('an error with no message from the server still says it was not saved', async () => {
    const user = userEvent.setup();
    setup();
    server.use(http.post(url('/investments/sip'), () => HttpResponse.error()));
    await user.type(screen.getByLabelText(/^Fund/), 'Axis Bluechip');
    await user.type(screen.getByLabelText(/^SIP amount/), '2000');
    await user.click(add());
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not save investment. Try again.');
  });

  it('kinds without SIPs record only a holding, named for what they are', async () => {
    const user = userEvent.setup();
    const { seen } = setup({ failInvestment: true });
    await user.click(within(kinds()).getByRole('button', { name: 'Stock' }));
    expect(screen.queryByRole('group', { name: 'How are you investing?' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/^Folio number/)).not.toBeInTheDocument();
    expect(screen.getByText('Holding details')).toBeInTheDocument();
    await user.type(screen.getByLabelText(/^Stock/), 'Infosys');
    await fillHolding(user);
    await user.click(add());
    expect(await screen.findByRole('alert')).toHaveTextContent('Name already used');
    expect(seen.investment.type).toBe('STOCKS_INDIA');
    await user.click(within(kinds()).getByRole('button', { name: 'PPF' }));
    expect(screen.getByLabelText(/^Name/)).toBeInTheDocument();
  });

  it('says what is missing for a SIP and for a holding', async () => {
    const user = userEvent.setup();
    const { seen } = setup();
    await user.clear(screen.getByLabelText(/^Starts/));
    await user.click(add());
    for (const m of ['Enter the fund', 'Enter the SIP amount', 'Pick when it starts']) expect(screen.getByText(m)).toBeInTheDocument();
    expect(screen.getByLabelText(/^Fund/)).toHaveAccessibleDescription('Enter the fund');
    await user.click(within(kinds()).getByRole('button', { name: 'Crypto' }));
    await user.click(add());
    for (const m of ['Enter the name', 'Enter the units you hold', 'Enter what you have put in', 'Pick the date', 'Enter the price of one unit today']) {
      expect(screen.getByText(m)).toBeInTheDocument();
    }
    await user.type(screen.getByLabelText(/^Bought on/), '2099-01-01');
    expect(screen.getByText('Cannot be in the future')).toBeInTheDocument();
    expect(seen.order).toEqual([]);
  });

  it('a member owns what they add; the owner is not theirs to pick', async () => {
    const user = userEvent.setup();
    const { seen } = setup({ user: MEMBER_USER });
    await waitFor(() => expect(screen.getByLabelText(/^Owner/)).toHaveValue('u-member'));
    expect(screen.getByLabelText(/^Owner/)).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'One-time' }));
    await user.type(screen.getByLabelText(/^Fund/), 'HDFC Index');
    await fillHolding(user);
    await user.click(add());
    await waitFor(() => expect(seen.investment).toBeDefined());
    expect(seen.invParams?.get('targetUserId')).toBeNull();
  });

  it('picking another owner offers their accounts', async () => {
    const user = userEvent.setup();
    const { seen } = setup();
    await screen.findByRole('option', { name: 'Ravi' });
    await user.selectOptions(screen.getByLabelText(/^Owner/), 'u-member');
    await waitFor(() => expect(seen.accountParams).toContain('u-member'));
  });
});
