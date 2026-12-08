/**
 * One organisation with roles on three levels at once, read from the organisation's side (legacy "Organization role -
 * assignment to 1 Organization, Space, Subspace, Subsubspace").
 *
 * Phoenix: the organisation's own page lists where it leads (`spacesLed`) and, separately, where it is a member
 * without leading (`spacesMemberOf`) — the server's query excludes led spaces from the second list on purpose
 * (actor_account.sql). Both lists follow the role sets: they change when a role is given or taken away.
 */
import { execute, setRoles, TestUser, TestUserManager } from '@alkemio/tests-lib';
import { newSpace } from '../../journey/conversion/move.support';
import { newOrganization, organizationIn, personIn, rolesOn } from '../_support/organizations';

const ADMIN = TestUser.GLOBAL_ADMIN;
const PLACES = 'query OrgPlaces($id: UUID!) { node(id: $id) { ... on Organization { spacesMemberOf { id } spacesLed { id } associateCount admins { id } owners { id } } } }';

const placesOf = async (org: string, reader: any) => {
  const res = await execute<any, any>(PLACES as any, { id: org }, reader);
  expect(res.error, JSON.stringify(res.error)).toBeUndefined();
  const node = res.data.node;
  return {
    memberOf: node.spacesMemberOf.map((s: any) => s.id).sort(),
    led: node.spacesLed.map((s: any) => s.id).sort(),
    associateCount: node.associateCount as number,
    admins: node.admins.map((u: any) => u.id).sort(),
    owners: node.owners.map((u: any) => u.id).sort(),
  };
};

describe('One organisation across its own roles and three space levels', () => {
  test('the organisation lists its people by role, the spaces it is a member of and the spaces it leads, and the lists follow each change', async () => {
    const l0 = await newSpace({ account: (await TestUserManager.user(ADMIN)).accountId }, 'PUBLIC');
    const l1 = await newSpace({ parent: l0.id });
    const l2 = await newSpace({ parent: l1.id });
    const org = await newOrganization();
    const owner = await personIn(org, 'org2-owner', ['associate', 'owner']);
    await personIn(org, 'org2-associate');

    // Before any space role.
    expect(await placesOf(org.id, org.admin.actor)).toEqual({ memberOf: [], led: [], associateCount: 3, admins: [org.admin.id], owners: [owner.id] });

    await organizationIn(l2.id, org);
    expect((await setRoles(l1.id, org.id, ['member', 'lead'], ADMIN)).error).toBeUndefined();
    const all = [l0.id, l1.id, l2.id].sort();
    // The two lists do not overlap: a space the organisation leads is listed as led, the others as member-of. The
    // legacy list gave one entry per space with its roles; here the role set itself is read for that.
    expect(await placesOf(org.id, org.admin.actor)).toMatchObject({ memberOf: [l0.id, l2.id].sort(), led: [l1.id] });
    expect((await rolesOn(l1.id, org.id)).sort()).toEqual(['lead', 'member']);
    expect(await rolesOn(l0.id, org.id)).toEqual(['member']);
    expect(await rolesOn(l2.id, org.id)).toEqual(['member']);

    // Taking the lead away empties the led list and keeps the memberships.
    expect((await setRoles(l1.id, org.id, ['member'], ADMIN)).error).toBeUndefined();
    expect(await placesOf(org.id, org.admin.actor)).toMatchObject({ memberOf: all, led: [] });

    // Taking it out of the middle level removes that level and the one below.
    expect((await setRoles(l1.id, org.id, [], ADMIN)).error).toBeUndefined();
    expect(await placesOf(org.id, org.admin.actor)).toMatchObject({ memberOf: [l0.id], led: [] });
  });
});
