import {
  invite,
  RequestEvent,
  resendInvitation,
  respondToRequest,
  SpaceRole,
  TestScenarioFactory,
  TestUser,
  UniqueIDGenerator,
  unwrap,
  type GraphqlActor,
} from '@alkemio/tests-lib';
import { newOrganization } from '../../roleset/_support/organizations';
import { mailsTo, mailText, settle } from '../notification.helpers';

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
  // Reported fixed by server-go #26 (CTO verdicts, 2026-12-11): the skip is off since that date. What was seen before:
  // PHOENIX GAP (seen 2026-12-08 on develop 78226a9): `invite(<organization>, { emails })` answers SENT and the
  // request is listed, but nothing is sent: the server's delivery table gets no row for the invitation or for its
  // resend, and no mail reaches the address. Core's only fixed e-mail invitation is
  // `space_community_invitation_user_platform`, admitted for space resources
  // (phoenix internal/kind/notification_invitation.go); there is no organization template. The rule (legacy 058 US2;
  // NTF-67): the address gets one mail on the organization template, and a resend sends exactly one more. The Space
  // e-mail invitation below is the control that mail to an unregistered address flows.
  // The invitation is cancelled in afterAll and the organization is never deleted (an open e-mail invitation on a
  // deleted organization stalls the invitation queue).
  // Wording (QA lead, 2026-12-14: the tests keep the OLD platform's wording). The old template is alkem-io/notifications
  // develop 18a7226 service/src/email-templates/user.organization.associate.invitation.platform.received.js: subject
  // "You are invited to join <organisation> on Alkemio", body "<inviter> has invited you to join <organisation> on
  // Alkemio as <role>.", the message, and a "Sign up to respond" button to the invitations page. The case was skipped
  // from 2026-12-11 while server-go sent "Invitation to associate with <organisation>"; on develop 3f4861a (after
  // server-go #113, "Restore legacy notification email and push copy") it sends the old wording, so it runs.
  test('one email on the organization template: subject names the organization only, body names the inviter, the offered role, the escaped message and the invitations link; no in-app row; resend sends exactly one more', async () => {
    const org = await newOrganization();
    const email = `org-invitee-${uniqueId}@alkem.io`;
    const message = `Join <us> & "them" ${uniqueId}`;
    const subject = `You are invited to join ${org.name} on Alkemio`;
    const since = Date.now() - 1_000;

    const outcome = unwrap(await invite(org.id, { emails: [email], roles: ['associate'], message }, org.admin.actor), 'invite').invite[0];
    expect(outcome.outcome).toBe('SENT');
    sent.push({ id: outcome.request!.id, by: org.admin.actor });

    await expect.poll(async () => (await mailsTo(email, since)).map(m => m.subject), { timeout: 90_000, interval: 2_000 }).toEqual([subject]);
    const mail = (await mailsTo(email, since))[0];
    const text = mailText(mail);
    expect(text).toContain(`has invited you to join ${org.name} on Alkemio as`);
    expect(text).toContain('associate');
    expect(text).toContain('Join &lt;us&gt; &amp;');
    expect(text).not.toContain('Join <us>');
    // The call to action is the platform's invitations entry point: the old template's "Sign up to respond" button
    // links to it (`href="{{invitationsURL}}"`), so it is read from the mail's links, not from its text.
    expect(text).toContain('Sign up to respond');
    expect(mail.links.some(l => /\/home\?dialog=invitations$/.test(l)), JSON.stringify(mail.links)).toBe(true);

    expect((await resendInvitation(outcome.request!.id, org.admin.actor)).error).toBeUndefined();
    await expect.poll(async () => (await mailsTo(email, since, subject)).length, { timeout: 90_000, interval: 2_000 }).toBe(2);
  });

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
