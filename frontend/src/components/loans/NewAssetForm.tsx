import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { assetsApi, ASSET_TYPES, VEHICLE_TYPES, FUEL_TYPES, type AssetType } from '@/api/assets';
import { investmentsApi } from '@/api/investments';
import { insuranceApi } from '@/api/insurance';
import { invalidateNetWorth } from '@/lib/queryInvalidation';

/** The asset kind a secured loan is normally held against, used to pre-select the type.
 *  A guess, not a constraint — the user can change it. */
export function defaultAssetTypeFor(loanType: string): AssetType {
  if (loanType === 'HOME' || loanType === 'LAP') return 'PROPERTY';
  if (loanType === 'AUTO') return 'VEHICLE';
  if (loanType === 'GOLD') return 'GOLD';
  return 'OTHER';
}

const EMPTY = {
  name: '', value: '', assetType: 'OTHER' as AssetType, purchaseDate: '', vehicleType: '',
  registrationNumber: '', make: '', model: '', fuelType: '', insurancePolicyId: '',
};

/**
 * Create the asset a secured loan is held against, without leaving the loan form.
 *
 * A property already gets its collateral Asset auto-created the moment it's added on the
 * RealEstate page (createRealEstate), so this mainly covers VEHICLE/GOLD/OTHER — the case
 * where nothing detailed exists yet.
 */
export function NewAssetForm({ loanType, targetUserId, insuranceOwnerId, onCreated, onCancel }: {
  loanType: string;
  /** Whose asset it is, when an admin is acting for a member. */
  targetUserId?: string;
  /** Whose vehicle policies to offer: never an unscoped, family-wide fetch. */
  insuranceOwnerId?: string;
  onCreated: (assetId: string) => void;
  onCancel: () => void;
}) {
  const qc = useQueryClient();
  const [newAsset, setNewAsset] = useState({ ...EMPTY, assetType: defaultAssetTypeFor(loanType) });
  /**
   * The detailed gold holding this asset stands for, when one already exists. Without
   * the link the asset counts toward net worth in its own right — and if the same gold is
   * also tracked as a holding, it is counted twice.
   */
  const [newAssetLinkId, setNewAssetLinkId] = useState('');

  const { data: linkableGold = [] } = useQuery({
    queryKey: ['gold', targetUserId],
    queryFn: () => investmentsApi.getGold(targetUserId ? { targetUserId } : undefined)
      .then((r) => r.holdings ?? []),
    enabled: newAsset.assetType === 'GOLD',
  });

  // The VEHICLE filter happens AFTER the query, not inside queryFn: Insurance.tsx caches
  // the full list under this same key, and reshaping it here would poison that entry.
  const { data: allInsurance = [], isError: isInsuranceError } = useQuery({
    queryKey: ['insurance', insuranceOwnerId],
    queryFn: () => insuranceApi.getAll(insuranceOwnerId ? { targetUserId: insuranceOwnerId } : undefined),
    enabled: newAsset.assetType === 'VEHICLE',
  });
  const linkableInsurance = allInsurance.filter((p) => p.policyType === 'VEHICLE');

  const createAssetMutation = useMutation({
    mutationFn: () => assetsApi.create({
      assetType: newAsset.assetType,
      name: newAsset.name.trim(),
      value: Number(newAsset.value) || 0,
      ...(newAsset.purchaseDate ? { purchaseDate: newAsset.purchaseDate } : {}),
      ...(newAsset.assetType === 'VEHICLE' ? {
        vehicleType: newAsset.vehicleType,
        ...(newAsset.registrationNumber ? { registrationNumber: newAsset.registrationNumber } : {}),
        ...(newAsset.make ? { make: newAsset.make } : {}),
        ...(newAsset.model ? { model: newAsset.model } : {}),
        ...(newAsset.fuelType ? { fuelType: newAsset.fuelType } : {}),
        ...(newAsset.insurancePolicyId ? { insurancePolicyId: newAsset.insurancePolicyId } : {}),
      } : {}),
      ...(newAssetLinkId && newAsset.assetType === 'GOLD' ? { goldHoldingId: newAssetLinkId } : {}),
    }, targetUserId ? { targetUserId } : undefined),
    onSuccess: (created) => {
      qc.invalidateQueries({ queryKey: ['assets'] });
      invalidateNetWorth(qc);
      // A create here can change what a linked policy's "Covers:" list shows.
      qc.invalidateQueries({ queryKey: ['insurance'] });
      onCreated(created.id);
    },
  });

  return (
    <div className="space-y-2 rounded-xl border border-border p-3">
      <div className="space-y-1">
        <Label htmlFor="new-asset-name" required>Asset name</Label>
        <Input
          id="new-asset-name"
          value={newAsset.name}
          placeholder="Honda City, Flat 3B…"
          onChange={(e) => setNewAsset((p) => ({ ...p, name: e.target.value }))}
        />
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div className="space-y-1">
          <Label htmlFor="new-asset-type">Type</Label>
          <select
            id="new-asset-type"
            className="w-full rounded-md border bg-background px-3 py-2 text-sm"
            value={newAsset.assetType}
            onChange={(e) => setNewAsset((p) => ({ ...p, assetType: e.target.value as AssetType }))}
          >
            {Object.entries(ASSET_TYPES).map(([k, label]) => (
              <option key={k} value={k}>{label}</option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <Label htmlFor="new-asset-value">Current value (₹)</Label>
          <Input
            id="new-asset-value"
            type="number"
            value={newAsset.value}
            onChange={(e) => setNewAsset((p) => ({ ...p, value: e.target.value }))}
          />
        </div>
      </div>

      {newAsset.assetType === 'PROPERTY' && (
        <p className="text-xs text-muted-foreground">
          Already added on the Real Estate tab? It's already listed in
          "For" above — only add one here if this property
          isn't tracked there, or you'll end up with a duplicate that
          counts twice toward net worth.
        </p>
      )}

      {newAsset.assetType === 'VEHICLE' && (
        <div className="space-y-1">
          <Label htmlFor="new-asset-vehicle-type" required>Vehicle type</Label>
          <select
            id="new-asset-vehicle-type"
            value={newAsset.vehicleType}
            onChange={(e) => setNewAsset((p) => ({ ...p, vehicleType: e.target.value }))}
            className="w-full h-9 rounded-md border bg-background px-3 text-sm"
          >
            <option value="">Select…</option>
            {Object.entries(VEHICLE_TYPES).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </div>
      )}

      {newAsset.assetType === 'VEHICLE' && (
        <>
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <Label htmlFor="new-asset-make">Make (optional)</Label>
              <Input
                id="new-asset-make"
                value={newAsset.make}
                onChange={(e) => setNewAsset((p) => ({ ...p, make: e.target.value }))}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="new-asset-model">Model (optional)</Label>
              <Input
                id="new-asset-model"
                value={newAsset.model}
                onChange={(e) => setNewAsset((p) => ({ ...p, model: e.target.value }))}
              />
            </div>
          </div>
          <div className="space-y-1">
            <Label htmlFor="new-asset-registration">Registration number (optional)</Label>
            <Input
              id="new-asset-registration"
              value={newAsset.registrationNumber}
              onChange={(e) => setNewAsset((p) => ({ ...p, registrationNumber: e.target.value }))}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="new-asset-fuel-type">Fuel type (optional)</Label>
            <select
              id="new-asset-fuel-type"
              value={newAsset.fuelType}
              onChange={(e) => setNewAsset((p) => ({ ...p, fuelType: e.target.value }))}
              className="w-full h-9 rounded-md border bg-background px-3 text-sm"
            >
              <option value="">Select…</option>
              {Object.entries(FUEL_TYPES).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="new-asset-insurance">Insurance policy (optional)</Label>
            <select
              id="new-asset-insurance"
              value={newAsset.insurancePolicyId}
              onChange={(e) => setNewAsset((p) => ({ ...p, insurancePolicyId: e.target.value }))}
              className="w-full h-9 rounded-md border bg-background px-3 text-sm"
            >
              <option value="">Not linked</option>
              {linkableInsurance.map((p) => (
                <option key={p.id} value={p.id}>{p.providerName} · {p.policyName}</option>
              ))}
            </select>
            {isInsuranceError && (
              <p className="text-xs text-destructive">Couldn't load insurance policies.</p>
            )}
          </div>
        </>
      )}

      <div className="space-y-1">
        <Label htmlFor="new-asset-purchase-date">Purchase date (optional)</Label>
        <Input
          id="new-asset-purchase-date"
          type="date"
          value={newAsset.purchaseDate}
          onChange={(e) => setNewAsset((p) => ({ ...p, purchaseDate: e.target.value }))}
        />
      </div>

      {/* Without this link the asset counts toward net worth in its own
          right. If the same gold is also tracked as a holding, it is
          then counted twice — so say which record this stands for, or
          say it is new. PROPERTY has no equivalent here: every
          RealEstate row auto-links its own Asset on creation now. */}
      {newAsset.assetType === 'GOLD' && (
        <div className="space-y-1">
          <Label htmlFor="new-asset-link">Already tracked as a gold holding?</Label>
          <select
            id="new-asset-link"
            value={newAssetLinkId}
            onChange={(e) => setNewAssetLinkId(e.target.value)}
            className="w-full h-9 rounded-md border bg-background px-3 text-sm"
          >
            <option value="">No — count it separately</option>
            {linkableGold.map((g: { id: string; description?: string; quantityGrams: number }) => (
              <option key={g.id} value={g.id}>
                {g.description || 'Gold'} — {g.quantityGrams}g
              </option>
            ))}
          </select>
          <p className="text-xs text-muted-foreground">
            Linking it avoids counting the same thing twice in net worth.
          </p>
        </div>
      )}

      <div className="flex gap-2">
        <Button
          type="button"
          size="sm"
          disabled={
            !newAsset.name.trim()
            || (newAsset.assetType === 'VEHICLE' && !newAsset.vehicleType)
            || createAssetMutation.isPending
          }
          onClick={() => createAssetMutation.mutate()}
        >
          {createAssetMutation.isPending ? 'Saving…' : 'Save asset'}
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
      </div>
      {createAssetMutation.isError && (
        <p className="text-xs text-destructive">Could not save the asset. Please try again.</p>
      )}
    </div>
  );
}
