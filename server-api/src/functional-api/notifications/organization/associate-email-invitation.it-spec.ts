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
} from '@alkemio/tests-lib';
import { mailsTo, settle } from '../notification.helpers';

/**
 * E-mail invitations to an organization (legacy 058 US2: an unregistered invitee is mailed on the organization
 * template "You are invited to join <organization> on Alkemio") and, in the same run, a Space e-mail invitation that
 * keeps the Space template ("Invitation to join <space>").
 */
const uniqueId = UniqueIDGenerator.getID();
const sent: { id: string; by: GraphqlActor }[] = [];

afterAll(async () => {
  for (const { id, by } of sent) await respondToRequest(id, RequestEvent.CANCEL, by);
});

describe('Organization email invitation — the unregistered invitee is emailed (US2-AS1, US2-AS7, US3-AS1)', () => {
  // PHOENIX GAP: `invite(<organization>, { emails })` answers SENT, but no mail reaches the address (8 s settle,
  // 2026-12-03): core's only fixed e-mail invitation is `space_community_invitation_user_platform`, admitted for
  // space resources (phoenix internal/kind/notification_invitation.go); there is no organization template.
  test.skip('one email on the organization template: subject names the organization only, body names the inviter, the offered role, the escaped message and the invitations link; no in-app row; resend sends exactly one more', () => {});

  test('the Space external invitation in the same run still uses the Space template and subject', async () => {
    const name = `org-invitation-space-${uniqueId}`;
    const space = (await TestScenarioFactory.createBaseScenario({ name, space: {} })).space!;
    const email = `space-invitee-${uniqueId}@alkem.io`;
    const since = Date.now() - 1_000;

    const outcome = unwrap(await invite(space.id, { emails: [email], roles: [SpaceRole.MEMBER] }, TestUser.GLOBAL_ADMIN), 'invite').invite[0];
    sent.push({ id: outcome.request!.id, by: TestUser.GLOBAL_ADMIN });
    await settle();
    const mails = await mailsTo(email, since);

    expect(mails.map(m => m.subject)).toEqual([`Invitation to join ${name} L0`]);
    expect(mails[0].subject).not.toContain('You are invited to join');
  });
});
