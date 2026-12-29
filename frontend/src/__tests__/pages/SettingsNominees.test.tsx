/**
 * Family settings → Nominees: who receives each holding. The server decides what a
 * member may see and edit (canEdit); these tests cover how the page reads the lines,
 * the tiles, "Fix these first", the edit and will dialogs, masking and every state.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse, type RequestHandler } from 'msw';
import SettingsPage from '@/pages/Settings';
import type { NomineeLine, NomineesOverview } from '@/api/nominees';
import { HIDE_AMOUNTS_KEY } from '@/contexts/HideAmountsContext';
import { renderPage, failOnConsoleError } from '../support/renderPage';
import { url } from '../support/handlers';
import { ADMIN_USER, MEMBER_USER } from '../support/fixtures';

failOnConsoleError();

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

const ASHA = { id: 'u-admin', name: 'Asha Mehta', colorTag: '#0a0' };
const RAVI = { id: 'u-member', name: 'Ravi Mehta', colorTag: null };

const base: NomineeLine = {
  key: 'BANK_ACCOUNT:ba1', kind: 'BANK_ACCOUNT', targetId: 'ba1', section: 'BANK', holdingType: 'SAVINGS',
  label: 'HDFC savings', detail: '••4021', holder: ASHA, value: 684210, cover: null, ownSharePercent: null,
  status: 'SET', isDefault: false, needsUpdateReason: null, nominatedOn: null,
  nominees: [{ name: 'Ananya', relation: 'Spouse', sharePercent: '100.00' }], canEdit: true,
};
const SALARY: NomineeLine = {
  ...base, key: 'BANK_ACCOUNT:ba2', targetId: 'ba2', holdingType: 'SALARY', label: 'HDFC salary', detail: '••7730',
  value: 241560, status: 'MISSING', isDefault: true, nominees: [],
};
const EPF: NomineeLine = {
  ...base, key: 'INVESTMENT:i1', kind: 'INVESTMENT', targetId: 'i1', section: 'INVESTMENTS', holdingType: 'EPF',
  label: 'EPF', detail: 'UAN ••4417', value: 2429998, status: 'NEEDS_UPDATE', needsUpdateReason: 'Made before marriage',
  nominatedOn: '2016-04-01T00:00:00.000Z', nominees: [{ name: 'Papa', relation: null, sharePercent: '100.00' }],
};
const PPF: NomineeLine = {
  ...base, key: 'INVESTMENT:i2', kind: 'INVESTMENT', targetId: 'i2', section: 'INVESTMENTS', holdingType: 'PPF',
  label: 'PPF', detail: 'SBI', value: 984300,
  nominees: [{ name: 'Ananya', relation: null, sharePercent: '50.00' }, { name: 'Papa', relation: null, sharePercent: '50.00' }],
};
const DEMAT: NomineeLine = {
  ...base, key: 'INVESTMENT_GROUP:u-admin.DEMAT', kind: 'INVESTMENT_GROUP', targetId: 'u-admin.DEMAT', section: 'INVESTMENTS',
  holdingType: 'DEMAT', label: 'Demat account', detail: '18 holdings', value: 1940120, status: 'MISSING', isDefault: true, nominees: [],
};
const POLICY: NomineeLine = {
  ...base, key: 'INSURANCE_POLICY:p1', kind: 'INSURANCE_POLICY', targetId: 'p1', section: 'INSURANCE', holdingType: null,
  label: 'Term life', detail: 'HDFC Life · ••5521', value: null, cover: 20000000,
};
const FLAT: NomineeLine = {
  ...base, key: 'REAL_ESTATE:r1', kind: 'REAL_ESTATE', targetId: 'r1', section: 'PROPERTY', holdingType: null,
  label: 'Flat 1502', detail: 'Pune', holder: RAVI, value: 14800000, status: 'NOT_APPLICABLE', isDefault: true, nominees: [],
  canEdit: false,
};

function overview(lines: NomineeLine[] = [base, SALARY, EPF, PPF, DEMAT, POLICY, FLAT], extra: Partial<NomineesOverview> = {}): NomineesOverview {
  return {
    lines,
    summary: { covered: 3, total: 6, missing: 2, missingValue: 2181680, needsUpdate: 1, firstNeedsUpdateReason: 'Made before marriage' },
    wills: [
      { user: ASHA, madeOn: '2024-03-12T00:00:00.000Z', location: 'Bank locker', canEdit: true },
      { user: RAVI, madeOn: null, location: null, canEdit: true },
    ],
    ...extra,
  };
}

function nominees(data: NomineesOverview = overview(), seen: URLSearchParams[] = []) {
  return http.get(url('/nominees'), ({ request }) => {
    seen.push(new URL(request.url).searchParams);
    return HttpResponse.json({ data });
  });
}

function open(opts: { user?: typeof ADMIN_USER; handlers?: RequestHandler[]; memberSwitch?: boolean } = {}) {
  return renderPage(<SettingsPage />, {
    route: '/settings?tab=nominees',
    user: opts.user ?? ADMIN_USER,
    handlers: opts.handlers ?? [nominees()],
    memberSwitch: opts.memberSwitch,
  });
}

const section = (name: RegExp) => screen.findByRole('table', { name });
const row = async (table: RegExp, label: string) => {
  const t = await section(table);
  return within(t).getByText(label).closest('tr') as HTMLElement;
};

describe('Nominees tab — who gets it', () => {
  it('is listed for a member too, between Categories and Activity', async () => {
    open({ user: MEMBER_USER });
    await waitFor(() => expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Categories', 'Nominees', 'Activity', 'Data & backup']));
    expect(await section(/bank & deposits/i)).toBeInTheDocument();
  });
});

describe('Nominees tab — lines', () => {
  it('files each holding under its section with holder, value, nominee and status', async () => {
    open();
    const r = await row(/bank & deposits/i, 'HDFC savings');
    expect(r).toHaveTextContent('••4021');
    expect(r).toHaveTextContent('Asha');
    expect(r).toHaveTextContent('₹6,84,210');
    expect(r).toHaveTextContent('Ananya · 100%');
    expect(within(r).getByText('Set')).toBeInTheDocument();
    expect(within(await row(/bank & deposits/i, 'HDFC salary')).getByText('Missing')).toBeInTheDocument();
  });

  it('shows split shares, the year a nomination was made, and Needs update', async () => {
    open();
    expect(await row(/investments/i, 'PPF')).toHaveTextContent('Ananya 50% · Papa 50%');
    const epf = await row(/investments/i, 'EPF');
    expect(epf).toHaveTextContent('Papa · 100% · set in 2016');
    expect(within(epf).getByText('Needs update')).toBeInTheDocument();
  });

  it('shows a policy\'s cover, and property that goes by will or law, read-only for a co-owner', async () => {
    open();
    expect(await row(/insurance/i, 'Term life')).toHaveTextContent('Cover ₹2.00Cr');
    const flat = await row(/property & vehicles/i, 'Flat 1502');
    expect(flat).toHaveTextContent('Goes by will or law');
    expect(within(flat).getByText('Not applicable')).toBeInTheDocument();
    expect(within(flat).queryByRole('button')).toBeNull();
  });

  it('writes an overdrawn balance with the sign before the ₹', async () => {
    open({ handlers: [nominees(overview([{ ...SALARY, value: -1157348.6 }]))] });
    expect(await row(/bank & deposits/i, 'HDFC salary')).toHaveTextContent('-₹11,57,349');
  });

  it('hides an overdrawn balance\'s sign along with its digits when amounts are hidden', async () => {
    localStorage.setItem(HIDE_AMOUNTS_KEY, '1');
    open({ handlers: [nominees(overview([{ ...SALARY, value: -1157348.6 }]))] });
    const r = await row(/bank & deposits/i, 'HDFC salary');
    expect(r).toHaveTextContent('₹••••');
    expect(r).not.toHaveTextContent('-');
  });

  it('tells a co-owner a nominee is recorded, without naming them', async () => {
    open({ handlers: [nominees(overview([{ ...FLAT, status: 'SET', isDefault: false }]))] });
    expect(await row(/property & vehicles/i, 'Flat 1502')).toHaveTextContent('Recorded by Ravi');
  });

  it('leaves out a section with nothing in it', async () => {
    open({ handlers: [nominees(overview([base]))] });
    await section(/bank & deposits/i);
    expect(screen.queryByRole('table', { name: /insurance/i })).toBeNull();
  });

  it('masks values when amounts are hidden, but keeps names and shares', async () => {
    localStorage.setItem(HIDE_AMOUNTS_KEY, '1');
    open();
    const r = await row(/bank & deposits/i, 'HDFC savings');
    expect(r).not.toHaveTextContent('6,84,210');
    expect(r).toHaveTextContent('••••');
    expect(r).toHaveTextContent('Ananya · 100%');
  });
});

describe('Nominees tab — tiles', () => {
  it('counts covered, missing with their worth, needs updating with its reason, and wills', async () => {
    open();
    const tiles = await screen.findByRole('region', { name: /summary/i });
    expect(within(tiles).getByText('3 of 6')).toBeInTheDocument();
    expect(tiles).toHaveTextContent('Worth ₹21.82L together');
    expect(tiles).toHaveTextContent('Made before marriage');
    expect(tiles).toHaveTextContent('Recorded for 1 of 2 members');
  });

  it('says "Not recorded" when nobody has a will on record, and "Nothing flagged" with no updates due', async () => {
    open({ handlers: [nominees(overview([base], {
      summary: { covered: 1, total: 1, missing: 0, missingValue: 0, needsUpdate: 0, firstNeedsUpdateReason: null },
      wills: [{ user: ASHA, madeOn: null, location: null, canEdit: true }],
    }))] });
    const tiles = await screen.findByRole('region', { name: /summary/i });
    expect(tiles).toHaveTextContent('Not recorded');
    expect(tiles).toHaveTextContent('Nothing flagged');
    expect(screen.queryByRole('region', { name: /fix these first/i })).toBeNull();
  });
});

describe('Nominees tab — fix these first', () => {
  it('lists missing and needs-update lines, most valuable first, with advice for each kind', async () => {
    open();
    const fix = await screen.findByRole('region', { name: /fix these first/i });
    const items = within(fix).getAllByRole('listitem');
    expect(items.map((li) => within(li).getByRole('heading').textContent)).toEqual([
      'Update the EPF nominee',
      'Add a nominee to Demat account',
      'Add a nominee to HDFC salary',
    ]);
    expect(items[0]).toHaveTextContent('Made before marriage');
    expect(items[0]).toHaveTextContent(/EPFO member portal/);
    expect(items[1]).toHaveTextContent(/SEBI/);
    expect(items[2]).toHaveTextContent(/net banking/);
  });

  it('"Mark as done" opens the edit dialog, because done means saying who', async () => {
    const user = userEvent.setup();
    open();
    const fix = await screen.findByRole('region', { name: /fix these first/i });
    await user.click(within(fix).getAllByRole('button', { name: /mark as done/i })[1]);
    expect(await screen.findByRole('dialog', { name: /nominee for demat account/i })).toBeInTheDocument();
  });
});

describe('Nominees tab — editing', () => {
  function saving(bodies: unknown[], path = '/nominees/BANK_ACCOUNT/ba2') {
    return http.put(url(path), async ({ request }) => {
      bodies.push(await request.json());
      return HttpResponse.json({ data: {} });
    });
  }

  it('records a nominee and refreshes the list', async () => {
    const user = userEvent.setup();
    const bodies: unknown[] = [];
    const seen: URLSearchParams[] = [];
    open({ handlers: [saving(bodies), nominees(overview(), seen)] });
    await user.click(within(await row(/bank & deposits/i, 'HDFC salary')).getByRole('button', { name: /edit nominee for hdfc salary/i }));
    const dialog = await screen.findByRole('dialog', { name: /nominee for hdfc salary/i });
    await user.type(within(dialog).getByLabelText('Nominee 1 name'), 'Ananya');
    await user.type(within(dialog).getByLabelText('Nominee 1 relation'), 'Spouse');
    await user.type(within(dialog).getByLabelText('Nominated on'), '2020-01-15');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(bodies).toEqual([{
      status: 'SET',
      nominees: [{ name: 'Ananya', relation: 'Spouse', sharePercent: '100' }],
      needsUpdateReason: null,
      nominatedOn: '2020-01-15',
    }]));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(seen.length).toBe(2));
  });

  it('refuses shares that do not add up to 100, before asking the server', async () => {
    const user = userEvent.setup();
    const bodies: unknown[] = [];
    open({ handlers: [saving(bodies, '/nominees/INVESTMENT/i2'), nominees()] });
    await user.click(within(await row(/investments/i, 'PPF')).getByRole('button', { name: /edit nominee for ppf/i }));
    const dialog = await screen.findByRole('dialog');
    const share = within(dialog).getByLabelText('Nominee 2 share %');
    await user.clear(share);
    await user.type(share, '40');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Shares must add up to 100% (they add up to 90%)');
    expect(bodies).toEqual([]);
  });

  it('splits shares evenly when a nominee is added, and allows at most three', async () => {
    const user = userEvent.setup();
    open();
    await user.click(within(await row(/bank & deposits/i, 'HDFC savings')).getByRole('button', { name: /edit nominee/i }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: /add a nominee/i }));
    expect(within(dialog).getByLabelText('Nominee 1 share %')).toHaveValue('50');
    expect(within(dialog).getByLabelText('Nominee 2 share %')).toHaveValue('50');
    await user.click(within(dialog).getByRole('button', { name: /add a nominee/i }));
    expect(within(dialog).getByLabelText('Nominee 3 share %')).toHaveValue('33.34');
    expect(within(dialog).queryByRole('button', { name: /add a nominee/i })).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: 'Remove nominee 3' }));
    expect(within(dialog).queryByLabelText('Nominee 3 name')).toBeNull();
    // An even split stays even.
    expect(within(dialog).getByLabelText('Nominee 1 share %')).toHaveValue('50');
    expect(within(dialog).getByLabelText('Nominee 2 share %')).toHaveValue('50');
    // A split the user typed is left for them to fix.
    await user.clear(within(dialog).getByLabelText('Nominee 2 share %'));
    await user.type(within(dialog).getByLabelText('Nominee 2 share %'), '30');
    await user.click(within(dialog).getByRole('button', { name: 'Remove nominee 2' }));
    expect(within(dialog).getByLabelText('Nominee 1 share %')).toHaveValue('50');
  });

  it('flags a line as needing an update, with the reason', async () => {
    const user = userEvent.setup();
    const bodies: unknown[] = [];
    open({ handlers: [saving(bodies, '/nominees/BANK_ACCOUNT/ba1'), nominees()] });
    await user.click(within(await row(/bank & deposits/i, 'HDFC savings')).getByRole('button', { name: /edit nominee/i }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('radio', { name: /needs updating/i }));
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Say why it needs updating');
    await user.type(within(dialog).getByLabelText(/why it needs updating/i), 'Married since');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(bodies).toEqual([{
      status: 'NEEDS_UPDATE',
      nominees: [{ name: 'Ananya', relation: 'Spouse', sharePercent: '100.00' }],
      needsUpdateReason: 'Married since',
      nominatedOn: null,
    }]));
  });

  it('records "no nominee" (opted out) without names', async () => {
    const user = userEvent.setup();
    const bodies: unknown[] = [];
    open({ handlers: [saving(bodies, '/nominees/INVESTMENT_GROUP/u-admin.DEMAT'), nominees()] });
    await user.click(within(await row(/investments/i, 'Demat account')).getByRole('button', { name: /edit nominee/i }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('radio', { name: /no nominee/i }));
    expect(within(dialog).queryByLabelText('Nominee 1 name')).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(bodies).toEqual([{ status: 'NOT_APPLICABLE', nominees: [], needsUpdateReason: null, nominatedOn: null }]));
  });

  it('clears a recorded nomination back to Missing', async () => {
    const user = userEvent.setup();
    let cleared = 0;
    open({ handlers: [http.delete(url('/nominees/BANK_ACCOUNT/ba1'), () => { cleared += 1; return new HttpResponse(null, { status: 204 }); }), nominees()] });
    await user.click(within(await row(/bank & deposits/i, 'HDFC savings')).getByRole('button', { name: /edit nominee/i }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: /clear/i }));
    await waitFor(() => expect(cleared).toBe(1));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('offers no Clear on a line with nothing recorded, and Cancel closes', async () => {
    const user = userEvent.setup();
    open();
    await user.click(within(await row(/bank & deposits/i, 'HDFC salary')).getByRole('button', { name: /edit nominee/i }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByRole('button', { name: /clear/i })).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('keeps the dialog open and shows the server\'s reason when a save fails', async () => {
    const user = userEvent.setup();
    open({ handlers: [
      http.put(url('/nominees/BANK_ACCOUNT/ba1'), () => HttpResponse.json({ message: 'Holding not found' }, { status: 404 })),
      nominees(),
    ] });
    await user.click(within(await row(/bank & deposits/i, 'HDFC savings')).getByRole('button', { name: /edit nominee/i }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Holding not found');
  });
});

describe('Nominees tab — wills', () => {
  it('lists each member\'s will and records one', async () => {
    const user = userEvent.setup();
    const bodies: unknown[] = [];
    open({ handlers: [
      http.put(url('/nominees/will/u-member'), async ({ request }) => { bodies.push(await request.json()); return HttpResponse.json({ data: {} }); }),
      nominees(),
    ] });
    const wills = await screen.findByRole('region', { name: /wills/i });
    expect(wills).toHaveTextContent('Asha Mehta');
    expect(wills).toHaveTextContent('Made 12/03/2024 · Bank locker');
    expect(wills).toHaveTextContent('Ravi Mehta');
    await user.click(within(wills).getByRole('button', { name: /will for ravi mehta/i }));
    const dialog = await screen.findByRole('dialog', { name: /will · ravi mehta/i });
    await user.type(within(dialog).getByLabelText('Made on'), '2025-06-01');
    await user.type(within(dialog).getByLabelText('Where it is kept'), 'Lawyer, Pune');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(bodies).toEqual([{ madeOn: '2025-06-01', location: 'Lawyer, Pune' }]));
  });
});

describe('Nominees tab — whose and states', () => {
  it('follows the admin\'s "Showing" switch', async () => {
    const user = userEvent.setup();
    const seen: URLSearchParams[] = [];
    open({ handlers: [nominees(overview(), seen)], memberSwitch: true });
    await section(/bank & deposits/i);
    expect(seen[0].get('userId')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Whose money to show' }));
    await user.click(await screen.findByRole('option', { name: /ravi/i }));
    await waitFor(() => expect(seen.at(-1)?.get('userId')).toBe('u-member'));
  });

  it('says what to do when nothing takes a nominee yet', async () => {
    open({ handlers: [nominees(overview([], { summary: { covered: 0, total: 0, missing: 0, missingValue: 0, needsUpdate: 0, firstNeedsUpdateReason: null } }))] });
    expect(await screen.findByText(/nothing here takes a nominee yet/i)).toBeInTheDocument();
  });

  it('says so when the list cannot load', async () => {
    open({ handlers: [http.get(url('/nominees'), () => HttpResponse.json({ message: 'boom' }, { status: 500 }))] });
    expect(await screen.findByText(/could not load nominees/i)).toBeInTheDocument();
  });
});

describe('Nominees tab — every kind and edge', () => {
  const missing = (over: Partial<NomineeLine>): NomineeLine => ({
    ...SALARY, nominees: [], status: 'MISSING', isDefault: true, ...over,
  });

  it('gives each kind of holding its own advice', async () => {
    const lines: NomineeLine[] = [
      missing({ key: 'a', label: 'PPF', kind: 'INVESTMENT', holdingType: 'PPF', value: 900 }),
      missing({ key: 'b', label: 'NPS Tier I', kind: 'INVESTMENT', holdingType: 'NPS', value: 800 }),
      missing({ key: 'c', label: 'Mutual funds', kind: 'INVESTMENT_GROUP', holdingType: 'MUTUAL_FUNDS', value: 700 }),
      missing({ key: 'd', label: 'Foreign brokerage', kind: 'INVESTMENT_GROUP', holdingType: 'FOREIGN_BROKERAGE', value: 600 }),
      missing({ key: 'e', label: 'Term plan', kind: 'INSURANCE_POLICY', holdingType: null, section: 'INSURANCE', value: null, cover: 500 }),
      missing({ key: 'f', label: 'Sovereign gold bonds', kind: 'GOLD_HOLDING', holdingType: null, value: 400 }),
      missing({ key: 'g', label: 'Car', kind: 'ASSET', holdingType: null, section: 'PROPERTY', value: 300 }),
      missing({ key: 'h', label: 'REC bonds', kind: 'INVESTMENT', holdingType: 'BONDS', value: 200 }),
      missing({ key: 'i', label: 'Old policy', kind: 'INSURANCE_POLICY', holdingType: null, section: 'INSURANCE', value: null, cover: null, canEdit: false }),
    ];
    open({ handlers: [nominees(overview(lines))] });
    const fix = await screen.findByRole('region', { name: /fix these first/i });
    const text = within(fix).getAllByRole('listitem').map((li) => li.textContent);
    expect(text[0]).toMatch(/post office/);
    expect(text[1]).toMatch(/PRAN/);
    expect(text[2]).toMatch(/MF Central/);
    expect(text[3]).toMatch(/beneficiary/);
    expect(text[4]).toMatch(/insurer/);
    expect(text[5]).toMatch(/bonds were bought/);
    expect(text[6]).toMatch(/Parivahan/);
    expect(text[7]).toMatch(/fund house or broker/);
    // A line the viewer cannot edit is listed, with no way to mark it done.
    expect(text[8]).not.toMatch(/Mark as done/);
    // No value and no cover reads as a dash.
    expect(await row(/insurance/i, 'Old policy')).toHaveTextContent('—');
  });

  it('shows a co-owner\'s share, a single member\'s will, and no missing worth when nothing is missing', async () => {
    const SHARED: NomineeLine = { ...FLAT, ownSharePercent: 50 };
    open({ handlers: [nominees(overview([SHARED], {
      summary: { covered: 0, total: 0, missing: 0, missingValue: 0, needsUpdate: 0, firstNeedsUpdateReason: null },
      wills: [{ user: ASHA, madeOn: '2024-03-12T00:00:00.000Z', location: null, canEdit: false }],
    }))] });
    expect(await row(/property & vehicles/i, 'Flat 1502')).toHaveTextContent('Pune · Your share 50%');
    const tiles = screen.getByRole('region', { name: /summary/i });
    expect(tiles).toHaveTextContent('Every holding has one');
    expect(tiles).toHaveTextContent('Recorded');
    expect(tiles).toHaveTextContent('Property passes by will or law');
    const wills = screen.getByRole('region', { name: /wills/i });
    expect(wills).toHaveTextContent('Made 12/03/2024');
    expect(within(wills).queryByRole('button')).toBeNull();
  });

  it('opens property as going by will or law, and clears a recorded one back to that', async () => {
    const user = userEvent.setup();
    const RECORDED: NomineeLine = { ...FLAT, canEdit: true, status: 'SET', isDefault: false, nominees: [{ name: 'Ananya', relation: null, sharePercent: '100.00' }] };
    open({ handlers: [nominees(overview([{ ...FLAT, canEdit: true }, { ...RECORDED, key: 'REAL_ESTATE:r2', targetId: 'r2', label: 'Plot' }]))] });
    await user.click(within(await row(/property/i, 'Flat 1502')).getByRole('button', { name: /edit nominee/i }));
    let dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('radio', { name: /no nominee/i })).toBeChecked();
    expect(dialog).toHaveTextContent('Goes by will or law');
    await user.click(within(dialog).getByRole('button', { name: 'Close' }));
    await user.click(within(await row(/property/i, 'Plot')).getByRole('button', { name: /edit nominee/i }));
    dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('button', { name: 'Clear (back to will or law)' })).toBeInTheDocument();
  });

  it('refuses a nameless nominee, a share that is not a percentage, and an empty list', async () => {
    const user = userEvent.setup();
    open();
    await user.click(within(await row(/bank & deposits/i, 'HDFC salary')).getByRole('button', { name: /edit nominee/i }));
    const dialog = await screen.findByRole('dialog');
    const save = () => user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await save();
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Give each nominee a name');
    await user.type(within(dialog).getByLabelText('Nominee 1 name'), 'Ananya');
    const share = within(dialog).getByLabelText('Nominee 1 share %');
    await user.clear(share);
    await user.type(share, 'half');
    await save();
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Give each share as a percentage');
  });

  it('sends a needs-update flag with no names when none are known', async () => {
    const user = userEvent.setup();
    const bodies: unknown[] = [];
    open({ handlers: [
      http.put(url('/nominees/BANK_ACCOUNT/ba2'), async ({ request }) => { bodies.push(await request.json()); return HttpResponse.json({ data: {} }); }),
      nominees(),
    ] });
    await user.click(within(await row(/bank & deposits/i, 'HDFC salary')).getByRole('button', { name: /edit nominee/i }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('radio', { name: /needs updating/i }));
    await user.type(within(dialog).getByLabelText(/why it needs updating/i), 'Branch form lost');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(bodies).toEqual([{ status: 'NEEDS_UPDATE', nominees: [], needsUpdateReason: 'Branch form lost', nominatedOn: null }]));
  });

  it('says so when clearing or saving a will fails, with a fallback when the server gives no reason', async () => {
    const user = userEvent.setup();
    open({ handlers: [
      http.delete(url('/nominees/BANK_ACCOUNT/ba1'), () => HttpResponse.json({}, { status: 500 })),
      http.put(url('/nominees/will/u-admin'), () => HttpResponse.json({ message: 'Will not found' }, { status: 404 })),
      nominees(),
    ] });
    await user.click(within(await row(/bank & deposits/i, 'HDFC savings')).getByRole('button', { name: /edit nominee/i }));
    let dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: /clear/i }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Could not clear nominee. Try again.');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));

    await user.click(within(screen.getByRole('region', { name: /wills/i })).getByRole('button', { name: /will for asha mehta/i }));
    dialog = await screen.findByRole('dialog', { name: /will · asha mehta/i });
    expect(within(dialog).getByLabelText('Made on')).toHaveValue('2024-03-12');
    const where = within(dialog).getByLabelText('Where it is kept');
    await user.clear(where);
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Will not found');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
