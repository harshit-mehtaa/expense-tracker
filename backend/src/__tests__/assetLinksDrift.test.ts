import fs from 'fs';
import path from 'path';
import { ASSET_LINKS, ASSET_LINK_KINDS } from '../utils/transactionLinks';
import { GOLD_TYPE_LABELS } from '../utils/holdingNames';

/**
 * The holding-link kinds exist twice: utils/transactionLinks.ts (the server's truth) and
 * frontend/src/lib/assetLinks.ts. The frontend image is built from ./frontend alone, so it
 * can't import ../shared at runtime and keeps a copy. These read that copy and fail when
 * the two drift: a kind the UI offers that the API rejects, or a row column the UI reads
 * that the API never sends.
 *
 * Labels are not compared: the UI says "Gold" where the server's sentences say "Gold
 * holding", on purpose.
 */

const repoRoot = path.resolve(__dirname, '../../..');
const frontend = fs.readFileSync(path.join(repoRoot, 'frontend/src/lib/assetLinks.ts'), 'utf8');

function frontendKinds(): string[] {
  const block = frontend.match(/export const ASSET_LINK_KINDS: AssetLinkKind\[\] = \[([^\]]*)\]/);
  if (!block) throw new Error('ASSET_LINK_KINDS not found in frontend/src/lib/assetLinks.ts');
  return [...block[1].matchAll(/'([A-Z_]+)'/g)].map((m) => m[1]);
}

function frontendColumns(): Record<string, string> {
  const block = frontend.match(/export const ASSET_LINKS[^=]*= \{([\s\S]*?)\n\};/);
  if (!block) throw new Error('ASSET_LINKS not found in frontend/src/lib/assetLinks.ts');
  return Object.fromEntries([...block[1].matchAll(/([A-Z_]+): \{ column: '(\w+)'/g)].map((m) => [m[1], m[2]]));
}

function frontendGoldTypes(): Record<string, string> {
  const block = frontend.match(/const GOLD_TYPES[^=]*= \{([\s\S]*?)\};/);
  if (!block) throw new Error('GOLD_TYPES not found in frontend/src/lib/assetLinks.ts');
  return Object.fromEntries([...block[1].matchAll(/([A-Z_]+): '([^']*)'/g)].map((m) => [m[1], m[2]]));
}

function prismaGoldTypes(): string[] {
  const schema = fs.readFileSync(path.join(repoRoot, 'backend/prisma/schema.prisma'), 'utf8');
  const block = schema.match(/enum GoldType \{([^}]*)\}/);
  if (!block) throw new Error('GoldType enum not found in schema.prisma');
  return block[1].split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('//'));
}

describe('holding links stay in step across the stack', () => {
  it('lists the same kinds as the server, in the same order (the picker\'s order)', () => {
    expect(frontendKinds()).toEqual([...ASSET_LINK_KINDS]);
  });

  it('reads each kind from the row column the server writes', () => {
    expect(frontendColumns()).toEqual(
      Object.fromEntries(ASSET_LINK_KINDS.map((kind) => [kind, ASSET_LINKS[kind].column])),
    );
  });

  it('names gold the way the server does, for every gold type the database has', () => {
    expect(Object.keys(GOLD_TYPE_LABELS)).toEqual(prismaGoldTypes());
    expect(frontendGoldTypes()).toEqual(GOLD_TYPE_LABELS);
  });
});
