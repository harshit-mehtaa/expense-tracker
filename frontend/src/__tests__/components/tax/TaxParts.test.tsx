/**
 * The Tax Centre's shared pieces (components/tax): the tab context guard, the dialog,
 * the meter, the member select, the people/due-date hooks and the profile form's less
 * travelled paths. The tabs' own tests cover the common paths.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Meter, MemberScopeSelect, TaxDialog, useTaxTabs } from '@/components/tax/parts';
import { num, useAdvanceDueDates, useTaxPeople } from '@/components/tax/useTaxPeople';
import { TaxProfileForm } from '@/components/tax/TaxProfileForm';
import { setAmountsHidden } from '@/lib/indianFormat';
import { compactRupees, dayMonth, firstName, gainTone, monthYear } from '@/components/investments/parts';
import { useMemberSelector } from '@/hooks/useMemberSelector';
import { renderPage, failOnConsoleError } from '../../support/renderPage';
import { url } from '../../support/handlers';
import { MEMBER_USER } from '../../support/fixtures';

failOnConsoleError();

const PROFILE = { id: 'prof-1', regime: 'OLD', grossSalary: 1200000, hraReceived: 0, rentPaidMonthly: 0, cityType: 'METRO' };
const formHandlers = (loans: object[] = [], linkedAdvanceTax = 0) => [
  http.get(url('/tax/profile'), () => HttpResponse.json({ data: PROFILE })),
  http.get(url('/tax/summary'), () => HttpResponse.json({
    data: { advanceTax: { manual: 0, linked: linkedAdvanceTax, effective: linkedAdvanceTax } },
  })),
  http.get(url('/tax/80c-tracker'), () => HttpResponse.json({ data: null })),
  http.get(url('/loans'), () => HttpResponse.json({ data: loans })),
];

describe('useTaxTabs', () => {
  it('refuses to run outside the Tax Centre', () => {
    function Orphan() { useTaxTabs(); return null; }
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => render(<Orphan />)).toThrow('useTaxTabs must be used inside the Tax Centre');
    spy.mockRestore();
  });
});

describe('TaxDialog', () => {
  it('closes on Escape and on the backdrop, not on a click inside', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(<TaxDialog title="Edit" subtitle="Yours" onClose={onClose}><p>Body</p></TaxDialog>);
    const dialog = screen.getByRole('dialog', { name: 'Edit' });

    await user.click(screen.getByText('Body'));
    await user.keyboard('a');
    expect(onClose).not.toHaveBeenCalled();

    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
    await user.click(dialog.parentElement!);
    expect(onClose).toHaveBeenCalledTimes(2);
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(3);
  });
});

describe('Meter', () => {
  it('fills nothing when there is no maximum, and caps at full', () => {
    const { container, rerender } = render(<Meter value={50} max={0} />);
    expect((container.querySelector('[aria-hidden] > div') as HTMLElement).style.width).toBe('0%');
    rerender(<Meter value={500} max={100} />);
    expect((container.querySelector('[aria-hidden] > div') as HTMLElement).style.width).toBe('100%');
    rerender(<Meter value={10} max={100} segments={[]} />);
    expect((container.querySelector('[aria-hidden] > div') as HTMLElement).style.width).toBe('10%');
  });
});

describe('MemberScopeSelect', () => {
  function Probe({ allowEveryone }: { allowEveryone: boolean }) {
    const { viewUserId } = useMemberSelector();
    return <><MemberScopeSelect allowEveryone={allowEveryone} /><output>{viewUserId ?? 'everyone'}</output></>;
  }

  it('lets an admin pick a member and go back to everyone', async () => {
    const user = userEvent.setup();
    renderPage(<Probe allowEveryone />);
    const select = await screen.findByLabelText('Whose tax to show');
    expect(select).toHaveValue('');
    await user.selectOptions(select, 'u-member');
    expect(screen.getByRole('status')).toHaveTextContent('u-member');
    await user.selectOptions(select, '');
    expect(screen.getByRole('status')).toHaveTextContent('everyone');
  });

  it('shows the admin themself when everyone is not an option', async () => {
    renderPage(<Probe allowEveryone={false} />);
    expect(await screen.findByLabelText('Whose tax to show')).toHaveValue('u-admin');
    expect(screen.queryByRole('option', { name: 'Everyone' })).toBeNull();
  });

  it('is not shown to a member', async () => {
    renderPage(<Probe allowEveryone />, { user: MEMBER_USER });
    await screen.findByRole('status');
    expect(screen.queryByLabelText('Whose tax to show')).toBeNull();
  });
});

describe('useTaxPeople and friends', () => {
  it('num() reads numbers and Decimal strings, and treats junk as zero', () => {
    expect(num('1250.50')).toBe(1250.5);
    expect(num(7)).toBe(7);
    expect(num('abc')).toBe(0);
    expect(num(undefined)).toBe(0);
  });

  it('keys the seeded advance-tax dates by cumulative percentage', async () => {
    function Dates() {
      const dates = useAdvanceDueDates('2026-27');
      return <output>{JSON.stringify(dates)}</output>;
    }
    renderPage(<Dates />, {
      handlers: [http.get(url('/tax/advance-tax-calendar'), () => HttpResponse.json({
        data: [{ percentageDue: 15, dueDate: '2026-06-15' }, { percentageDue: 45, dueDate: '2026-09-16' }],
      }))],
    });
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('{"15":"2026-06-15","45":"2026-09-16"}'));
  });

  it('lists the family, signed-in user first, when an admin has nobody picked', async () => {
    function People() {
      const { people, familyWide, scoped } = useTaxPeople();
      return <output>{`${familyWide}|${scoped?.firstName}|${people.map((p) => `${p.firstName}:${p.target ?? 'self'}`).join(',')}`}</output>;
    }
    renderPage(<People />);
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('true|Asha|Asha:self,Ravi:u-member'));
  });
});

describe('TaxProfileForm — less travelled paths', () => {
  it('offers the 24(b) figure estimated from eligible home loans, and fills it in', async () => {
    const user = userEvent.setup();
    renderPage(<TaxProfileForm fy="2026-27" />, {
      handlers: formHandlers([
        { id: 'l-1', section24bEligible: true, outstandingBalance: '2000000', interestRate: '8.5', principalAmount: '2500000', emiAmount: '25000' },
        { id: 'l-2', section24bEligible: false, outstandingBalance: '500000', interestRate: '10', principalAmount: '600000', emiAmount: '12000' },
      ]),
    });
    // 8.5% of ₹20 lakh; the car loan doesn't count.
    await user.click(await screen.findByRole('button', { name: /Est\. from loans: ~₹1,70,000/ }));
    expect(screen.getByLabelText(/24\(b\)/)).toHaveValue(170000);
  });

  it('says Saved and tells the caller once the profile is stored', async () => {
    const user = userEvent.setup();
    const onSaved = vi.fn();
    renderPage(<TaxProfileForm fy="2026-27" onSaved={onSaved} />, {
      handlers: [http.post(url('/tax/profile'), () => HttpResponse.json({ data: PROFILE })), ...formHandlers()],
    });
    await waitFor(() => expect(screen.getByLabelText(/gross salary/i)).toHaveValue(1200000));
    await user.click(screen.getByRole('button', { name: /calculate & save/i }));
    expect(await screen.findByText('Saved')).toBeInTheDocument();
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it('shows why a save failed', async () => {
    const user = userEvent.setup();
    renderPage(<TaxProfileForm fy="2026-27" />, {
      handlers: [
        http.post(url('/tax/profile'), () => HttpResponse.json({ message: 'Profile locked' }, { status: 409 })),
        ...formHandlers(),
      ],
    });
    await waitFor(() => expect(screen.getByLabelText(/gross salary/i)).toHaveValue(1200000));
    await user.click(screen.getByRole('button', { name: /calculate & save/i }));
    expect(await screen.findAllByText(/Profile locked|Request failed/)).not.toHaveLength(0);
  });

  it('shows linked advance tax hint when bank transactions are linked for the FY', async () => {
    renderPage(<TaxProfileForm fy="2026-27" />, { handlers: formHandlers([], 48000) });
    expect(await screen.findByText(/Linked from transactions: ₹48,000/)).toBeInTheDocument();
  });
});

describe('investments/parts helpers the Tax Centre uses', () => {
  it('compactRupees masks crore, lakh and whole rupees alike while amounts are hidden', () => {
    setAmountsHidden(true);
    expect([compactRupees(13041906), compactRupees(-3740000), compactRupees(82000)]).toEqual(['₹••••', '−₹••••', '₹••••']);
  });

  it('compactRupees picks crore, lakh or whole rupees, and keeps the sign', () => {
    expect(compactRupees(13041906)).toBe('₹1.30 Cr');
    expect(compactRupees(-3740000)).toBe('−₹37.4L');
    expect(compactRupees(82000)).toBe('₹82,000');
  });

  it('dates and names degrade to a dash or blank on missing input', () => {
    expect(dayMonth(null)).toBe('—');
    expect(dayMonth('not a date')).toBe('—');
    expect(dayMonth('2026-12-15')).toBe('15 Dec');
    expect(monthYear(undefined)).toBe('—');
    expect(monthYear('garbage')).toBe('—');
    expect(firstName(null)).toBe('');
    expect(firstName('  Asha Mehta ')).toBe('Asha');
    expect(gainTone(0)).toBe('text-muted-foreground');
  });
});
