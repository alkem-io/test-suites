import {
  invite,
  RequestEvent,
  respondToRequest,
  SpaceRole,
  TestScenarioFactory,
  TestUser,
  UniqueIDGenerator,
  unwrap,
  type GraphqlActor,
  type ScenarioSpace,
} from '@alkemio/tests-lib';
import { mailsTo, settle } from '../../notification.helpers';

/**
 * Inviting an e-mail address (someone not on the platform) to a community mails them "Invitation to join <space>" with
 * a link to the invitations dialog — core's fixed e-mail notification `space_community_invitation_user_platform`
 * (`invite(resource, { emails })`; legacy inviteForEntryRoleOnRoleSet with emails).
 */
const uniqueId = UniqueIDGenerator.getID();
const name = `notifications-ext-invitations-${uniqueId}`;
let space: ScenarioSpace;
const sent: { id: string; by: GraphqlActor }[] = [];

beforeAll(async () => {
  space = (
    await TestScenarioFactory.createBaseScenario({
      name,
      space: {
        community: { admins: [TestUser.SPACE_ADMIN], members: [TestUser.SPACE_ADMIN, TestUser.SUBSPACE_ADMIN] },
        subspace: { community: { admins: [TestUser.SUBSPACE_ADMIN], members: [TestUser.SUBSPACE_ADMIN] } },
      },
    })
  ).space!;
});

afterAll(async () => {
  for (const { id, by } of sent) await respondToRequest(id, RequestEvent.CANCEL, by);
});

const inviteAddress = async (target: ScenarioSpace, by: TestUser, tag: string) => {
  const email = `external-${tag}-${uniqueId}@alkem.io`;
  const since = Date.now() - 1_000;
  const outcome = unwrap(
    await invite(target.id, { emails: [email], message: 'Hello, feel free to join our community!', roles: [SpaceRole.MEMBER] }, by),
    'invite'
  ).invite[0];
  expect(outcome.outcome).toBe('SENT');
  sent.push({ id: outcome.request!.id, by });
  await settle();
  return mailsTo(email, since);
};

describe('Notifications - invitations', () => {
  test('external user receive notifications', async () => {
    const mails = await inviteAddress(space, TestUser.GLOBAL_ADMIN, 'l0');

    expect(mails.map(m => m.subject)).toEqual([`Invitation to join ${name} L0`]);
    expect(mails[0].links.some(l => l.endsWith('/home?dialog=invitations'))).toBe(true);
  });

  // The invitation is sent by the parent space's admin: a subspace-only admin inviting an outside address got
  // PARENT_NOT_AUTHORIZED even with `subspace_invites: true` on both levels (2026-12-03; legacy needed
  // allowSubspaceAdminsToInviteMembers). The mail rule under test does not depend on who invites.
  test('external user receive notifications from subspace', async () => {
    const mails = await inviteAddress(space.subspace!, TestUser.SPACE_ADMIN, 'l1');

    expect(mails.map(m => m.subject)).toEqual([`Invitation to join ${name} L1`]);
  });
});
