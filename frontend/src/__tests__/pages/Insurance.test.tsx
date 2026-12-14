/**
 * Insurance page — smoke. Full bar applies: this page has a real loading state
 * ("Loading policies…") distinct from its empty state, so the loading -> loaded
 * transition is genuinely observable.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import InsurancePage from '@/pages/insurance/Insurance';
import { renderPage, failOnConsoleError } from '../support/renderPage';
import { url } from '../support/handlers';
import { MEMBER_USER, ADMIN_USER } from '../support/fixtures';
import { formatDate } from '@/lib/dateFormat';

failOnConsoleError();

const POLICY = {
  id: 'p-1',
  userId: 'u-member',
  policyName: 'Family Floater',
  policyType: 'HEALTH',
  insurer: 'Star Health',
  policyNumber: 'SH-001',
  sumAssured: 1000000,
  premiumAmount: 125000, // -> ₹1,25,000.00
  premiumFrequency: 'ANNUAL',
  premiumDueDate: 15,
  startDate: '2024-04-01T00:00:00.000Z',
  endDate: '2034-04-01T00:00:00.000Z',
  userName: 'Asha',
};

// providerName (not `insurer`, which POLICY above uses) — matches what the component
// actually reads via register('providerName'); startEdit's blanket setValue loop only
// populates fields present on the fixture, so an edit-and-submit test needs the real shape.
const VEHICLE_POLICY = {
  ...POLICY, id: 'p-2', policyType: 'VEHICLE', policyName: 'Two Wheeler Cover', providerName: 'HDFC Ergo',
};

const insuranceHandlers = (policies: unknown[] = [POLICY], d80: unknown = { total: 25000 }) => [
  http.get(url('/insurance'), () => HttpResponse.json({ data: policies })),
  http.get(url('/insurance/80d-summary'), () => HttpResponse.json({ data: d80 })),
];

const VEHICLE_A = { id: 'a-1', assetType: 'VEHICLE', name: 'Honda City', registrationNumber: 'KA01AB1234', insurancePolicyId: null };
const VEHICLE_B = { id: 'a-2', assetType: 'VEHICLE', name: 'Activa', registrationNumber: null, insurancePolicyId: null };

const assetHandlers = (assets: unknown[] = [VEHICLE_A, VEHICLE_B]) => [
  http.get(url('/assets'), () => HttpResponse.json({ data: assets })),
];

/** A key/value row's value on a policy card: "Covers", "Nominee". */
function kv(card: HTMLElement, key: string): HTMLElement {
  return within(card).getByText(key).closest('div')!.querySelector('dd') as HTMLElement;
}
const cardOf = (policyName: string) => screen.getByRole('article', { name: policyName });

/** A card's policy name is its edit button, and the card's first button. */
async function openEditForm(user: ReturnType<typeof userEvent.setup>, policyName: string) {
  await screen.findByText(policyName);
  const card = screen.getByText(policyName).closest('[data-card]') as HTMLElement;
  await user.click(within(card).getAllByRole('button')[0]);
}

describe('Insurance page — smoke', () => {
  it('shows loading, then renders policy data (the loading->loaded transition)', async () => {
    renderPage(<InsurancePage />, { route: '/insurance', handlers: insuranceHandlers() });

    // Leg 2: a genuine loading affordance, distinct from the empty state.
    expect(screen.getByText(/Loading policies/i)).toBeInTheDocument();

    // Leg 3: sentinel appears only once data lands; loading is gone.
    expect(await screen.findByText('Family Floater')).toBeInTheDocument();
    expect(screen.queryByText(/Loading policies/i)).toBeNull();

    // Leg 4: exact Indian formatting with lakh grouping, annualised on the card.
    const card = within(cardOf('Family Floater'));
    expect(card.getByText('₹1,25,000')).toBeInTheDocument();
    expect(card.getByText('A year')).toBeInTheDocument();
  });

  it('renders the page heading', async () => {
    renderPage(<InsurancePage />, { route: '/insurance', handlers: insuranceHandlers() });
    expect(
      await screen.findByRole('heading', { level: 1, name: /insurance/i }),
    ).toBeInTheDocument();
  });

  it('renders the empty state when there are no policies', async () => {
    renderPage(<InsurancePage />, { route: '/insurance', handlers: insuranceHandlers([]) });
    expect(await screen.findByText(/No insurance policies added yet/i)).toBeInTheDocument();
  });

  it('a MEMBER can open the add-policy form', async () => {
    // MEMBER: create controls are gated on !isViewingFamilyWide.
    const user = userEvent.setup();
    renderPage(<InsurancePage />, {
      route: '/insurance', handlers: insuranceHandlers(), user: MEMBER_USER,
    });
    await screen.findByText('Family Floater');

    await user.click(await screen.findByRole('button', { name: /add policy/i }));

    expect(await screen.findByRole('heading', { name: /add.*polic/i })).toBeInTheDocument();
  });

  it('names the policyholder as covered when a policy has no linked vehicles (assets field absent)', async () => {
    renderPage(<InsurancePage />, { route: '/insurance', handlers: insuranceHandlers() });
    await screen.findByText('Family Floater');
    expect(kv(cardOf('Family Floater'), 'Covers')).toHaveTextContent(/^RRavi$/); // avatar initial, then the member's name
  });

  it('shows a single linked vehicle with its registration number', async () => {
    const withOneVehicle = { ...POLICY, assets: [{ id: 'a-1', name: 'Honda City', registrationNumber: 'KA01AB1234', soldAt: null }] };
    renderPage(<InsurancePage />, { route: '/insurance', handlers: insuranceHandlers([withOneVehicle]) });
    await screen.findByText('Family Floater');
    expect(kv(cardOf('Family Floater'), 'Covers')).toHaveTextContent('Honda City(KA01AB1234)');
  });

  it('shows multiple linked vehicles', async () => {
    const withTwoVehicles = {
      ...POLICY,
      assets: [
        { id: 'a-1', name: 'Honda City', registrationNumber: 'KA01AB1234', soldAt: null },
        { id: 'a-2', name: 'Activa', registrationNumber: null, soldAt: null },
      ],
    };
    renderPage(<InsurancePage />, { route: '/insurance', handlers: insuranceHandlers([withTwoVehicles]) });
    await screen.findByText('Family Floater');
    expect(screen.getByText(/Honda City/)).toBeInTheDocument();
    expect(screen.getByText('Activa')).toBeInTheDocument();
    // A comma separates entries but a trailing one after the last is a real regression
    // (index-based conditional — easy to get backwards in a future edit).
    expect(kv(cardOf('Family Floater'), 'Covers').textContent).toMatch(/Honda City.*KA01AB1234.*,\s*Activa$/);
  });

  it('shows the sold badge for a linked vehicle that has been sold, without hiding it', async () => {
    const soldAt = '2026-06-01T00:00:00.000Z';
    const withSoldVehicle = { ...POLICY, assets: [{ id: 'a-1', name: 'Honda City', registrationNumber: null, soldAt }] };
    renderPage(<InsurancePage />, { route: '/insurance', handlers: insuranceHandlers([withSoldVehicle]) });
    await screen.findByText('Family Floater');
    expect(screen.getByText(/Honda City/)).toBeInTheDocument();
    expect(screen.getByText(`Sold ${formatDate(soldAt)}`)).toBeInTheDocument();
  });

  it('surfaces an error toast when the policies request fails', async () => {
    renderPage(<InsurancePage />, {
      route: '/insurance',
      handlers: [
        http.get(url('/insurance'), () =>
          HttpResponse.json({ message: 'Server exploded' }, { status: 500 })),
        http.get(url('/insurance/80d-summary'), () => HttpResponse.json({ data: { total: 0 } })),
      ],
    });

    await waitFor(() => {
      expect(screen.getByText(/Server exploded/i)).toBeInTheDocument();
    });
  });
});

// ─── Vehicle picker on the VEHICLE-policy form ────────────────────────────────
//
// Asset.insurancePolicyId is the FK — InsurancePolicy doesn't own the link — so
// linking/unlinking goes through the existing, already-validated PUT /api/assets/:id,
// not a new endpoint. These tests assert request ORDER and per-request bodies, not
// just final rendered state, since that ordering is the entire point of this feature
// (avoiding a false 409 from insuranceService's policyType-change guard).
describe('Insurance page — vehicle picker', () => {
  // The header "Add Policy" button has no explicit `type` attribute, so its DOM
  // `.type` property also normalizes to "submit" (the HTML default) — disambiguating
  // by that property would match either button. Scoping to the <form> itself (the
  // header button lives outside it) is unambiguous regardless.
  const submitButton = () => within(document.querySelector('form') as HTMLFormElement)
    .getByRole('button', { name: /^(add|update) policy$/i });

  it('editing a VEHICLE policy pre-selects its currently-linked vehicles', async () => {
    const user = userEvent.setup();
    const policyWithVehicles = { ...VEHICLE_POLICY, assets: [{ id: 'a-1', name: 'Honda City', registrationNumber: 'KA01AB1234', soldAt: null }] };
    renderPage(<InsurancePage />, {
      route: '/insurance', user: MEMBER_USER,
      handlers: [...insuranceHandlers([policyWithVehicles]), ...assetHandlers()],
    });
    await openEditForm(user, 'Two Wheeler Cover');

    expect(await screen.findByRole('checkbox', { name: /honda city/i })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: /activa/i })).not.toBeChecked();
  });

  it('deselecting one vehicle while staying VEHICLE unlinks it, and the policy still saves', async () => {
    const user = userEvent.setup();
    const calls: string[] = [];
    const policyWithVehicles = {
      ...VEHICLE_POLICY,
      assets: [{ id: 'a-1', name: 'Honda City', registrationNumber: null, soldAt: null }, { id: 'a-2', name: 'Activa', registrationNumber: null, soldAt: null }],
    };
    renderPage(<InsurancePage />, {
      route: '/insurance', user: MEMBER_USER,
      handlers: [
        ...insuranceHandlers([policyWithVehicles]),
        ...assetHandlers([{ ...VEHICLE_A, insurancePolicyId: 'p-2' }, { ...VEHICLE_B, insurancePolicyId: 'p-2' }]),
        http.put(url('/assets/a-2'), async ({ request }) => {
          calls.push('PUT /assets/a-2');
          expect(await request.json()).toMatchObject({ insurancePolicyId: '' });
          return HttpResponse.json({ data: VEHICLE_B });
        }),
        http.put(url('/insurance/p-2'), () => { calls.push('PUT /insurance/p-2'); return HttpResponse.json({ data: policyWithVehicles }); }),
      ],
    });
    await openEditForm(user, 'Two Wheeler Cover');
    await user.click(await screen.findByRole('checkbox', { name: /activa/i }));
    await user.click(submitButton());

    await waitFor(() => expect(calls).toContain('PUT /insurance/p-2'));
    expect(calls).toEqual(['PUT /assets/a-2', 'PUT /insurance/p-2']);
  });

  it('switching a VEHICLE policy away from VEHICLE unlinks every vehicle BEFORE the policy save, avoiding the 409', async () => {
    const user = userEvent.setup();
    const calls: string[] = [];
    const policyWithVehicles = {
      ...VEHICLE_POLICY,
      assets: [{ id: 'a-1', name: 'Honda City', registrationNumber: null, soldAt: null }, { id: 'a-2', name: 'Activa', registrationNumber: null, soldAt: null }],
    };
    renderPage(<InsurancePage />, {
      route: '/insurance', user: MEMBER_USER,
      handlers: [
        ...insuranceHandlers([policyWithVehicles]),
        ...assetHandlers([{ ...VEHICLE_A, insurancePolicyId: 'p-2' }, { ...VEHICLE_B, insurancePolicyId: 'p-2' }]),
        http.put(url('/assets/a-1'), () => { calls.push('PUT /assets/a-1'); return HttpResponse.json({ data: VEHICLE_A }); }),
        http.put(url('/assets/a-2'), () => { calls.push('PUT /assets/a-2'); return HttpResponse.json({ data: VEHICLE_B }); }),
        http.put(url('/insurance/p-2'), () => { calls.push('PUT /insurance/p-2'); return HttpResponse.json({ data: policyWithVehicles }); }),
      ],
    });
    await openEditForm(user, 'Two Wheeler Cover');
    await user.selectOptions(screen.getByLabelText(/policy type/i), 'HEALTH');
    await user.click(screen.getByRole('button', { name: /^update policy$/i }));

    await waitFor(() => expect(calls).toContain('PUT /insurance/p-2'));
    expect(calls.indexOf('PUT /insurance/p-2')).toBeGreaterThan(calls.indexOf('PUT /assets/a-1'));
    expect(calls.indexOf('PUT /insurance/p-2')).toBeGreaterThan(calls.indexOf('PUT /assets/a-2'));
  });

  it('aborts the whole submit if an unlink fails while leaving VEHICLE — policy is not saved', async () => {
    const user = userEvent.setup();
    let policyPutCalled = false;
    const policyWithVehicles = { ...VEHICLE_POLICY, assets: [{ id: 'a-1', name: 'Honda City', registrationNumber: null, soldAt: null }] };
    renderPage(<InsurancePage />, {
      route: '/insurance', user: MEMBER_USER,
      handlers: [
        ...insuranceHandlers([policyWithVehicles]),
        ...assetHandlers([{ ...VEHICLE_A, insurancePolicyId: 'p-2' }]),
        http.put(url('/assets/a-1'), () => HttpResponse.json({ message: 'Server exploded' }, { status: 500 })),
        http.put(url('/insurance/p-2'), () => { policyPutCalled = true; return HttpResponse.json({ data: policyWithVehicles }); }),
      ],
    });
    await openEditForm(user, 'Two Wheeler Cover');
    await user.selectOptions(screen.getByLabelText(/policy type/i), 'HEALTH');
    await user.click(screen.getByRole('button', { name: /^update policy$/i }));

    await waitFor(() => {
      expect(screen.getByText(/could not unlink.*policy not saved/i)).toBeInTheDocument();
    });
    expect(policyPutCalled).toBe(false);
  });

  it('reports an unlink failure while staying VEHICLE but still saves the policy', async () => {
    const user = userEvent.setup();
    let policyPutCalled = false;
    const policyWithVehicles = {
      ...VEHICLE_POLICY,
      assets: [{ id: 'a-1', name: 'Honda City', registrationNumber: null, soldAt: null }, { id: 'a-2', name: 'Activa', registrationNumber: null, soldAt: null }],
    };
    renderPage(<InsurancePage />, {
      route: '/insurance', user: MEMBER_USER,
      handlers: [
        ...insuranceHandlers([policyWithVehicles]),
        ...assetHandlers([{ ...VEHICLE_A, insurancePolicyId: 'p-2' }, { ...VEHICLE_B, insurancePolicyId: 'p-2' }]),
        http.put(url('/assets/a-1'), () => HttpResponse.json({ message: 'Server exploded' }, { status: 500 })),
        http.put(url('/assets/a-2'), () => HttpResponse.json({ data: VEHICLE_B })),
        http.put(url('/insurance/p-2'), () => { policyPutCalled = true; return HttpResponse.json({ data: policyWithVehicles }); }),
      ],
    });
    await openEditForm(user, 'Two Wheeler Cover');
    // Deselect BOTH — a-1's unlink will fail, a-2's will succeed, policyType stays VEHICLE.
    await user.click(await screen.findByRole('checkbox', { name: /honda city/i }));
    await user.click(screen.getByRole('checkbox', { name: /activa/i }));
    await user.click(screen.getByRole('button', { name: /^update policy$/i }));

    await waitFor(() => {
      expect(screen.getByText(/could not unlink 1 of 2 vehicle/i)).toBeInTheDocument();
    });
    expect(policyPutCalled).toBe(true);
  });

  it('scopes the candidate list to the policy owner when an ADMIN edits another member from family-wide view', async () => {
    const user = userEvent.setup();
    let requestedTargetUserId: string | null = null;
    const otherMembersPolicy = { ...VEHICLE_POLICY, userId: 'u-other-member' };
    renderPage(<InsurancePage />, {
      route: '/insurance', user: ADMIN_USER,
      handlers: [
        ...insuranceHandlers([otherMembersPolicy]),
        http.get(url('/assets'), ({ request }) => {
          requestedTargetUserId = new URL(request.url).searchParams.get('targetUserId');
          return HttpResponse.json({ data: [VEHICLE_A, VEHICLE_B] });
        }),
      ],
    });
    await openEditForm(user, 'Two Wheeler Cover');

    await waitFor(() => expect(requestedTargetUserId).toBe('u-other-member'));
  });

  it('hides a sold vehicle from new candidates, but keeps an already-linked one selectable', async () => {
    const user = userEvent.setup();
    const soldUnlinked = { ...VEHICLE_A, soldAt: '2026-01-01T00:00:00.000Z' };
    const soldButLinked = { ...VEHICLE_B, soldAt: '2026-01-01T00:00:00.000Z' };
    const policyWithSoldVehicle = { ...VEHICLE_POLICY, assets: [{ id: 'a-2', name: 'Activa', registrationNumber: null, soldAt: soldButLinked.soldAt }] };
    renderPage(<InsurancePage />, {
      route: '/insurance', user: MEMBER_USER,
      handlers: [...insuranceHandlers([policyWithSoldVehicle]), ...assetHandlers([soldUnlinked, soldButLinked])],
    });
    await openEditForm(user, 'Two Wheeler Cover');

    expect(screen.queryByRole('checkbox', { name: /honda city/i })).toBeNull();
    expect(await screen.findByRole('checkbox', { name: /activa/i })).toBeChecked();
  });

  it('sends an explicit null when premiumDueDate is cleared, not omitted', async () => {
    const user = userEvent.setup();
    const policyWithDueDate = { ...VEHICLE_POLICY, premiumDueDate: 15 };
    let body: any = null;
    renderPage(<InsurancePage />, {
      route: '/insurance', user: MEMBER_USER,
      handlers: [
        ...insuranceHandlers([policyWithDueDate]),
        ...assetHandlers(),
        http.put(url('/insurance/p-2'), async ({ request }) => {
          body = await request.json();
          return HttpResponse.json({ data: policyWithDueDate });
        }),
      ],
    });
    await openEditForm(user, 'Two Wheeler Cover');
    const dueDateInput = screen.getByLabelText(/premium due day/i);
    await user.clear(dueDateInput);
    await user.click(screen.getByRole('button', { name: /^update policy$/i }));

    await waitFor(() => expect(body).not.toBeNull());
    expect(body).toHaveProperty('premiumDueDate', null);
  });
});

// ─── The reskin: header, cover tiles, policy cards ───────────────────────────
describe('Insurance page — summary and cards', () => {
  // Fixed "today" for the status pill: 5 Dec 2026 IST. Only Date is faked, so MSW's
  // timers keep running.
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-12-05T06:00:00Z')); });
  afterEach(() => { vi.useRealTimers(); });

  const TERM = {
    // Owners outside the support MEMBERS list, so the API's userName names them.
    id: 'p-term', userId: 'u-asha-rao', policyName: 'Term plan', policyType: 'TERM_LIFE', providerName: 'LIC',
    policyNumber: 'T-1', sumAssured: 20000000, premiumAmount: 21600, premiumFrequency: 'ANNUALLY',
    startDate: '2019-12-18T00:00:00.000Z', lastPaidDate: '2025-12-18T00:00:00.000Z', isPaid: false,
    is80cEligible: true, is80dEligible: false, isForParents: false, userName: 'Asha Rao',
  };
  const CAR = {
    id: 'p-car', userId: 'u-ravi-rao', policyName: 'Car cover', policyType: 'VEHICLE', providerName: 'HDFC Ergo',
    policyNumber: 'C-1', sumAssured: 640000, premiumAmount: 1200, premiumFrequency: 'MONTHLY',
    startDate: '2024-04-14T00:00:00.000Z', lastPaidDate: '2026-11-14T00:00:00.000Z', isPaid: true, lastPaidAmount: 1200,
    is80cEligible: false, is80dEligible: false, isForParents: false, userName: 'Ravi Rao',
    assets: [{ id: 'a-1', name: 'Hatchback', registrationNumber: null, soldAt: null }],
  };

  it('counts policies and a year of premiums in the header', async () => {
    renderPage(<InsurancePage />, { route: '/insurance', handlers: insuranceHandlers([TERM, CAR]) });
    // 21,600 a year + 1,200 a month.
    expect(await screen.findByText('2 policies, ₹36,000 in premiums a year')).toBeInTheDocument();
  });

  it('leaves an ended policy out of the cover and the premiums a year', async () => {
    const LAPSED = { ...TERM, id: 'p-lapsed', policyName: 'Old term plan', endDate: '2025-03-31T00:00:00.000Z' };
    renderPage(<InsurancePage />, { route: '/insurance', handlers: insuranceHandlers([TERM, LAPSED, CAR]) });
    expect(await screen.findByText('3 policies, ₹36,000 in premiums a year')).toBeInTheDocument();
    const life = screen.getByText('Life cover').closest('[data-card]') as HTMLElement;
    expect(life).toHaveTextContent('₹2 Cr');
  });

  it('credits a parents\' policy to Parents, not to whoever holds it', async () => {
    const PARENTS = { ...TERM, id: 'p-parents', policyType: 'HEALTH', policyName: 'Parents floater', sumAssured: 500000, isForParents: true, userId: 'u-ravi-rao', userName: 'Ravi Rao' };
    const MINE = { ...TERM, id: 'p-mine', policyType: 'HEALTH', policyName: 'My floater', sumAssured: 1000000 };
    renderPage(<InsurancePage />, { route: '/insurance', handlers: insuranceHandlers([MINE, PARENTS]) });
    await screen.findByText('My floater');
    const health = screen.getByText('Health cover').closest('[data-card]') as HTMLElement;
    expect(health).toHaveTextContent(/Parents ₹5L/);
    expect(health).not.toHaveTextContent(/Ravi/);
  });

  it('sums cover into tiles, split by person when the policies are several people\'s', async () => {
    renderPage(<InsurancePage />, { route: '/insurance', handlers: insuranceHandlers([TERM, CAR]) });
    await screen.findByText('Term plan');
    const tile = (label: string) => screen.getByText(label).closest('[data-card]') as HTMLElement;
    expect(tile('Life cover')).toHaveTextContent('₹2 Cr');
    expect(tile('Life cover')).toHaveTextContent('Asha ₹2 Cr');
    expect(tile('Vehicles insured')).toHaveTextContent('₹6.4 lakh');
    expect(tile('Vehicles insured')).toHaveTextContent('Insured declared value');
    expect(tile('Health cover')).toHaveTextContent('No policy yet');
    // 21,600 a year + 1,200 a month.
    expect(tile('Premiums a year')).toHaveTextContent('₹36,000Across 2 policies in force');
  });

  it('gives each card its yearly premium, status and tax chips', async () => {
    renderPage(<InsurancePage />, { route: '/insurance', handlers: insuranceHandlers([TERM, CAR]) });
    await screen.findByText('Term plan');
    const term = cardOf('Term plan');
    expect(term).toHaveTextContent('LIC, T-1');
    expect(term).toHaveTextContent('Cover₹2 Cr');
    expect(within(term).getByText('₹21,600')).toBeInTheDocument();
    expect(within(term).getByText('Due 18 Dec')).toBeInTheDocument();
    expect(within(term).getByText('80C')).toBeInTheDocument();
    expect(within(term).getByText('Term Life')).toBeInTheDocument();
    expect(kv(term, 'Covers')).toHaveTextContent('Asha');

    const car = cardOf('Car cover');
    expect(car).toHaveTextContent('IDV₹6.4 lakh');
    expect(within(car).getByText('₹14,400')).toBeInTheDocument();
    expect(within(car).getByText('No tax benefit')).toBeInTheDocument();
    expect(kv(car, 'Covers')).toHaveTextContent('Hatchback');
    // Paid 14 Nov; the 14 Dec premium is 9 days out, so it is due.
    expect(within(car).getByText('Due 14 Dec')).toBeInTheDocument();
  });

  it('labels the calendar by person and type when several people own policies', async () => {
    renderPage(<InsurancePage />, { route: '/insurance', handlers: insuranceHandlers([TERM, CAR]) });
    await screen.findByText('Term plan');
    const dec = screen.getByRole('listitem', { name: 'Dec 2026' });
    expect(within(dec).getByTitle('Term plan')).toHaveTextContent('Asha term');
    expect(within(dec).getByTitle('Car cover')).toHaveTextContent('Ravi car');
  });

  it('deletes a policy from its dialog, only after a second click', async () => {
    vi.useRealTimers();
    const user = userEvent.setup();
    let deleted: string | null = null;
    renderPage(<InsurancePage />, {
      route: '/insurance',
      handlers: [
        http.delete(url('/insurance/:id'), ({ params }) => { deleted = String(params.id); return HttpResponse.json({ data: null }); }),
        ...insuranceHandlers([TERM]),
      ],
    });
    await openEditForm(user, 'Term plan');
    await user.click(screen.getByRole('button', { name: 'Delete policy' }));
    expect(deleted).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Yes, delete this policy' }));
    await waitFor(() => expect(deleted).toBe('p-term'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});

describe('Insurance page — nominee', () => {
  const submitButton = () => within(document.querySelector('form') as HTMLFormElement)
    .getByRole('button', { name: /^(add|update) policy$/i });
  const NOMINATED = {
    ...POLICY,
    nomination: { status: 'SET', nominees: [{ name: 'Ananya', sharePercent: '100.00' }] },
  };

  it('shows the policy\'s nominee from Nominees, with a link there', async () => {
    renderPage(<InsurancePage />, { route: '/insurance', handlers: insuranceHandlers([NOMINATED]) });
    const card = (await screen.findByText(NOMINATED.policyName)).closest('[data-card]') as HTMLElement;
    expect(kv(card, 'Nominee')).toHaveTextContent('Ananya · Edit');
    expect(within(card).getByRole('link', { name: 'Edit on Nominees' })).toHaveAttribute('href', '/settings?tab=nominees');
  });

  it('names split nominees with their shares, and flags one that needs updating', async () => {
    const SPLIT = {
      ...POLICY,
      nomination: { status: 'NEEDS_UPDATE', nominees: [{ name: 'Ananya', sharePercent: '50.00' }, { name: 'Papa', sharePercent: '50.00' }] },
    };
    renderPage(<InsurancePage />, { route: '/insurance', handlers: insuranceHandlers([SPLIT]) });
    const card = (await screen.findByText(SPLIT.policyName)).closest('[data-card]') as HTMLElement;
    expect(kv(card, 'Nominee')).toHaveTextContent('Ananya 50% · Papa 50% (needs updating)');
  });

  it('shows no nominee line when none is recorded', async () => {
    renderPage(<InsurancePage />, { route: '/insurance', handlers: insuranceHandlers([POLICY]) });
    const card = (await screen.findByText(POLICY.policyName)).closest('[data-card]') as HTMLElement;
    expect(card).not.toHaveTextContent('Nominee');
  });

  it('the form points to Nominees instead of taking a name, and never sends one', async () => {
    const user = userEvent.setup();
    // The real shape (providerName, a valid frequency), so the edit validates and submits.
    const EDITABLE = { ...VEHICLE_POLICY, nomination: NOMINATED.nomination };
    let body: Record<string, unknown> | null = null;
    renderPage(<InsurancePage />, {
      route: '/insurance',
      handlers: [
        http.put(url('/insurance/:id'), async ({ request }) => { body = await request.json() as Record<string, unknown>; return HttpResponse.json({ data: EDITABLE }); }),
        ...assetHandlers([]),
        ...insuranceHandlers([EDITABLE]),
      ],
    });
    await openEditForm(user, EDITABLE.policyName);
    const form = submitButton().closest('form') as HTMLElement;
    expect(form).toHaveTextContent('Ananya · edit on Nominees');
    await user.click(submitButton());
    await waitFor(() => expect(body).not.toBeNull());
    expect(body).not.toHaveProperty('nomineeName');
    expect(body).not.toHaveProperty('nomination');
  });
});
