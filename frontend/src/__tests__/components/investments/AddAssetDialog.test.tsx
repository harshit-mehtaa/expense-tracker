/**
 * AddAssetDialog — one dialog for gold, real estate, vehicles and other assets, each
 * sent to the tracker that owns it.
 */
import { describe, it, expect, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { AddAssetDialog, equalOwnerShares, splitMakeModel, type AssetKind } from '@/components/investments/AddAssetDialog';
import { renderPage, failOnConsoleError } from '../../support/renderPage';
import { url } from '../../support/handlers';
import { MEMBER_USER } from '../../support/fixtures';

failOnConsoleError();

const MEMBERS = [{ id: 'u-admin', name: 'Asha' }, { id: 'u-member', name: 'Ravi' }];
const GOLD = {
  holdings: [
    { id: 'g-1', type: 'PHYSICAL', quantityGrams: 10, purchasePricePerGram: 5000, currentPricePerGram: 7200, purchaseDate: '2020-01-01', soldAt: null, updatedAt: '2026-11-01' },
    { id: 'g-2', type: 'PHYSICAL', quantityGrams: 5, purchasePricePerGram: 5000, currentPricePerGram: 7400, purchaseDate: '2021-01-01', soldAt: null, updatedAt: '2026-12-01' },
    { id: 'g-3', type: 'GOLD_ETF', quantityGrams: 20, purchasePricePerGram: 50, currentPricePerGram: 62, purchaseDate: '2021-01-01', soldAt: null, updatedAt: '2026-12-02' },
  ],
  summary: {},
};

function setup(kind: AssetKind, { user, targetUserId, fail }: { user?: typeof MEMBER_USER; targetUserId?: string; fail?: boolean } = {}) {
  const seen: { path?: string; body?: any; params?: URLSearchParams; goldParams: string[] } = { goldParams: [] };
  const capture = (path: string) => async ({ request }: { request: Request }) => {
    seen.path = path;
    seen.body = await request.json();
    seen.params = new URL(request.url).searchParams;
    return fail
      ? HttpResponse.json({ message: 'Name already used' }, { status: 409 })
      : HttpResponse.json({ data: { id: 'x', ...seen.body, quantityGrams: 1, purchasePricePerGram: 1, currentPricePerGram: 1, purchasePrice: 1, currentValue: 1, owners: [] } }, { status: 201 });
  };
  const onClose = vi.fn();
  const r = renderPage(<AddAssetDialog initialKind={kind} targetUserId={targetUserId} ownerOptions={MEMBERS} onClose={onClose} />, {
    route: '/assets',
    user,
    handlers: [
      http.get(url('/investments/gold'), ({ request }) => {
        seen.goldParams.push(new URL(request.url).searchParams.get('userId') ?? '');
        return HttpResponse.json({ data: GOLD });
      }),
      http.post(url('/investments/gold'), capture('gold')),
      http.post(url('/investments/real-estate'), capture('real-estate')),
      http.post(url('/assets'), capture('assets')),
    ],
  });
  return { ...r, seen, onClose };
}

const kindGroup = () => screen.getByRole('group', { name: 'Kind of asset' });

describe('AddAssetDialog', () => {
  it('opens on the kind it was given, and the button names what it adds', () => {
    setup('VEHICLE');
    expect(screen.getByRole('heading', { name: 'Add asset' })).toBeInTheDocument();
    expect(within(kindGroup()).getByRole('button', { name: 'Vehicle' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Add vehicle' })).toBeInTheDocument();
  });

  it('switching kind changes the form and the button', async () => {
    const user = userEvent.setup();
    setup('GOLD');
    expect(screen.getByRole('button', { name: 'Add gold' })).toBeInTheDocument();
    await user.click(within(kindGroup()).getByRole('button', { name: 'Real estate' }));
    expect(screen.getByLabelText(/^City/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add real estate' })).toBeInTheDocument();
    await user.click(within(kindGroup()).getByRole('button', { name: 'Other' }));
    expect(screen.getByLabelText(/^Note/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add asset' })).toBeInTheDocument();
  });

  describe('gold', () => {
    it('starts today’s price from the owner’s latest gold of the same pricing, and shows the value', async () => {
      const user = userEvent.setup();
      const { seen } = setup('GOLD', { targetUserId: 'u-member' });
      await waitFor(() => expect(screen.getByLabelText(/^Price of a gram today/)).toHaveValue('7400'));
      expect(seen.goldParams).toContain('u-member');
      await user.type(screen.getByLabelText(/^Weight/), '10');
      expect(screen.getByText('₹74,000')).toBeInTheDocument();
      expect(screen.getByText('₹7,400 / g')).toBeInTheDocument();
      // An ETF is priced per unit, from the owner's ETF.
      await user.click(screen.getByRole('button', { name: 'Gold ETF' }));
      expect(screen.getByLabelText(/^Units/)).toBeInTheDocument();
      await waitFor(() => expect(screen.getByLabelText(/^Price of a unit today/)).toHaveValue('62'));
    });

    it('keeps a price the user typed', async () => {
      const user = userEvent.setup();
      setup('GOLD');
      const price = screen.getByLabelText(/^Price of a gram today/);
      await waitFor(() => expect(price).toHaveValue('7400'));
      await user.clear(price);
      await user.type(price, '9000');
      await user.click(screen.getByRole('button', { name: 'Gold ETF' }));
      await user.click(screen.getByRole('button', { name: 'Physical' }));
      expect(price).toHaveValue('9000');
    });

    it('sends the price per gram as what was paid over the weight, for the chosen owner', async () => {
      const user = userEvent.setup();
      const { seen, onClose } = setup('GOLD');
      await waitFor(() => expect(screen.getByLabelText(/^Price of a gram today/)).toHaveValue('7400'));
      await user.click(screen.getByRole('button', { name: 'Sovereign gold bond' }));
      await user.type(screen.getByLabelText(/^Description/), 'SGB 2016');
      await screen.findByRole('option', { name: 'Ravi' });
      await user.selectOptions(screen.getByLabelText(/^Owner/), 'u-member');
      await user.type(screen.getByLabelText(/^Weight/), '8');
      await user.type(screen.getByLabelText(/^Bought for/), '25,000');
      await user.type(screen.getByLabelText(/^Bought on/), '2016-08-05');
      await user.click(screen.getByRole('button', { name: 'Add gold' }));
      await waitFor(() => expect(onClose).toHaveBeenCalled());
      expect(seen.path).toBe('gold');
      expect(seen.params?.get('targetUserId')).toBe('u-member');
      expect(seen.body).toEqual({
        type: 'SGB', description: 'SGB 2016', quantityGrams: 8, purchasePricePerGram: 3125,
        currentPricePerGram: 7400, purchaseDate: '2016-08-05',
      });
      expect(await screen.findAllByText('Gold added')).not.toHaveLength(0);
    });

    it('says what is missing, and a date in the future is refused', async () => {
      const user = userEvent.setup();
      const { seen } = setup('GOLD');
      await user.click(screen.getByRole('button', { name: 'Add gold' }));
      expect(screen.getByText('Say what it is')).toBeInTheDocument();
      expect(screen.getByText('Enter the weight in grams')).toBeInTheDocument();
      expect(screen.getByText('Enter what you paid')).toBeInTheDocument();
      expect(screen.getByText('Pick the date')).toBeInTheDocument();
      await user.type(screen.getByLabelText(/^Bought on/), '2099-01-01');
      expect(screen.getByText('Can’t be in the future')).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Gold ETF' }));
      expect(screen.getByText('Enter the units')).toBeInTheDocument();
      expect(seen.path).toBeUndefined();
    });

    it('asks for today’s price when there is no gold to take it from', async () => {
      const user = userEvent.setup();
      setup('GOLD');
      await user.click(screen.getByRole('button', { name: 'Digital' }));
      await user.clear(screen.getByLabelText(/^Price of a gram today/));
      await user.click(screen.getByRole('button', { name: 'Add gold' }));
      expect(screen.getByText('Enter today’s price of a gram')).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Gold ETF' }));
      await user.clear(screen.getByLabelText(/^Price of a unit today/));
      expect(screen.getByText('Enter the price of one unit today')).toBeInTheDocument();
    });
  });

  describe('real estate', () => {
    async function fill(user: ReturnType<typeof userEvent.setup>) {
      await user.type(screen.getByLabelText(/^Name/), ' Flat 1502 ');
      await user.selectOptions(screen.getByLabelText(/^Type/), 'COMMERCIAL');
      await user.type(screen.getByLabelText(/^City/), 'Pune');
      await user.type(screen.getByLabelText(/^Bought for/), '6500000');
      await user.type(screen.getByLabelText(/^Bought on/), '2019-04-01');
      await user.type(screen.getByLabelText(/^Value today/), '9000000');
    }

    it('sends the property with equal shares among the owners picked, and rent when let out', async () => {
      const user = userEvent.setup();
      const { seen } = setup('REAL_ESTATE');
      await fill(user);
      const owners = await screen.findByRole('group', { name: 'Owners and shares' });
      expect(within(owners).getByRole('button', { name: 'Asha' })).toHaveAttribute('aria-pressed', 'true');
      await user.click(within(owners).getByRole('button', { name: 'Ravi' }));
      await user.click(screen.getByRole('checkbox', { name: /It’s let out/ }));
      await user.click(screen.getByRole('button', { name: 'Add real estate' }));
      expect(screen.getByText('Enter the rent a month')).toBeInTheDocument();
      await user.type(screen.getByLabelText(/^Rent a month/), '25000');
      await user.click(screen.getByRole('button', { name: 'Add real estate' }));
      await waitFor(() => expect(seen.path).toBe('real-estate'));
      expect(seen.body).toEqual({
        propertyName: 'Flat 1502', propertyType: 'COMMERCIAL', location: 'Pune', purchasePrice: 6500000,
        currentValue: 9000000, purchaseDate: '2019-04-01', rentalIncomeMonthly: 25000,
        owners: [{ userId: 'u-admin', sharePercent: 50 }, { userId: 'u-member', sharePercent: 50 }],
      });
    });

    it('needs at least one owner, and says what else is missing', async () => {
      const user = userEvent.setup();
      const { seen } = setup('REAL_ESTATE');
      await user.click(within(await screen.findByRole('group', { name: 'Owners and shares' })).getByRole('button', { name: 'Asha' }));
      await user.click(screen.getByRole('button', { name: 'Add real estate' }));
      for (const m of ['Give it a name', 'Enter the city', 'Enter what you paid', 'Pick the date', 'Enter what it’s worth today', 'Pick at least one owner']) {
        expect(screen.getByText(m)).toBeInTheDocument();
      }
      await user.type(screen.getByLabelText(/^Bought on/), '2099-01-01');
      expect(screen.getByText('Can’t be in the future')).toBeInTheDocument();
      expect(seen.path).toBeUndefined();
    });

    it('not let out sends no rent; a member owns it alone', async () => {
      const user = userEvent.setup();
      const { seen } = setup('REAL_ESTATE', { user: MEMBER_USER });
      await waitFor(() => expect(screen.getByLabelText(/^Owner/)).toHaveValue('u-member'));
      expect(screen.getByLabelText(/^Owner/)).toBeDisabled();
      expect(screen.queryByRole('group', { name: 'Owners and shares' })).not.toBeInTheDocument();
      await fill(user);
      await user.click(screen.getByRole('button', { name: 'Add real estate' }));
      await waitFor(() => expect(seen.path).toBe('real-estate'));
      expect(seen.body.rentalIncomeMonthly).toBeNull();
      expect(seen.body.owners).toEqual([{ userId: 'u-member', sharePercent: 100 }]);
      expect(seen.params?.get('targetUserId')).toBeNull();
    });
  });

  describe('vehicle', () => {
    it('splits make and model on the first space and sends the vehicle details', async () => {
      const user = userEvent.setup();
      const { seen } = setup('VEHICLE');
      await user.click(screen.getByRole('button', { name: 'Two-wheeler' }));
      await user.type(screen.getByLabelText(/^Make and model/), 'Royal  Enfield Classic');
      await user.type(screen.getByLabelText(/^Registration/), 'mh12ab1234');
      await user.selectOptions(screen.getByLabelText(/^Fuel/), 'PETROL');
      await user.type(screen.getByLabelText(/^Bought on/), '2022-03-01');
      await user.type(screen.getByLabelText(/^Value today/), '120000');
      await user.click(screen.getByRole('button', { name: 'Add vehicle' }));
      await waitFor(() => expect(seen.path).toBe('assets'));
      expect(seen.body).toEqual({
        assetType: 'VEHICLE', name: 'Royal Enfield Classic', make: 'Royal', model: 'Enfield Classic',
        vehicleType: 'TWO_WHEELER', value: 120000, registrationNumber: 'MH12AB1234', fuelType: 'PETROL', purchaseDate: '2022-03-01',
      });
    });

    it('needs a make and a value; the optional fields are left out when blank', async () => {
      const user = userEvent.setup();
      const { seen } = setup('VEHICLE');
      await user.click(screen.getByRole('button', { name: 'Add vehicle' }));
      expect(screen.getByText('Enter the make and model')).toBeInTheDocument();
      expect(screen.getByText('Enter what it’s worth today')).toBeInTheDocument();
      await user.type(screen.getByLabelText(/^Bought on/), '2099-01-01');
      expect(screen.getByText('Can’t be in the future')).toBeInTheDocument();
      await user.clear(screen.getByLabelText(/^Bought on/));
      await user.type(screen.getByLabelText(/^Make and model/), 'Activa');
      await user.type(screen.getByLabelText(/^Value today/), '0');
      await user.click(screen.getByRole('button', { name: 'Add vehicle' }));
      await waitFor(() => expect(seen.path).toBe('assets'));
      expect(seen.body).toEqual({ assetType: 'VEHICLE', name: 'Activa', make: 'Activa', vehicleType: 'FOUR_WHEELER', value: 0 });
    });
  });

  describe('other', () => {
    it('sends name, value and note, and shows a server error', async () => {
      const user = userEvent.setup();
      const { seen, onClose } = setup('OTHER', { fail: true });
      await user.click(screen.getByRole('button', { name: 'Add asset' }));
      expect(screen.getByText('Give it a name')).toBeInTheDocument();
      await user.type(screen.getByLabelText(/^Name/), 'Painting');
      await user.type(screen.getByLabelText(/^Value today/), '50000');
      await user.type(screen.getByLabelText(/^Note/), 'Hall');
      await user.click(screen.getByRole('button', { name: 'Add asset' }));
      expect(await screen.findByRole('alert')).toHaveTextContent('Name already used');
      expect(seen.body).toEqual({ assetType: 'OTHER', name: 'Painting', value: 50000, notes: 'Hall' });
      expect(onClose).not.toHaveBeenCalled();
    });
  });
});

describe('helpers', () => {
  it('equalOwnerShares adds up to exactly 100', () => {
    expect(equalOwnerShares(['a', 'b', 'c'])).toEqual([
      { userId: 'a', sharePercent: 33.33 }, { userId: 'b', sharePercent: 33.33 }, { userId: 'c', sharePercent: 33.34 },
    ]);
  });
  it('splitMakeModel', () => {
    expect(splitMakeModel('  ')).toEqual({});
    expect(splitMakeModel('Activa')).toEqual({ make: 'Activa' });
  });
});
