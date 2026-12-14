/**
 * Innovation pack creation against the account's allowance (entitlements knowledge ENT-01, ENT-03, ENT-15; legacy
 * "Functional tests - Innovation Pack").
 *
 * Was a PHOENIX GAP (packs could not be created). Re-checked 2026-12-14 on develop 3f4861a: packs are created with
 * `createCatalogue` and deleted with `deleteCatalogue`, and the VC Campaign feature role puts the user's account on
 * the plus plan, which allows three packs (`viewer.account.entitlements`, `canCreate` kind "pack").
 *
 * As on the old platform, every case starts from an account with no pack: the packs a case made are deleted after it.
 */
import { createInnovationPack, deleteCatalogue, errorCode, PhoenixErrorCode, PlatformRole, TestUser, UniqueIDGenerator } from '@alkemio/tests-lib';
import { platformUser, type Person } from '../_support/platform-users';
import { availableEntitlements, canCreate, getMyEntitlementsQuery } from './entitlements-request.params';

const PACK = 'account-innovation-pack';
const uniqueId = UniqueIDGenerator.getID();
// What the plus plan of the VC Campaign role allows while nothing is used up (legacy availableEntitlements), sorted.
const ALL_ALLOWANCES = [
  'account-ai-assistant-tokens-month',
  'account-innovation-hub',
  PACK,
  'account-space-free',
  'account-virtual-contributor',
];

describe('Functional tests - Innovation Pack', () => {
  let user: Person;
  let packs: string[] = [];

  const createPack = async (name: string) => {
    const res = await createInnovationPack(user.accountId, name, user.actor);
    if (res.data) packs.push(res.data.createCatalogue.id);
    return res;
  };
  const allowance = async () => {
    const res = await getMyEntitlementsQuery(user.actor);
    return {
      available: availableEntitlements(res),
      counted: res.data!.viewer.account!.entitlements!.find(e => e.name === PACK),
      verdict: canCreate(res, 'pack'),
    };
  };

  afterEach(async () => {
    for (const pack of packs) {
      const deleted = await deleteCatalogue(pack, TestUser.GLOBAL_ADMIN);
      if (deleted.error) throw new Error(`delete pack ${pack}: ${JSON.stringify(deleted.error)}`);
    }
    packs = [];
  });

  describe('VC Campaign user innovation pack creation', () => {
    beforeAll(async () => {
      user = await platformUser('ent-pack', PlatformRole.FEATURE_VC_CAMPAIGN);
    });

    test.each`
      packName               | availableEntitlements
      ${`pack1-${uniqueId}`} | ${ALL_ALLOWANCES}
      ${`pack2-${uniqueId}`} | ${ALL_ALLOWANCES}
      ${`pack3-${uniqueId}`} | ${ALL_ALLOWANCES}
    `('User: VC campaign has license $availableEntitlements to creates an innovation pack with name: $packName', async ({ packName, availableEntitlements: expected }) => {
      // Arrange: the allowance is there and nothing of it is used (the pack of the case before was deleted).
      const before = await allowance();
      expect(before.available).toEqual(expected);
      expect(before.counted).toMatchObject({ limit: 3, usage: 0 });
      expect(before.verdict).toMatchObject({ allowed: true });

      // Act
      const created = await createPack(packName);

      // Assert
      expect(created.error, JSON.stringify(created.error)).toBeUndefined();
      expect((await allowance()).counted).toMatchObject({ limit: 3, usage: 1 });
    });

    test('Create a innovation pack over the license limit', async () => {
      // Arrange: create the maximum allowed packs first.
      const maxPacks = 3;
      for (let i = 0; i < maxPacks; i++) {
        const setup = await createPack(`setup-pack-${i}-${uniqueId}`);
        expect(setup.error, JSON.stringify(setup.error)).toBeUndefined();
      }
      const before = await allowance();
      expect(before.available).toEqual(ALL_ALLOWANCES.filter(name => name !== PACK));
      expect(before.counted).toMatchObject({ limit: 3, usage: 3 });
      expect(before.verdict).toMatchObject({ allowed: false, reason: 'ENTITLEMENT' });

      // Act
      const excess = await createPack(`excess-pack-${uniqueId}`);

      // Assert: refused for the allowance, and nothing was created or counted.
      expect(excess.error?.errors).toHaveLength(1);
      expect(errorCode(excess)).toBe(PhoenixErrorCode.ENTITLEMENT);
      expect((await allowance()).counted).toMatchObject({ limit: 3, usage: 3 });
    });
  });
});
