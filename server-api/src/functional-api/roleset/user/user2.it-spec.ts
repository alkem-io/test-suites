import { addToSpaceByInvitation, addToSubspace, execute, invite, readHostedOnAccount, RequestEvent, respondToRequest, TestUser, TestUserManager } from '@alkemio/tests-lib';
import { TestScenarioFactory, type OrganizationWithSpaceModel } from '@alkemio/tests-lib/legacy/scenario';
import { assignRoleToUser, RoleName } from '../roles-request.params';
import { newSpace } from '../../journey/conversion/move.support';
import { plainUser, type Person } from '../../_support/platform-users';
import { assignPlanByHarness, getLicensePlanByName } from '../../license/license.params.request';
import { newOrganization, type Org } from '../_support/organizations';

/**
 * A user's roles across spaces (legacy `rolesUser`). Phoenix: `User.memberships { space roles }` lists every space
 * (top level and subspaces) the user holds roles in, `User.organizations { organization roles }` every organisation.
 * The first case runs on the shared scenario and reads the space half only; the extended scenario builds its own
 * user, organisations and spaces and reads both halves.
 */
const availableRoles = ['member', 'lead'];
let baseScenario: OrganizationWithSpaceModel;

const MEMBERSHIPS = `query UserMemberships($id: UUID!) {
  node(id: $id) { id ... on User { memberships { roles space { id handle depth } } } }
}`;

beforeAll(async () => {
  baseScenario = await TestScenarioFactory.createBaseScenario({ name: 'user2', space: { subspace: { subspace: {} } } });
  const userId = TestUserManager.users.nonSpaceMember.id;
  for (const space of [baseScenario.space, baseScenario.subspace, baseScenario.subsubspace]) {
    await assignRoleToUser(userId, space.id, RoleName.Member);
    await assignRoleToUser(userId, space.id, RoleName.Lead);
  }
});

describe('User roles', () => {
  test('user role - assignment to 1 Organization, Space, Subspace, Subsubspace', async () => {
    const res = await execute<
      { node: { memberships?: { roles: string[]; space: { id: string; handle: string; depth: number } }[] } | null },
      { id: string }
    >(MEMBERSHIPS, { id: TestUserManager.users.nonSpaceMember.id }, TestUser.NON_SPACE_MEMBER);
    expect(res.error).toBeUndefined();
    const memberships = res.data!.node!.memberships!;

    for (const space of [baseScenario.space, baseScenario.subspace, baseScenario.subsubspace]) {
      expect(memberships).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            space: expect.objectContaining({ id: space.id, handle: space.nameId }),
            roles: expect.arrayContaining(availableRoles),
          }),
        ])
      );
    }
  });

  // Legacy: a second organisation hosts a second top-level space with two subspaces and three sub-subspaces; the user
  // is member and lead of every one of them and an associate of both organisations, and `rolesUser` lists it all.
  describe('Extended scenario', () => {
    let user: Person;
    let orgs: Org[];
    const spaces: { id: string; handle: string }[] = [];

    const ROLES = `query UserRoles($id: UUID!) {
      node(id: $id) { id ... on User {
        memberships { roles space { id handle depth } }
        organizations { roles organization { id } }
      } }
    }`;

    beforeAll(async () => {
      user = await plainUser('user2-extended');
      orgs = [await newOrganization(), await newOrganization()];
      // Both organisations take the user as an associate: invited by the organisation's admin, accepted by the user.
      for (const org of orgs) {
        const sent = (await invite(org.id, { actors: [user.id] }, org.admin.actor)).data!.invite[0];
        expect(sent.outcome).toBe('SENT');
        expect((await respondToRequest(sent.request!.id, RequestEvent.ACCEPT, user.actor)).error).toBeUndefined();
      }

      // The two top-level spaces: one on the first organisation's account, one on the second's (the plus plan
      // gives an account its spaces, ENT-16; `assignPlan` is not mounted, so the harness assigns it).
      const [plus] = await getLicensePlanByName('ACCOUNT_LICENSE_PLUS');
      const roots: { id: string; handle: string }[] = [];
      for (const org of orgs) {
        const account = ((await readHostedOnAccount(org.id, TestUser.GLOBAL_ADMIN)).data!.node as any).account.id as string;
        await assignPlanByHarness(account, plus.id);
        roots.push(await newSpace({ account }));
      }
      const [first, second] = roots;
      const firstSub = await newSpace({ parent: first.id });
      const firstSubSub = await newSpace({ parent: firstSub.id });
      const secondSubA = await newSpace({ parent: second.id });
      const secondSubB = await newSpace({ parent: second.id });
      const secondSubSubA = await newSpace({ parent: secondSubA.id });
      const secondSubSubB1 = await newSpace({ parent: secondSubB.id });
      const secondSubSubB2 = await newSpace({ parent: secondSubB.id });

      // Parents before children: a subspace role needs the parent's membership (RS-03).
      for (const root of roots) await addToSpaceByInvitation(root.id, user, ['member', 'lead'], TestUser.GLOBAL_ADMIN);
      for (const sub of [firstSub, firstSubSub, secondSubA, secondSubB, secondSubSubA, secondSubSubB1, secondSubSubB2]) {
        await addToSubspace(sub.id, user.id, ['lead'], TestUser.GLOBAL_ADMIN);
      }
      spaces.push(first, firstSub, firstSubSub, second, secondSubA, secondSubB, secondSubSubA, secondSubSubB1, secondSubSubB2);
    });

    test('user role - assignment to 2 Organizations, Spaces, Subspaces, Opportunities', async () => {
      const res = await execute<any, any>(ROLES as any, { id: user.id }, user.actor);
      expect(res.error, JSON.stringify(res.error)).toBeUndefined();
      const memberships = res.data.node.memberships as { roles: string[]; space: { id: string; handle: string; depth: number } }[];
      const organizations = res.data.node.organizations as { roles: string[]; organization: { id: string } }[];

      // Exactly the nine spaces, each with member and lead.
      expect(memberships.map(m => m.space.id).sort()).toEqual(spaces.map(s => s.id).sort());
      for (const membership of memberships) {
        expect([...membership.roles].sort(), membership.space.handle).toEqual(['lead', 'member']);
      }
      expect(memberships.map(m => m.space.depth).sort()).toEqual([0, 0, 1, 1, 1, 2, 2, 2, 2]);

      // Exactly the two organisations, as an associate.
      expect(organizations.map(o => o.organization.id).sort()).toEqual(orgs.map(o => o.id).sort());
      for (const organization of organizations) expect(organization.roles).toEqual(['associate']);
    });
  });
});
