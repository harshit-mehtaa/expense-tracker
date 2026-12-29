/**
 * AddPolicyDialog — the cover, insurer, number, holder, sum and premium, with the start
 * worked back from the next due date; tax eligibility follows the cover. A nominee, the
 * document and a vehicle cover's vehicles are recorded once the policy is saved.
 */
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { AddPolicyDialog } from '@/components/insurance/AddPolicyDialog';
import { renderPage, failOnConsoleError } from '../../support/renderPage';
import { url } from '../../support/handlers';
import { MEMBER_USER } from '../../support/fixtures';
import api from '@/lib/api';

failOnConsoleError();

// 11 Dec 2026 IST. Only Date is faked, so MSW and user-event keep real timers.
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-12-11T06:00:00Z')); });
afterEach(() => { vi.useRealTimers(); });

const MEMBERS = [{ id: 'u-admin', name: 'Asha' }, { id: 'u-member', name: 'Ravi' }, { id: 'u-3', name: 'Meera' }];
const CITY = { id: 'a-1', assetType: 'VEHICLE', name: 'Honda City', registrationNumber: 'KA01AB1234', insurancePolicyId: null, soldAt: null };
const ACTIVA = { id: 'a-2', assetType: 'VEHICLE', name: 'Activa', registrationNumber: null, insurancePolicyId: 'p-old', insurancePolicy: { providerName: 'ICICI Lombard' }, soldAt: null };
const SOLD = { id: 'a-3', assetType: 'VEHICLE', name: 'Old Alto', registrationNumber: null, insurancePolicyId: null, soldAt: '2025-01-01' };
const FLAT = { id: 'a-4', assetType: 'OTHER', name: 'Piano', insurancePolicyId: null, soldAt: null };

function setup({ user, targetUserId, fail, failNominee, failDoc, failLink, assets = [CITY, ACTIVA, SOLD, FLAT] }: {
  user?: typeof MEMBER_USER; targetUserId?: string; fail?: 'refused' | 'network'; failNominee?: boolean; failDoc?: boolean;
  failLink?: string; assets?: unknown[] | 'error';
} = {}) {
  const seen: { policy?: any; params?: URLSearchParams; nomination?: { path: string; body: any }; docPosted?: boolean; links: Record<string, any>; assetParams: string[] } = { links: {}, assetParams: [] };
  const onClose = vi.fn();
  const r = renderPage(<AddPolicyDialog targetUserId={targetUserId} ownerOptions={MEMBERS} onClose={onClose} />, {
    route: '/insurance',
    user,
    handlers: [
      http.get(url('/assets'), ({ request }) => {
        seen.assetParams.push(new URL(request.url).searchParams.get('targetUserId') ?? '');
        return assets === 'error' ? HttpResponse.json({ message: 'down' }, { status: 500 }) : HttpResponse.json({ data: assets });
      }),
      http.post(url('/insurance'), async ({ request }) => {
        if (fail === 'network') return HttpResponse.error();
        seen.policy = await request.json();
        seen.params = new URL(request.url).searchParams;
        return fail === 'refused'
          ? HttpResponse.json({ message: 'Policy number already used' }, { status: 409 })
          : HttpResponse.json({ data: { id: 'p-new', ...seen.policy } }, { status: 201 });
      }),
      http.put(url('/nominees/:kind/:id'), async ({ request, params }) => {
        seen.nomination = { path: `${params.kind}/${params.id}`, body: await request.json() };
        return failNominee ? HttpResponse.json({ message: 'no' }, { status: 400 }) : new HttpResponse(null, { status: 204 });
      }),
      http.post(url('/documents'), () => {
        // jsdom's FormData does not survive MSW's interception: the body is read off the client call.
        seen.docPosted = true;
        return failDoc ? HttpResponse.json({ message: 'no' }, { status: 400 }) : HttpResponse.json({ data: { id: 'd-1' } }, { status: 201 });
      }),
      http.put(url('/assets/:id'), async ({ request, params }) => {
        seen.links[params.id as string] = await request.json();
        return params.id === failLink ? HttpResponse.json({ message: 'no' }, { status: 500 }) : HttpResponse.json({ data: {} });
      }),
    ],
  });
  return { ...r, seen, onClose };
}

const covers = () => screen.getByRole('group', { name: 'Type of cover' });
const add = () => screen.getByRole('button', { name: 'Add policy' });
const tax = () => screen.queryByRole('status', { name: 'Tax benefit' });

async function fill(user: ReturnType<typeof userEvent.setup>, { premium = '32,500', nextDue = '2027-03-15' } = {}) {
  await user.type(screen.getByLabelText(/^Insurer/), ' Star Health ');
  await user.type(screen.getByLabelText(/^Policy number/), 'SH-001');
  await user.type(screen.getByLabelText(/^Sum (insured|assured)/), '10,00,000');
  await user.type(screen.getByLabelText(/^Premium/), premium);
  await user.type(screen.getByLabelText(/^Next due/), nextDue);
}

describe('AddPolicyDialog', () => {
  it('offers eight covers, health first, with the rarer ones under Other', async () => {
    const user = userEvent.setup();
    setup();
    expect(screen.getByText('Premiums show up in Reminders and the 80C / 80D tracker')).toBeInTheDocument();
    expect(within(covers()).getAllByRole('button')).toHaveLength(8);
    expect(within(covers()).getByRole('button', { name: 'Health' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByLabelText('Which cover?')).not.toBeInTheDocument();
    await user.click(within(covers()).getByRole('button', { name: 'Other' }));
    expect(within(screen.getByLabelText('Which cover?')).getAllByRole('option').map((o) => o.textContent))
      .toEqual(['Whole life', 'Super top-up', 'Critical illness', 'Travel']);
  });

  it('a member’s health policy: 80D, the start worked back from the next due date, the figures it feeds refreshed', async () => {
    const user = userEvent.setup();
    const { seen, onClose, queryClient } = setup({ user: MEMBER_USER });
    expect(screen.queryByLabelText(/^Policyholder/)).not.toBeInTheDocument();
    expect(within(tax()!).getByText('80D · self & family')).toBeInTheDocument();
    expect(within(tax()!).getByText('up to ₹25,000')).toBeInTheDocument();
    await fill(user, { premium: '12,000' });
    expect(within(tax()!).getByText('up to ₹12,000')).toBeInTheDocument();
    await user.click(screen.getByLabelText(/It covers my parents/));
    expect(within(tax()!).getByText('80D · parents')).toBeInTheDocument();
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
    await user.click(add());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(seen.policy).toEqual({
      policyType: 'HEALTH', providerName: 'Star Health', policyNumber: 'SH-001', policyName: 'Star Health health',
      sumAssured: 1000000, premiumAmount: 12000, premiumFrequency: 'ANNUALLY', premiumDueDate: 15, startDate: '2026-03-15',
      is80cEligible: false, is80dEligible: true, isForParents: true,
    });
    expect(seen.params?.get('targetUserId')).toBeNull();
    expect(seen.nomination).toBeUndefined();
    expect(seen.docPosted).toBeUndefined();
    const keys = invalidate.mock.calls.map(([f]) => f?.queryKey);
    expect(keys).toEqual(expect.arrayContaining([['insurance'], ['tax-80c'], ['dashboard']]));
    expect(keys).not.toContainEqual(['assets']);
    expect(await screen.findAllByText('Policy added')).not.toHaveLength(0);
  });

  it('life cover counts toward 80C, a year of premiums against the ₹1.5 lakh cap; a monthly premium is twelve a year', async () => {
    const user = userEvent.setup();
    const { seen, onClose } = setup();
    await user.click(within(covers()).getByRole('button', { name: 'Term life' }));
    expect(screen.queryByLabelText(/It covers my parents/)).not.toBeInTheDocument();
    expect(within(tax()!).getByText('80C')).toBeInTheDocument();
    expect(within(tax()!).getByText('up to ₹1,50,000')).toBeInTheDocument();
    await fill(user, { premium: '2,000', nextDue: '2026-12-20' });
    await user.selectOptions(screen.getByLabelText(/^Paid/), 'MONTHLY');
    expect(within(tax()!).getByText('up to ₹24,000')).toBeInTheDocument();
    await user.click(add());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(seen.policy).toMatchObject({
      policyType: 'TERM_LIFE', policyName: 'Star Health term life', premiumFrequency: 'MONTHLY', premiumDueDate: 20,
      startDate: '2026-11-20', is80cEligible: true, is80dEligible: false, isForParents: false,
    });
  });

  it('cover with no tax benefit shows none; an admin picks the holder; Other sends the cover chosen', async () => {
    const user = userEvent.setup();
    const { seen, onClose } = setup({ targetUserId: 'u-admin' });
    await user.click(within(covers()).getByRole('button', { name: 'Other' }));
    await user.selectOptions(screen.getByLabelText('Which cover?'), 'TRAVEL');
    expect(tax()).toBeNull();
    expect(screen.getByLabelText(/^Sum insured/)).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText(/^Policyholder/), 'u-member');
    await user.selectOptions(screen.getByLabelText(/^Paid/), 'SINGLE');
    await fill(user, { nextDue: '2027-02-01' });
    await user.click(add());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(seen.params?.get('targetUserId')).toBe('u-member');
    expect(seen.policy).toMatchObject({ policyType: 'TRAVEL', premiumFrequency: 'SINGLE', startDate: '2027-02-01', is80cEligible: false, is80dEligible: false });
  });

  it('vehicle cover offers the holder’s unsold vehicles, and links the ones ticked once the policy exists', async () => {
    const user = userEvent.setup();
    const { seen, onClose, queryClient } = setup({ targetUserId: 'u-member' });
    await user.click(within(covers()).getByRole('button', { name: 'Vehicle' }));
    const city = await screen.findByRole('checkbox', { name: /Honda City · KA01AB1234/ });
    expect(seen.assetParams).toContain('u-member');
    expect(city).not.toBeChecked();
    expect(screen.getByText('Now on ICICI Lombard; ticking moves it here')).toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: /Old Alto/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: /Piano/ })).not.toBeInTheDocument();
    await user.click(city);
    await user.click(screen.getByRole('checkbox', { name: /Activa/ }));
    await user.click(screen.getByRole('checkbox', { name: /Activa/ }));
    await user.click(screen.getByRole('checkbox', { name: /Activa/ }));
    await fill(user);
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
    await user.click(add());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(seen.links).toEqual({ 'a-1': { insurancePolicyId: 'p-new' }, 'a-2': { insurancePolicyId: 'p-new' } });
    expect(invalidate.mock.calls.map(([f]) => f?.queryKey)).toContainEqual(['assets']);
  });

  it('says when a vehicle could not be linked after the policy saved', async () => {
    const user = userEvent.setup();
    const { onClose } = setup({ failLink: 'a-2' });
    await user.click(within(covers()).getByRole('button', { name: 'Vehicle' }));
    await user.click(await screen.findByRole('checkbox', { name: /Honda City/ }));
    await user.click(screen.getByRole('checkbox', { name: /Activa/ }));
    await fill(user);
    await user.click(add());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(await screen.findAllByText('Policy added, but could not link 1 of 2 vehicles. Try again from the policy.')).not.toHaveLength(0);
  });

  it('a vehicle list that fails to load, or is empty, says so', async () => {
    const user = userEvent.setup();
    const { unmount } = setup({ assets: 'error' });
    await user.click(within(covers()).getByRole('button', { name: 'Vehicle' }));
    expect(await screen.findByText('Could not load vehicles. Link them from the policy later.')).toBeInTheDocument();
    unmount();
    setup({ assets: [] });
    await user.click(within(covers()).getByRole('button', { name: 'Vehicle' }));
    expect(await screen.findByText('No vehicles yet. Add one under Assets first.')).toBeInTheDocument();
  });

  it('records a nominee from the family but the holder, and attaches the policy document', async () => {
    const user = userEvent.setup();
    const { seen, onClose } = setup();
    const nominee = screen.getByLabelText(/^Nominee/);
    await waitFor(() => expect(within(nominee).getAllByRole('option').map((o) => o.textContent)).toEqual(['Not set', 'Ravi', 'Meera']));
    await user.selectOptions(nominee, 'u-member');
    await user.selectOptions(screen.getByLabelText(/^Policyholder/), 'u-member');
    expect(nominee).toHaveValue('');
    await user.selectOptions(screen.getByLabelText(/^Policyholder/), 'u-3');
    await user.selectOptions(nominee, 'u-admin');
    const pdf = new File(['%PDF'], 'policy.pdf', { type: 'application/pdf' });
    await user.upload(screen.getByLabelText(/^Policy document/), pdf);
    expect(screen.getByText('policy.pdf')).toBeInTheDocument();
    await fill(user);
    const post = vi.spyOn(api, 'post');
    await user.click(add());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    const [, form, config] = post.mock.calls.find(([path]) => path === '/documents')!;
    expect((form as FormData).get('entityType')).toBe('InsurancePolicy');
    expect((form as FormData).get('entityId')).toBe('p-new');
    expect(((form as FormData).get('file') as File).name).toBe('policy.pdf');
    expect(config).toEqual({ headers: { 'Content-Type': 'multipart/form-data' } });
    post.mockRestore();
    expect(seen.nomination).toEqual({
      path: 'INSURANCE_POLICY/p-new',
      body: { status: 'SET', nominees: [{ name: 'Asha', relation: null, sharePercent: '100' }], needsUpdateReason: null, nominatedOn: null },
    });
  });

  it('when the nominee and the document fail after the policy saved, says both and closes', async () => {
    const user = userEvent.setup();
    const { onClose } = setup({ failNominee: true, failDoc: true });
    await user.selectOptions(screen.getByLabelText(/^Nominee/), 'u-member');
    await user.upload(screen.getByLabelText(/^Policy document/), new File(['%PDF'], 'p.pdf', { type: 'application/pdf' }));
    await fill(user);
    await user.click(add());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(await screen.findAllByText('Policy added, but could not record its nominee or attach its document. Try again from the policy.')).not.toHaveLength(0);
  });

  it('says what is missing, refuses a past due date and a document over the limit', async () => {
    const user = userEvent.setup();
    const { seen } = setup();
    await user.click(add());
    for (const text of ['Enter the insurer', 'Enter the policy number', 'Enter the sum insured', 'Enter the premium', 'Pick when it is next due']) {
      expect(screen.getByText(text)).toBeInTheDocument();
    }
    await user.click(within(covers()).getByRole('button', { name: 'Endowment' }));
    expect(screen.getByText('Enter the sum assured')).toBeInTheDocument();
    await user.type(screen.getByLabelText(/^Next due/), '2026-12-10');
    expect(screen.getByText('Pick today or later')).toBeInTheDocument();
    const big = new File(['x'], 'big.pdf', { type: 'application/pdf' });
    Object.defineProperty(big, 'size', { value: 11 * 1024 * 1024 });
    await user.upload(screen.getByLabelText(/^Policy document/), big);
    expect(screen.getByText('File too large (limit is 10 MB)')).toBeInTheDocument();
    expect(seen.policy).toBeUndefined();
  });

  it('keeps the dialog open and says why when the save is refused', async () => {
    const user = userEvent.setup();
    const { onClose } = setup({ fail: 'refused' });
    await fill(user);
    await user.click(add());
    expect(await screen.findByText('Policy number already used', { selector: '[role="alert"]' })).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('an error with no message from the server still says it was not saved', async () => {
    const user = userEvent.setup();
    setup({ fail: 'network' });
    await fill(user);
    await user.click(add());
    expect(await screen.findByText('Could not save policy. Try again.')).toBeInTheDocument();
  });
});
