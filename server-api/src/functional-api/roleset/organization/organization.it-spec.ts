/**
 * An organisation as member and as lead of a space, level by level (roles-and-membership knowledge; legacy
 * "Assign / Remove organization to community").
 *
 * Phoenix: an organisation enters by invitation only (roleset/invitations/invitation-organization.it-spec.ts); once
 * in, the space admin changes its roles with `setRoles` and takes it out by setting them to none. Membership is a
 * chain: a space below cannot hold an organisation the space above does not, so entering below brings the spaces
 * above with it and leaving above takes the spaces below with it.
 */
import { errorCode, PhoenixErrorCode, setRoles, TestUser, TestUserManager } from '@alkemio/tests-lib';
import { newSpace, type SpaceRef } from '../../journey/conversion/move.support';
import { newOrganization, organizationIn, rolesOn, type Org } from '../_support/organizations';

const ADMIN = TestUser.GLOBAL_ADMIN;
const LEVELS = ['space', 'subspace', 'sub-subspace'] as const;

describe('Organisation roles in a space, level by level', () => {
  let chain: SpaceRef[];
  const at = (level: (typeof LEVELS)[number]) => chain[LEVELS.indexOf(level)];
  const rolesPerLevel = (org: Org) => Promise.all(chain.map(s => rolesOn(s.id, org.id)));

  beforeAll(async () => {
    const l0 = await newSpace({ account: (await TestUserManager.user(ADMIN)).accountId }, 'PUBLIC');
    const l1 = await newSpace({ parent: l0.id });
    const l2 = await newSpace({ parent: l1.id });
    chain = [l0, l1, l2];
  });

  describe.each(LEVELS)('in a %s', level => {
    const depth = LEVELS.indexOf(level);

    test('entering as member makes it a member there and in every space above, and in none below', async () => {
      const org = await newOrganization();
      await organizationIn(at(level).id, org);
      expect(await rolesPerLevel(org)).toEqual(chain.map((_, i) => (i <= depth ? ['member'] : [])));
    });

    test('entering as lead makes it lead there, and plain member in the spaces above', async () => {
      const org = await newOrganization();
      await organizationIn(at(level).id, org, ['member', 'lead']);
      expect(await rolesPerLevel(org)).toEqual(chain.map((_, i) => (i === depth ? ['lead', 'member'] : i < depth ? ['member'] : [])));
    });

    test('the space admin makes a member organisation lead and takes the lead away again; it stays a member', async () => {
      const org = await newOrganization();
      await organizationIn(at(level).id, org);

      expect((await setRoles(at(level).id, org.id, ['member', 'lead'], ADMIN)).error).toBeUndefined();
      expect(await rolesOn(at(level).id, org.id)).toEqual(['lead', 'member']);

      expect((await setRoles(at(level).id, org.id, ['member'], ADMIN)).error).toBeUndefined();
      expect(await rolesOn(at(level).id, org.id)).toEqual(['member']);
    });

    test('taking it out removes it there and in every space below, and leaves the spaces above', async () => {
      const org = await newOrganization();
      await organizationIn(chain[2].id, org, ['member', 'lead']);

      expect((await setRoles(at(level).id, org.id, [], ADMIN)).error).toBeUndefined();
      expect(await rolesPerLevel(org)).toEqual(chain.map((_, i) => (i < depth ? ['member'] : [])));
    });
  });

  // The lead role cannot be held without the membership it sits on.
  test('an organisation cannot be lead without being a member', async () => {
    const org = await newOrganization();
    await organizationIn(chain[0].id, org);
    const res = await setRoles(chain[0].id, org.id, ['lead'], ADMIN);
    const roles = await rolesOn(chain[0].id, org.id);
    // Either the write is refused, or the membership is kept under the lead: never a lead that is not a member.
    if (res.error) expect([PhoenixErrorCode.VALIDATION, PhoenixErrorCode.CONFLICT]).toContain(errorCode(res));
    expect(roles).toContain('member');
  });

  // Legacy "Direct organisation add is gone at Slice B".
  test('the platform admin cannot put a new organisation into a space without its consent', async () => {
    const org = await newOrganization();
    const res = await setRoles(chain[0].id, org.id, ['member'], ADMIN);
    expect(['FORBIDDEN', 'NOT_FOUND']).toContain(errorCode(res));
    expect(await rolesOn(chain[0].id, org.id)).toEqual([]);
  });
});
