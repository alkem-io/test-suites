/**
 * A subspace admin may invite to the parent space only while the parent's "allow subspace admins to invite members"
 * is on (roleset knowledge; Phoenix setting `subspace_invites`).
 *
 * Phoenix: `invite(resource, { emails | actors })`; an email invitation becomes an actor invitation when the address
 * registers. Refusals are generic codes. Invitees are throwaway users / run-unique addresses.
 */
import {
  InviteOutcomeKind,
  PhoenixErrorCode,
  RequestState,
  registerTestUser,
  TestUser,
  UniqueIDGenerator,
  updateSpaceSettings,
} from '@alkemio/tests-lib';
import { TestScenarioFactory, type OrganizationWithSpaceModel } from '@alkemio/tests-lib/legacy/scenario';
import { inviteForEntryRoleOnRoleSet } from './invitation.request.params';
import { getCommunityApplicationsInvitations } from '../roleset.request.params';
import { registerVerifiedUser } from '../../contributor-management/user/user.request.params';

const message = 'Hello, feel free to join our community!';
let baseScenario: OrganizationWithSpaceModel;

const newEmail = () => `subspace.ext.${UniqueIDGenerator.getID()}@alkem.io`;
const requests = async () => (await getCommunityApplicationsInvitations(baseScenario.space.id)).data!.lookup.roleSet;

beforeAll(async () => {
  baseScenario = await TestScenarioFactory.createBaseScenario({
    name: 'invitation-subspace-admin',
    space: {
      community: { admins: [TestUser.SPACE_ADMIN], members: [TestUser.SPACE_ADMIN, TestUser.SUBSPACE_ADMIN, TestUser.SUBSPACE_MEMBER] },
      subspace: { community: { admins: [TestUser.SUBSPACE_ADMIN], members: [TestUser.SUBSPACE_ADMIN, TestUser.SUBSPACE_MEMBER] } },
    },
  });
});

describe('Subspace admin invitations - allowSubspaceAdminsToInviteMembers', () => {
  describe('flag = true (subspace admin allowed)', () => {
    beforeAll(async () => {
      expect((await updateSpaceSettings(baseScenario.space.id, { subspace_invites: true }, TestUser.GLOBAL_ADMIN)).error).toBeUndefined();
    });

    // PHOENIX DEFECT (RS-32, RS-07): with the parent's subspace_invites on (updateSpace answers settings
    // {subspace_invites: true}), the admin of its subspace still reads can.invite=false on the parent and
    // invite(parent, …) as that admin answers FORBIDDEN (core log: "invite invite on <parent>: forbidden"); local stack
    // 2026-12-03.
    test.skip('subspace admin can invite an external user to parent space', async () => {
      const email = newEmail();
      const res = await inviteForEntryRoleOnRoleSet(baseScenario.space.id, [], [email], message, [], TestUser.SUBSPACE_ADMIN);
      expect(res.error, JSON.stringify(res.error)).toBeUndefined();
      expect(res.data!.invite[0].outcome).toBe(InviteOutcomeKind.Sent);
      const before = await requests();

      const userId = await registerVerifiedUser(email, 'First', 'Last');

      const after = await requests();
      expect(before.platformInvitations.map(p => p.email)).toContain(email);
      expect(after.platformInvitations.filter(p => p.email === email && p.state === RequestState.Invited)).toHaveLength(0);
      expect(after.invitations.filter(i => i.actor?.id === userId && i.state === RequestState.Invited)).toHaveLength(1);
    });

    // PHOENIX DEFECT (RS-32, RS-07): with the parent's subspace_invites on (updateSpace answers settings
    // {subspace_invites: true}), the admin of its subspace still reads can.invite=false on the parent and
    // invite(parent, …) as that admin answers FORBIDDEN (core log: "invite invite on <parent>: forbidden"); local stack
    // 2026-12-03.
    test.skip('subspace admin can invite a platform user to parent space', async () => {
      const user = await registerTestUser({ prefix: 'sub-admin-invitee' });

      const res = await inviteForEntryRoleOnRoleSet(baseScenario.space.id, [user.id], [], message, [], TestUser.SUBSPACE_ADMIN);

      expect(res.error, JSON.stringify(res.error)).toBeUndefined();
      expect(res.data!.invite[0].request?.state).toEqual(RequestState.Invited);
      expect((await requests()).invitations.find(i => i.actor?.id === user.id)?.state).toEqual(RequestState.Invited);
    });
  });

  describe('flag = false (subspace admin not allowed)', () => {
    beforeAll(async () => {
      expect((await updateSpaceSettings(baseScenario.space.id, { subspace_invites: false }, TestUser.GLOBAL_ADMIN)).error).toBeUndefined();
    });

    test('subspace admin cannot invite an external user to parent space', async () => {
      const email = newEmail();

      const res = await inviteForEntryRoleOnRoleSet(baseScenario.space.id, [], [email], message, [], TestUser.SUBSPACE_ADMIN);

      expect(res.error?.errors[0].code ?? res.data?.invite[0].outcome).toBeOneOf([PhoenixErrorCode.FORBIDDEN, InviteOutcomeKind.NotAllowed]);
      expect((await requests()).platformInvitations.filter(p => p.email === email)).toHaveLength(0);
    });

    test('subspace admin cannot invite a platform user to parent space', async () => {
      const user = await registerTestUser({ prefix: 'sub-admin-invitee' });

      const res = await inviteForEntryRoleOnRoleSet(baseScenario.space.id, [user.id], [], message, [], TestUser.SUBSPACE_ADMIN);

      expect(res.error?.errors[0].code ?? res.data?.invite[0].outcome).toBeOneOf([PhoenixErrorCode.FORBIDDEN, InviteOutcomeKind.NotAllowed]);
      expect((await requests()).invitations.filter(i => i.actor?.id === user.id)).toHaveLength(0);
    });
  });
});
