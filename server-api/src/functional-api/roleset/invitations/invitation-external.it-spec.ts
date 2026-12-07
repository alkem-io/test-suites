/**
 * Email ("external") invitations to a space (roleset knowledge: the invitation rules).
 *
 * Phoenix: `invite(resource, { emails })` creates an outbound request carrying the address; when the address
 * registers, the email invitation is closed (ARCHIVED) and an actor invitation (INVITED) is created for the new user.
 * There is no delete: an email invitation is withdrawn with `cancel`. Addresses are run-unique.
 */
import {
  createSpace,
  InviteOutcomeKind,
  RequestState,
  TestUser,
  TestUserManager,
  UniqueIDGenerator,
  unwrap,
} from '@alkemio/tests-lib';
import { TestScenarioFactory, type OrganizationWithSpaceModel } from '@alkemio/tests-lib/legacy/scenario';
import { deleteExternalInvitation, inviteForEntryRoleOnRoleSet } from './invitation.request.params';
import { getCommunityApplicationsInvitations } from '../roleset.request.params';
import { registerVerifiedUser } from '../../contributor-management/user/user.request.params';

const message = 'Hello, feel free to join our community!';
let baseScenario: OrganizationWithSpaceModel;

const newEmail = () => `external${UniqueIDGenerator.getID()}@alkem.io`;

/** The open email invitations and the open actor invitations of a space. */
const readRoleSet = async (spaceId: string) => {
  const res = await getCommunityApplicationsInvitations(spaceId, TestUser.GLOBAL_ADMIN);
  expect(res.error).toBeUndefined();
  const roleSet = res.data!.lookup.roleSet;
  return {
    platformInvitations: roleSet.platformInvitations.filter(p => p.state === RequestState.Invited),
    invitations: roleSet.invitations.filter(i => i.state === RequestState.Invited),
  };
};
const listedFor = (list: { email: string | null }[], email: string) => list.filter(p => p.email === email);
const convertedFor = (list: { actor: { id: string } | null }[], actorId: string) => list.filter(i => i.actor?.id === actorId);

/** Core captures the new identity asynchronously: wait (bounded) until the address's email invitation has closed. */
const converted = async (spaceId: string, email: string) => {
  await expect
    .poll(async () => listedFor((await readRoleSet(spaceId)).platformInvitations, email).length, { timeout: 15_000 })
    .toBe(0);
  return readRoleSet(spaceId);
};

const inviteEmail = (spaceId: string, email: string) =>
  inviteForEntryRoleOnRoleSet(spaceId, [], [email], message, [], TestUser.GLOBAL_ADMIN);

beforeAll(async () => {
  baseScenario = await TestScenarioFactory.createBaseScenario({
    name: 'invitation-external',
    space: { community: { admins: [TestUser.SPACE_ADMIN], members: [TestUser.SPACE_MEMBER, TestUser.SPACE_ADMIN] } },
  });
});

describe('Invitations', () => {
  test('should create external invitation', async () => {
    const email = newEmail();
    const before = await readRoleSet(baseScenario.space.id);

    const res = await inviteEmail(baseScenario.space.id, email);
    const whileOpen = await readRoleSet(baseScenario.space.id);
    const userId = await registerVerifiedUser(email, 'First', 'External');
    const after = await converted(baseScenario.space.id, email);

    expect(listedFor(before.platformInvitations, email)).toHaveLength(0);
    expect(res.data?.invite[0]).toMatchObject({ email, outcome: InviteOutcomeKind.Sent });
    expect(listedFor(whileOpen.platformInvitations, email)).toHaveLength(1);
    expect(listedFor(after.platformInvitations, email)).toHaveLength(0);
    expect(convertedFor(after.invitations, userId)).toHaveLength(1);
  });

  test('should fail to create second external invitation from same community to same user', async () => {
    const email = newEmail();
    expect((await inviteEmail(baseScenario.space.id, email)).data?.invite[0].outcome).toBe(InviteOutcomeKind.Sent);

    const second = await inviteEmail(baseScenario.space.id, email);
    const whileOpen = await readRoleSet(baseScenario.space.id);
    const userId = await registerVerifiedUser(email, 'First', 'External');
    const after = await converted(baseScenario.space.id, email);

    expect(second.data?.invite[0].outcome).toBe(InviteOutcomeKind.AlreadyInvited);
    expect(listedFor(whileOpen.platformInvitations, email)).toHaveLength(1);
    expect(listedFor(after.platformInvitations, email)).toHaveLength(0);
    expect(convertedFor(after.invitations, userId)).toHaveLength(1);
  });

  test('should create second external invitation from same community to same user, after the first is deleted', async () => {
    const email = newEmail();
    const first = (await inviteEmail(baseScenario.space.id, email)).data!.invite[0].request!;
    const listed = await readRoleSet(baseScenario.space.id);

    expect((await deleteExternalInvitation(first.id)).error).toBeUndefined();
    const afterDelete = await readRoleSet(baseScenario.space.id);
    const second = await inviteEmail(baseScenario.space.id, email);
    const listedAgain = await readRoleSet(baseScenario.space.id);
    const userId = await registerVerifiedUser(email, 'First', 'External');
    const afterRegistration = await converted(baseScenario.space.id, email);

    expect(listedFor(listed.platformInvitations, email)).toHaveLength(1);
    expect(listedFor(afterDelete.platformInvitations, email)).toHaveLength(0);
    expect(second.data?.invite[0].outcome).toBe(InviteOutcomeKind.Sent);
    expect(listedFor(listedAgain.platformInvitations, email)).toHaveLength(1);
    expect(listedFor(afterRegistration.platformInvitations, email)).toHaveLength(0);
    expect(convertedFor(afterRegistration.invitations, userId)).toHaveLength(1);
  });

  test('should create second external invitation from different community to same user', async () => {
    const email = newEmail();
    const handle = `invitation-external-2-${UniqueIDGenerator.getID()}`;
    const space2 = unwrap(
      await createSpace({ account: TestUserManager.users.globalAdmin.accountId, handle, displayName: handle }, TestUser.GLOBAL_ADMIN),
      'createSpace'
    ).createSpace.node.id;

    expect((await inviteEmail(baseScenario.space.id, email)).data?.invite[0].outcome).toBe(InviteOutcomeKind.Sent);
    expect((await inviteEmail(space2, email)).data?.invite[0].outcome).toBe(InviteOutcomeKind.Sent);
    const userId = await registerVerifiedUser(email, 'First', 'External');

    const space1After = await converted(baseScenario.space.id, email);
    const space2After = await converted(space2, email);
    expect(listedFor(space1After.platformInvitations, email)).toHaveLength(0);
    expect(listedFor(space2After.platformInvitations, email)).toHaveLength(0);
    expect(convertedFor(space1After.invitations, userId)).toHaveLength(1);
    expect(convertedFor(space2After.invitations, userId)).toHaveLength(1);
  });
});
