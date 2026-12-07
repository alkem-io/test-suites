/**
 * Organisations in a space community: the same one twice, several at once, and the limit on lead organisations
 * (roles-and-membership knowledge; legacy "Assign / Remove organization to community — edge").
 *
 * Phoenix: the limits are read from `rolePolicies(resource)` — the row for role `lead`, actor type `organization`.
 * The rule (roleset knowledge RS-02; Product, 2026-11-20, OQ7): a top-level space takes two lead organisations, a
 * subspace nine. The tests hold the policy to those numbers and prove that the limit binds: the last allowed one gets
 * in, one more does not.
 */
import { errorCode, readMembers, readRolePolicies, RequestEvent, respondToRequest, setRoles, TestUser, TestUserManager } from '@alkemio/tests-lib';
import { newSpace, type SpaceRef } from '../../journey/conversion/move.support';
import { inviteOrganization, newOrganization, organizationIn, requestsAs, rolesOn } from '../_support/organizations';

const ADMIN = TestUser.GLOBAL_ADMIN;
const LEVELS = ['space', 'subspace', 'sub-subspace'] as const;

const leadLimit = async (space: string) => {
  const policies = (await readRolePolicies(space, ADMIN)).data!.rolePolicies as { role: string; actorType: string; maxHolders: number | null; holders: number }[];
  return policies.find(p => p.role === 'lead' && p.actorType === 'organization')!;
};
const rowsOf = async (space: string, org: string) =>
  (await readMembers(space, ADMIN)).data!.members.edges.filter(e => e.node.actor.id === org).length;

describe('Organisations in a space community: repeats, several at once, lead limit', () => {
  let chain: SpaceRef[];
  const at = (level: (typeof LEVELS)[number]) => chain[LEVELS.indexOf(level)];

  beforeAll(async () => {
    const l0 = await newSpace({ account: (await TestUserManager.user(ADMIN)).accountId }, 'PUBLIC');
    const l1 = await newSpace({ parent: l0.id });
    const l2 = await newSpace({ parent: l1.id });
    chain = [l0, l1, l2];
  });

  describe.each(LEVELS)('in a %s', level => {
    test('inviting a member organisation again answers ALREADY_MEMBER: no second invitation and still one member row', async () => {
      const org = await newOrganization();
      await organizationIn(at(level).id, org);
      const before = (await requestsAs(at(level).id, ADMIN)).rows.filter(r => r.actor?.id === org.id).length;

      const again = await inviteOrganization(at(level).id, org.id);
      expect(again.outcome).toBe('ALREADY_MEMBER');
      expect(again.request).toBeNull();
      expect((await requestsAs(at(level).id, ADMIN)).rows.filter(r => r.actor?.id === org.id)).toHaveLength(before);
      expect(await rowsOf(at(level).id, org.id)).toBe(1);
    });

    test('giving the lead role twice leaves one row with lead and member', async () => {
      const org = await newOrganization();
      await organizationIn(at(level).id, org);

      expect((await setRoles(at(level).id, org.id, ['member', 'lead'], ADMIN)).error).toBeUndefined();
      expect((await setRoles(at(level).id, org.id, ['member', 'lead'], ADMIN)).error).toBeUndefined();
      expect(await rolesOn(at(level).id, org.id)).toEqual(['lead', 'member']);
      expect(await rowsOf(at(level).id, org.id)).toBe(1);
      // Leave the lead seats free for the limit cases below.
      expect((await setRoles(at(level).id, org.id, ['member'], ADMIN)).error).toBeUndefined();
    });

    test('two different organisations are members side by side', async () => {
      const [a, b] = [await newOrganization(), await newOrganization()];
      await organizationIn(at(level).id, a);
      await organizationIn(at(level).id, b);
      expect(await rolesOn(at(level).id, a.id)).toEqual(['member']);
      expect(await rolesOn(at(level).id, b.id)).toEqual(['member']);
    });
  });

  // Boundary on the lead limit of the top-level space: the last allowed seat is given, one more is not.
  describe('lead organisations of a top-level space', () => {
    let space: SpaceRef;
    let limit: number;

    beforeAll(async () => {
      space = await newSpace({ account: (await TestUserManager.user(ADMIN)).accountId }, 'PUBLIC');
      limit = (await leadLimit(space.id)).maxHolders!;
    });

    test('RS-02: the policy allows two lead organisations on a top-level space and nine on a subspace', async () => {
      expect(limit).toBe(2);
      const sub = await newSpace({ parent: space.id });
      expect((await leadLimit(sub.id)).maxHolders).toBe(9);
    });

    test('lead organisations up to the limit are accepted, and the policy counts them', async () => {
      for (let i = 0; i < limit; i++) await organizationIn(space.id, await newOrganization(), ['member', 'lead']);
      expect((await leadLimit(space.id)).holders).toBe(limit);
    });

    // Depends on the case above: the seats are full.
    test('one more lead organisation is not given the lead role by invitation', async () => {
      const org = await newOrganization();
      const sent = await inviteOrganization(space.id, org.id, ['member', 'lead']);
      if (sent.request) await respondToRequest(sent.request.id, RequestEvent.ACCEPT, org.admin.actor);

      expect(await rolesOn(space.id, org.id)).not.toContain('lead');
      expect((await leadLimit(space.id)).holders).toBe(limit);
      if (!sent.request) expect(sent.outcome).toBe('ORGANIZATION_LEAD_ROLE_LIMIT_REACHED');
    });

    test('nor by the space admin promoting a member organisation', async () => {
      const org = await newOrganization();
      await organizationIn(space.id, org);
      const res = await setRoles(space.id, org.id, ['member', 'lead'], ADMIN);
      expect(errorCode(res)).toBe('CONFLICT');
      expect(await rolesOn(space.id, org.id)).toEqual(['member']);
      expect((await leadLimit(space.id)).holders).toBe(limit);
    });
  });
});
