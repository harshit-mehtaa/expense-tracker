/**
 * LoanFormDialog — Add loan / Edit loan as the design lays it out: type tiles; Lender,
 * Borrowers, Amount borrowed; Tenure, First EMI on, EMI paid from; the rate's terms by
 * type; the EMI preview; For and Tax benefit; and More details for the bank's own figures.
 */
import { describe, it, expect, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { LoanFormDialog, loanSchema } from '@/components/loans/LoanFormDialog';
import type { Loan } from '@/api/loans';
import { toDateInputValue } from '@/lib/dateFormat';
import { renderPage, failOnConsoleError } from '../../support/renderPage';
import { url } from '../../support/handlers';

failOnConsoleError();

const OWNERS = [{ id: 'u-admin', name: 'Asha Mehta' }, { id: 'u-member', name: 'Ravi Mehta' }];
const ASSETS = [
  { id: 'a-1', userId: 'u-admin', assetType: 'PROPERTY', name: 'Flat 3B', value: 8500000 },
  { id: 'a-2', userId: 'u-admin', assetType: 'VEHICLE', name: 'Old car', value: 100000, soldAt: '2025-01-01T00:00:00.000Z' },
];
const ACCOUNTS = [{ id: 'acc-1', bankName: 'HDFC Bank', accountType: 'SAVINGS', accountNumberLast4: '7730' }];
const DERIVED = { emiAmount: 22093, endDate: '2046-12-05T00:00:00.000Z', preEmiAmount: null, monthlyPreEmiAmount: 19270, outstandingBalance: 2500000 };

const LOAN: Loan = {
  id: 'l-1', userId: 'u-admin', lenderName: 'SBI', loanType: 'HOME', loanAccountNumber: '998877',
  principalAmount: 5000000, outstandingBalance: 3820000, interestRate: 8.5, emiAmount: 42850, emiDate: 5,
  tenureMonths: 240, disbursementDate: '2018-09-05T00:00:00.000Z', endDate: '2038-09-05T00:00:00.000Z',
  firstEmiDate: '2018-10-05T00:00:00.000Z', isTaxDeductible: true, section24bEligible: true, prepaymentChargesAmount: 0,
  assetId: 'a-9', asset: { id: 'a-9', assetType: 'PROPERTY', name: 'Their flat', value: 1 },
  owners: [{ userId: 'u-admin', sharePercent: 60, userName: 'Asha Mehta' }, { userId: 'u-member', sharePercent: 40, userName: 'Ravi Mehta' }],
  bankAccountId: 'acc-1', rateType: 'FIXED_THEN_FLOATING', fixedUntil: '2029-12-31T00:00:00.000Z',
  rateBenchmark: 'MCLR', rateSpread: 1.5, rateResetRule: 'YEARLY', rateChangeAdjust: 'KEEP_TENURE',
};

type User = ReturnType<typeof userEvent.setup>;

function setup({ loan = null, targetUserId, derive, save }: {
  loan?: Loan | null;
  targetUserId?: string;
  derive?: () => Response | Promise<Response>;
  save?: () => Response;
} = {}) {
  const seen: { derives: any[]; body?: any; params?: URLSearchParams; method?: string } = { derives: [] };
  const onClose = vi.fn();
  const capture = async ({ request }: { request: Request }) => {
    seen.body = await request.json();
    seen.params = new URL(request.url).searchParams;
    seen.method = request.method;
    return save ? save() : HttpResponse.json({ data: { ...LOAN, ...seen.body } }, { status: 201 });
  };
  const r = renderPage(<LoanFormDialog loan={loan} targetUserId={targetUserId} ownerOptions={OWNERS} onClose={onClose} />, {
    route: '/loans',
    handlers: [
      http.get(url('/accounts'), () => HttpResponse.json({ data: ACCOUNTS })),
      http.get(url('/assets'), () => HttpResponse.json({ data: ASSETS })),
      http.post(url('/loans/derive'), async ({ request }) => {
        seen.derives.push(await request.json());
        return derive ? derive() : HttpResponse.json({ data: DERIVED });
      }),
      http.post(url('/loans'), capture),
      http.put(url('/loans/:id'), capture),
    ],
  });
  return { ...r, seen, onClose };
}

const tile = (name: string) => within(screen.getByRole('group', { name: 'Type of loan' })).getByRole('button', { name });
const submit = () => screen.getByRole('button', { name: /^(Add loan|Save loan)$/ });
const preview = () => within(screen.getByRole('region', { name: 'What it costs' }));
const nextYearDay = (day: number) => `${new Date().getFullYear() + 1}-01-${String(day).padStart(2, '0')}`;

/** The fields a new loan needs, for a first EMI next January. */
async function fillNewLoan(user: User, { day = 5, asset = 'a-1', rate = /^Rate today/ }: { day?: number; asset?: string | null; rate?: RegExp } = {}) {
  await user.type(screen.getByLabelText(/^Lender/), 'HDFC Bank');
  await user.type(screen.getByLabelText(/^Amount borrowed/), '2500000');
  fireEvent.change(screen.getByLabelText(/^First EMI on/), { target: { value: nextYearDay(day) } });
  await user.type(screen.getByLabelText(rate), rate.source.includes('Fixed') ? '8.75' : '9.25');
  if (asset) {
    await screen.findByRole('option', { name: /Flat 3B/ });
    await user.selectOptions(screen.getByLabelText(/^For/), asset);
  }
}

describe('LoanFormDialog — adding a loan', () => {
  it('lays out the design’s fields, starting on the Home tile', async () => {
    setup();
    expect(screen.getByRole('heading', { name: 'Add loan' })).toBeInTheDocument();
    expect(screen.getByText('We work out the EMI and schedule for you')).toBeInTheDocument();
    expect(tile('Home')).toHaveAttribute('aria-pressed', 'true');
    expect(tile('Home')).toHaveFocus();
    expect(within(screen.getByRole('group', { name: 'Type of loan' })).getAllByRole('button').map((b) => b.textContent))
      .toEqual(['Home', 'Car', 'Personal', 'Education', 'Gold', 'Against property', 'Business', 'Other']);
    expect(screen.getByLabelText(/^Borrowers/)).toHaveTextContent('Asha');
    expect((screen.getByLabelText(/^Tenure/) as HTMLSelectElement).selectedOptions[0].textContent).toBe('20 years · 240 months');
    expect(screen.getByRole('button', { name: 'Floating' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByLabelText('Linked to')).toHaveValue('REPO');
    expect(screen.getByLabelText('Resets')).toHaveValue('ON_BENCHMARK_CHANGE');
    expect(screen.getByLabelText('If the rate changes')).toHaveValue('KEEP_EMI');
    expect(screen.getByLabelText('Tax benefit')).toHaveValue('SECTION_24B');
    expect(await screen.findByRole('option', { name: /HDFC Bank/ })).toBeInTheDocument();
  });

  it('works out the EMI and end date on the server, and shows what the loan costs', async () => {
    const user = userEvent.setup();
    const { seen } = setup();
    await fillNewLoan(user);
    expect(await preview().findByText('₹22,093')).toBeInTheDocument();
    expect(preview().getByText('₹28,02,320')).toBeInTheDocument();
    expect(preview().getByText('Dec 2046')).toBeInTheDocument();
    expect(seen.derives.at(-1)).toEqual({
      principalAmount: 2500000, interestRate: 9.25, tenureMonths: 240, disbursementDate: `${new Date().getFullYear()}-12-05`,
    });
  });

  it('sends the loan, starting a month before its first EMI, with no pre-EMI gap', async () => {
    const user = userEvent.setup();
    const { seen, onClose } = setup({ targetUserId: 'u-member' });
    await fillNewLoan(user);
    await user.type(screen.getByLabelText('Bank’s margin over it'), '2.75');
    await user.selectOptions(screen.getByLabelText('EMI paid from'), 'acc-1');
    await preview().findByText('₹22,093');
    await user.click(submit());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(seen.params?.get('targetUserId')).toBe('u-member');
    expect(seen.body).toEqual({
      loanType: 'HOME', lenderName: 'HDFC Bank', owners: [{ userId: 'u-member', sharePercent: 100 }],
      principalAmount: 2500000, tenureMonths: 240, emiAmount: 22093, endDate: '2046-12-05',
      bankAccountId: 'acc-1', rateType: 'FLOATING', fixedUntil: null, rateBenchmark: 'REPO', rateSpread: 2.75,
      rateResetRule: 'ON_BENCHMARK_CHANGE', rateChangeAdjust: 'KEEP_EMI', assetId: 'a-1',
      isTaxDeductible: true, section24bEligible: true, prepaymentChargesAmount: 0,
      disbursementDate: `${new Date().getFullYear()}-12-05`, firstEmiDate: null, preEmiAmount: null, emiDate: 5,
      interestRate: 9.25, outstandingBalance: 2500000,
    });
    expect(screen.getByText('Loan added')).toBeInTheDocument();
  });

  it('says what is missing, at each field', async () => {
    const user = userEvent.setup();
    setup();
    await user.click(submit());
    expect(await screen.findByText('Enter the lender')).toBeInTheDocument();
    expect(screen.getByText('Enter the amount borrowed')).toBeInTheDocument();
    expect(screen.getByText('Pick the first EMI date')).toBeInTheDocument();
    expect(screen.getByText('Enter the rate')).toBeInTheDocument();
  });

  it('a personal loan needs no asset and claims no tax benefit by default', async () => {
    const user = userEvent.setup();
    const { seen, onClose } = setup();
    await user.click(tile('Personal'));
    expect(screen.getByLabelText(/^For/)).toHaveValue('');
    expect(screen.getByText('Nothing in particular')).toBeInTheDocument();
    expect(screen.getByLabelText('Tax benefit')).toHaveValue('NONE');
    await fillNewLoan(user, { asset: null });
    await preview().findByText('₹22,093');
    await user.click(submit());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(seen.body).toMatchObject({ loanType: 'PERSONAL', assetId: null, isTaxDeductible: false, section24bEligible: false });
  });

  it('keeps a tax choice the user made when the type changes', async () => {
    const user = userEvent.setup();
    setup();
    await user.selectOptions(screen.getByLabelText('Tax benefit'), 'OTHER');
    await user.click(tile('Education'));
    expect(screen.getByLabelText('Tax benefit')).toHaveValue('OTHER');
  });

  it('a fixed rate asks for no benchmark, and says the bank can still reset it', async () => {
    const user = userEvent.setup();
    const { seen, onClose } = setup();
    await user.click(screen.getByRole('button', { name: 'Fixed' }));
    expect(screen.queryByLabelText('Linked to')).not.toBeInTheDocument();
    expect(screen.getByText(/Even a fixed rate can be reset by the bank/)).toBeInTheDocument();
    await user.type(screen.getByLabelText(/^Lender/), 'HDFC Bank');
    await user.type(screen.getByLabelText(/^Amount borrowed/), '2500000');
    fireEvent.change(screen.getByLabelText(/^First EMI on/), { target: { value: nextYearDay(5) } });
    await user.type(screen.getByLabelText(/^Rate\s*\*?$/), '9.25');
    await screen.findByRole('option', { name: /Flat 3B/ });
    await user.selectOptions(screen.getByLabelText(/^For/), 'a-1');
    await preview().findByText('₹22,093');
    await user.click(submit());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(seen.body).toMatchObject({ rateType: 'FIXED', rateBenchmark: null, rateSpread: null, rateResetRule: null, rateChangeAdjust: null });
  });

  it('fixed, then floating: asks until when, and shows when the rate is locked till', async () => {
    const user = userEvent.setup();
    const { seen, onClose } = setup();
    await user.click(screen.getByRole('button', { name: 'Fixed, then floating' }));
    await fillNewLoan(user, { rate: /^Fixed rate/ });
    await user.click(submit());
    expect(await screen.findByText('Say until when the rate is fixed')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/^Fixed until/), { target: { value: '2029-12' } });
    expect(screen.getByText('After Dec 2029 it becomes floating as set below.')).toBeInTheDocument();
    expect(preview().getByText('Rate locked till')).toBeInTheDocument();
    expect(preview().getByText('Dec 2029')).toBeInTheDocument();
    await user.click(submit());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(seen.body).toMatchObject({ rateType: 'FIXED_THEN_FLOATING', fixedUntil: '2029-12-31', interestRate: 8.75 });
  });

  it('an EMI on the 29th–31st recurs on the 28th, and says so', async () => {
    const user = userEvent.setup();
    const { seen, onClose } = setup();
    await fillNewLoan(user, { day: 30 });
    expect(screen.getByText('EMIs on the 28th: not every month has a later day')).toBeInTheDocument();
    await preview().findByText('₹22,093');
    await user.click(submit());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(seen.body.emiDate).toBe(28);
  });

  it('a loan already running asks what is still owed, starting from the schedule', async () => {
    const user = userEvent.setup();
    const { seen, onClose } = setup();
    await fillNewLoan(user);
    expect(screen.queryByLabelText(/^Still owed today/)).not.toBeInTheDocument();
    const twoYearsAgo = new Date(); twoYearsAgo.setFullYear(twoYearsAgo.getFullYear() - 2); twoYearsAgo.setDate(5);
    fireEvent.change(screen.getByLabelText(/^First EMI on/), { target: { value: toDateInputValue(twoYearsAgo) } });
    const owed = await screen.findByLabelText(/^Still owed today/) as HTMLInputElement;
    await waitFor(() => expect(Number(owed.value)).toBeGreaterThan(2300000));
    expect(Number(owed.value)).toBeLessThan(2500000);
    await user.clear(owed);
    await user.type(owed, '2400000');
    await user.click(submit());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(seen.body.outstandingBalance).toBe(2400000);
  });

  it('a first EMI this month has nothing repaid yet', async () => {
    const user = userEvent.setup();
    setup();
    await fillNewLoan(user);
    const start = new Date(); start.setDate(1);
    if (toDateInputValue(start) === toDateInputValue(new Date())) return; // the 1st: not in the past
    fireEvent.change(screen.getByLabelText(/^First EMI on/), { target: { value: toDateInputValue(start) } });
    const owed = await screen.findByLabelText(/^Still owed today/) as HTMLInputElement;
    await waitFor(() => expect(Number(owed.value)).toBeGreaterThan(0));
  });

  it('will not take more owed than was borrowed', async () => {
    const user = userEvent.setup();
    setup();
    await fillNewLoan(user);
    fireEvent.change(screen.getByLabelText(/^First EMI on/), { target: { value: '2020-01-05' } });
    const owed = await screen.findByLabelText(/^Still owed today/);
    await user.clear(owed);
    await user.type(owed, '9000000');
    await user.click(submit());
    expect(await screen.findByText('Between 0 and the amount borrowed')).toBeInTheDocument();
  });

  it('will not add a loan whose end date could not be worked out, and retries', async () => {
    const user = userEvent.setup();
    let fail = true;
    const { onClose, seen } = setup({ derive: () => (fail ? HttpResponse.json({ message: 'nope' }, { status: 500 }) : HttpResponse.json({ data: DERIVED })) });
    await fillNewLoan(user);
    expect(await screen.findByText(/Couldn’t work out the EMI and end date/)).toBeInTheDocument();
    expect(submit()).toBeDisabled();
    fail = false;
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    await preview().findByText('₹22,093');
    await user.click(submit());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(seen.body).toMatchObject({ emiAmount: 22093, endDate: '2046-12-05' });
  });

  it('asks for the EMI under More details when it is cleared', async () => {
    const user = userEvent.setup();
    setup();
    await fillNewLoan(user);
    await preview().findByText('₹22,093');
    await user.clear(screen.getByLabelText('EMI the bank charges'));
    await user.click(submit());
    expect(await screen.findByText('Enter the EMI the bank charges under More details.')).toBeInTheDocument();
  });

  it('a secured loan needs the asset it is for', async () => {
    const user = userEvent.setup();
    setup();
    await fillNewLoan(user, { asset: null });
    await user.click(submit());
    expect(await screen.findByText('A secured loan needs the asset it is held against')).toBeInTheDocument();
  });

  it('keeps the dialog open and says why when saving fails', async () => {
    const user = userEvent.setup();
    const { onClose } = setup({ save: () => HttpResponse.json({ message: 'That asset is not yours' }, { status: 422 }) });
    await fillNewLoan(user);
    await preview().findByText('₹22,093');
    await user.click(submit());
    expect((await screen.findAllByText('That asset is not yours')).length).toBeGreaterThan(0);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('offers assets still owned, and a way to add one', async () => {
    const user = userEvent.setup();
    setup();
    await screen.findByRole('option', { name: /Flat 3B/ });
    expect(screen.queryByRole('option', { name: /Old car/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '+ Add a new asset' }));
    expect(screen.getByLabelText(/^Asset name/)).toBeInTheDocument();
    expect(screen.getByLabelText('Type')).toHaveValue('PROPERTY');
    // The asset form's Cancel comes before the dialog's own.
    await user.click(screen.getAllByRole('button', { name: 'Cancel' })[0]);
    expect(screen.queryByLabelText(/^Asset name/)).not.toBeInTheDocument();
  });

  it('Enter in the new asset’s fields does not submit the loan', async () => {
    const user = userEvent.setup();
    const { seen } = setup();
    await user.click(await screen.findByRole('button', { name: '+ Add a new asset' }));
    await user.type(screen.getByLabelText(/^Asset name/), 'Flat 9{Enter}');
    expect(screen.queryAllByRole('alert')).toHaveLength(0);
    expect(seen.body).toBeUndefined();
  });

  it('holds Save while the EMI and end date are being worked out', async () => {
    const user = userEvent.setup();
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    setup({ derive: async () => { await gate; return HttpResponse.json({ data: DERIVED }); } });
    await fillNewLoan(user);
    await waitFor(() => expect(submit()).toBeDisabled());
    release();
    await waitFor(() => expect(submit()).toBeEnabled());
  });

  it('selects an asset added from the dialog', async () => {
    const user = userEvent.setup();
    renderPage(<LoanFormDialog loan={null} ownerOptions={OWNERS} onClose={vi.fn()} />, {
      route: '/loans',
      handlers: [
        http.get(url('/accounts'), () => HttpResponse.json({ data: [] })),
        http.get(url('/assets'), () => HttpResponse.json({ data: ASSETS })),
        http.post(url('/assets'), () => HttpResponse.json({ data: { id: 'a-new', name: 'Flat 9', assetType: 'PROPERTY', value: 1 } }, { status: 201 })),
      ],
    });
    await user.click(screen.getByRole('button', { name: '+ Add a new asset' }));
    await user.type(screen.getByLabelText(/^Asset name/), 'Flat 9');
    await user.click(screen.getByRole('button', { name: 'Save asset' }));
    await waitFor(() => expect(screen.queryByLabelText(/^Asset name/)).not.toBeInTheDocument());
  });
});

describe('LoanFormDialog — borrowers', () => {
  it('adds a co-borrower with an equal share, and names both', async () => {
    const user = userEvent.setup();
    setup();
    await user.click(screen.getByLabelText(/^Borrowers/));
    const panel = within(screen.getByRole('group', { name: 'Borrowers and their shares' }));
    await user.click(panel.getByRole('checkbox', { name: 'Ravi Mehta' }));
    expect(screen.getByLabelText(/^Borrowers/)).toHaveTextContent('Asha & Ravi');
    expect(panel.getByLabelText('Asha Mehta’s share')).toHaveValue(50);
    expect(panel.getByLabelText('Ravi Mehta’s share')).toHaveValue(50);
    expect(panel.getByText('Shares total 100%')).toBeInTheDocument();
  });

  it('shares that do not add up to 100 are refused', async () => {
    const user = userEvent.setup();
    setup();
    await user.click(screen.getByLabelText(/^Borrowers/));
    const panel = within(screen.getByRole('group', { name: 'Borrowers and their shares' }));
    await user.click(panel.getByRole('checkbox', { name: 'Ravi Mehta' }));
    await user.clear(panel.getByLabelText('Ravi Mehta’s share'));
    await user.type(panel.getByLabelText('Ravi Mehta’s share'), '30');
    expect(panel.getByText('Shares total 80%')).toHaveClass('text-destructive');
    await user.click(submit());
    expect(await screen.findByText('Shares must add up to 100%')).toBeInTheDocument();
  });

  it('needs at least one borrower', async () => {
    const user = userEvent.setup();
    setup();
    await user.click(screen.getByLabelText(/^Borrowers/));
    await user.click(screen.getByRole('checkbox', { name: 'Asha Mehta' }));
    expect(screen.getByLabelText(/^Borrowers/)).toHaveTextContent('Choose');
    await user.click(submit());
    expect(await screen.findByText('Choose who borrowed it')).toBeInTheDocument();
  });

  it('three borrowers split 100 exactly', async () => {
    const user = userEvent.setup();
    renderPage(<LoanFormDialog loan={null} ownerOptions={[...OWNERS, { id: 'u-3', name: 'Mira' }]} onClose={vi.fn()} />, {
      route: '/loans',
      handlers: [http.get(url('/accounts'), () => HttpResponse.json({ data: [] })), http.get(url('/assets'), () => HttpResponse.json({ data: [] }))],
    });
    await user.click(screen.getByLabelText(/^Borrowers/));
    await user.click(screen.getByRole('checkbox', { name: 'Ravi Mehta' }));
    await user.click(screen.getByRole('checkbox', { name: 'Mira' }));
    expect(screen.getByLabelText('Asha Mehta’s share')).toHaveValue(33.34);
    expect(screen.getByLabelText('Mira’s share')).toHaveValue(33.33);
    expect(screen.getByLabelText(/^Borrowers/)).toHaveTextContent('Asha, Ravi & Mira');
  });
});

describe('LoanFormDialog — editing a loan', () => {
  it('fills in the loan as saved, with the rate locked', async () => {
    setup({ loan: LOAN });
    expect(screen.getByRole('heading', { name: 'Edit loan' })).toBeInTheDocument();
    expect(screen.getByLabelText(/^Lender/)).toHaveValue('SBI');
    expect(screen.getByLabelText(/^Borrowers/)).toHaveTextContent('Asha & Ravi');
    expect(screen.getByLabelText(/^First EMI on/)).toHaveValue('2018-10-05');
    expect(screen.getByRole('button', { name: 'Fixed, then floating' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByLabelText(/^Fixed rate/)).toHaveAttribute('readonly');
    expect(screen.getByLabelText(/^Fixed until/)).toHaveValue('2029-12');
    expect(screen.getByLabelText('Linked to')).toHaveValue('MCLR');
    expect(screen.getByLabelText('Bank’s margin over it')).toHaveValue('1.5');
    expect(screen.getByLabelText('Resets')).toHaveValue('YEARLY');
    expect(screen.getByLabelText('If the rate changes')).toHaveValue('KEEP_TENURE');
    expect(screen.getByLabelText('Tax benefit')).toHaveValue('SECTION_24B');
    expect(screen.getByLabelText(/^Loan account number/)).toHaveValue('998877');
    expect(preview().getByText('₹42,850')).toBeInTheDocument();
    expect(await screen.findByRole('option', { name: /Their flat/ })).toBeInTheDocument();
    expect(screen.getByLabelText(/^For/)).toHaveValue('a-9');
  });

  it('saves without touching the rate or the schedule’s start', async () => {
    const user = userEvent.setup();
    const { seen, onClose } = setup({ loan: LOAN });
    await screen.findByRole('option', { name: /Their flat/ });
    await user.clear(screen.getByLabelText(/^Lender/));
    await user.type(screen.getByLabelText(/^Lender/), 'State Bank');
    await user.click(submit());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(seen.method).toBe('PUT');
    expect(seen.body).not.toHaveProperty('interestRate');
    expect(seen.body).not.toHaveProperty('disbursementDate');
    expect(seen.body).not.toHaveProperty('firstEmiDate');
    expect(seen.body).toMatchObject({
      lenderName: 'State Bank', endDate: '2038-09-05', outstandingBalance: 3820000, emiAmount: 42850,
      owners: [{ userId: 'u-admin', sharePercent: 60 }, { userId: 'u-member', sharePercent: 40 }],
      fixedUntil: '2029-12-31', loanAccountNumber: '998877',
    });
    expect(screen.getByText('Loan updated')).toBeInTheDocument();
    expect(seen.derives).toHaveLength(0);
  });

  it('a new tenure moves the end date, never the bank’s EMI', async () => {
    const user = userEvent.setup();
    const { seen, onClose } = setup({ loan: LOAN });
    await user.selectOptions(screen.getByLabelText(/^Tenure/), '300');
    await waitFor(() => expect(seen.derives).toHaveLength(1));
    expect(await preview().findByText('Dec 2046')).toBeInTheDocument();
    expect(preview().getByText('₹42,850')).toBeInTheDocument();
    await user.click(submit());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(seen.body).toMatchObject({ tenureMonths: 300, endDate: '2046-12-05', emiAmount: 42850 });
  });

  it('a tenure changed and changed back saves the end date the loan already had', async () => {
    const user = userEvent.setup();
    const { seen, onClose } = setup({ loan: LOAN });
    await user.selectOptions(screen.getByLabelText(/^Tenure/), '300');
    await waitFor(() => expect(seen.derives).toHaveLength(1));
    expect(await preview().findByText('Dec 2046')).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText(/^Tenure/), '240');
    await user.click(submit());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(seen.body).toMatchObject({ tenureMonths: 240, endDate: '2038-09-05' });
  });

  it('says when the save unlinked EMIs of removed co-borrowers', async () => {
    const user = userEvent.setup();
    const { onClose } = setup({ loan: LOAN, save: () => HttpResponse.json({ data: { ...LOAN, unlinkedPayments: 2 } }) });
    await user.click(submit());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(await screen.findByText('2 payments by removed co-owners were unlinked and count as spending again.')).toBeInTheDocument();
    expect(screen.getByText('Loan updated')).toBeInTheDocument();
  });

  it('a new first EMI restarts the schedule from it', async () => {
    const user = userEvent.setup();
    const { seen, onClose } = setup({ loan: LOAN });
    fireEvent.change(screen.getByLabelText(/^First EMI on/), { target: { value: '2018-11-10' } });
    await waitFor(() => expect(seen.derives).toHaveLength(1));
    await user.click(submit());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(seen.body).toMatchObject({ disbursementDate: '2018-10-10', firstEmiDate: null, preEmiAmount: null, emiDate: 10 });
  });

  it('keeps a tenure that is not whole years', () => {
    setup({ loan: { ...LOAN, tenureMonths: 250 } });
    expect((screen.getByLabelText(/^Tenure/) as HTMLSelectElement).selectedOptions[0].textContent).toBe('250 months');
  });

  it('a loan from before rate types opens as floating, owned outright by its owner', () => {
    setup({
      loan: {
        ...LOAN, rateType: null, fixedUntil: null, rateBenchmark: null, rateSpread: null, rateResetRule: null,
        rateChangeAdjust: null, owners: [], firstEmiDate: null, isTaxDeductible: true, section24bEligible: false,
        loanAccountNumber: undefined, bankAccountId: null, assetId: null, asset: null, prepaymentChargesAmount: 5000,
      },
    });
    expect(screen.getByRole('button', { name: 'Floating' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByLabelText(/^Rate today/)).toHaveValue('8.5');
    expect(screen.getByLabelText(/^Borrowers/)).toHaveTextContent('Asha');
    expect(screen.getByLabelText(/^First EMI on/)).toHaveValue('2018-10-05');
    expect(screen.getByLabelText('Tax benefit')).toHaveValue('OTHER');
    expect(screen.getByLabelText(/^Prepayment charge/)).toHaveValue('5000');
  });
});

describe('loanSchema', () => {
  const base = {
    loanType: 'PERSONAL', lenderName: 'X', owners: [{ userId: 'u', sharePercent: 100 }], principalAmount: 100,
    tenureMonths: 12, firstEmiDate: '2027-01-05', rateType: 'FLOATING', interestRate: 9, rateBenchmark: 'REPO',
    rateResetRule: 'QUARTERLY', rateChangeAdjust: 'KEEP_EMI', emiAmount: 10, taxBenefit: 'NONE',
  };
  it('accepts a complete loan and rejects a margin over 20', () => {
    expect(loanSchema.safeParse(base).success).toBe(true);
    expect(loanSchema.safeParse({ ...base, rateSpread: 25 }).success).toBe(false);
    expect(loanSchema.safeParse({ ...base, prepaymentChargesAmount: -1 }).success).toBe(false);
  });
});
