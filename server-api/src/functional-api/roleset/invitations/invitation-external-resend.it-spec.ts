/**
 * Resending a space email invitation (roleset knowledge; FC-N4 signed CHANGED: a refused resend does not consume the
 * recipient's 300-second cooldown).
 *
 * Phoenix: `resendInvitation(id)` on a pending email invitation, gated on INVITE on the space; one mail per resend;
 * the per-recipient cooldown refuses an immediate second resend. Mail is read from Swarmail by recipient after a mark.
 * Errors are generic codes. Addresses are run-unique.
 */
import { PhoenixErrorCode, RequestState, TestUser, UniqueIDGenerator, waitForMails, markMailbox } from '@alkemio/tests-lib';
import { TestScenarioFactory, type OrganizationWithSpaceModel } from '@alkemio/tests-lib/legacy/scenario';
import { getCommunityApplicationsInvitations, getErrorCode } from '../roleset.request.params';
import { deleteExternalInvitation, inviteForEntryRoleOnRoleSet, resendPlatformInvitation } from './invitation.request.params';
import { mailsToAfter, mailSummary } from './platform-invitation.helpers';
import { registerVerifiedUser } from '@functional-api/contributor-management/user/user.request.params';

const message = 'Hello, feel free to join our community!';
let baseScenario: OrganizationWithSpaceModel;
let otherScenario: OrganizationWithSpaceModel;

/** Phoenix's refusal for a resend inside the recipient's cooldown. */
const THROTTLED_CODE = 'INVITATION_RESEND_TOO_SOON';
const REFUSAL_CODES = [THROTTLED_CODE];

const invitationRecord = async (id: string) =>
  (await getCommunityApplicationsInvitations(baseScenario.space.id)).data?.lookup.roleSet.platformInvitations.find(p => p.id === id);

/** Invites a fresh address on the space and waits for its invitation mail, so later counts start settled. */
const inviteNewAddress = async (label: string) => {
  const email = `${label}-${UniqueIDGenerator.getID()}@alkem.io`;
  const since = await markMailbox();
  const res = await inviteForEntryRoleOnRoleSet(baseScenario.space.id, [], [email], message, [], TestUser.GLOBAL_ADMIN);
  const platformInvitationId = res.data?.invite[0].request?.id ?? '';
  expect(platformInvitationId.length).toEqual(36);
  await waitForMails({ to: email, since });
  return { email, platformInvitationId };
};

beforeAll(async () => {
  baseScenario = await TestScenarioFactory.createBaseScenario({
    name: 'invitation-external-resend',
    space: { community: { admins: [TestUser.SPACE_ADMIN], members: [TestUser.SPACE_MEMBER, TestUser.SPACE_ADMIN] } },
  });
  otherScenario = await TestScenarioFactory.createBaseScenario({
    name: 'invitation-external-resend-other',
    space: { community: { admins: [TestUser.SUBSPACE_ADMIN], members: [TestUser.SUBSPACE_ADMIN] } },
  });
});

describe('Resend a Space email invitation', () => {
  test('US3-AS2/AS3: a Space admin resends once (one mail, record unchanged); an immediate second resend is throttled and sends nothing', async () => {
    const { email, platformInvitationId } = await inviteNewAddress('resend');
    const before = await invitationRecord(platformInvitationId);

    let throttled: string | undefined;
    const mails = await mailsToAfter(
      async () => {
        const res = await resendPlatformInvitation(platformInvitationId, TestUser.SPACE_ADMIN);
        expect(res.error, JSON.stringify(res.error)).toBeUndefined();
        expect(res.data?.resendInvitation.id).toEqual(platformInvitationId);
        throttled = getErrorCode(await resendPlatformInvitation(platformInvitationId, TestUser.SPACE_ADMIN));
      },
      email,
      1
    );

    expect(throttled, 'the immediate second resend is refused').toBeDefined();
    expect(REFUSAL_CODES).toContain(throttled);
    expect(mails, mailSummary(mails)).toHaveLength(1);
    expect(mails[0].subject).toContain(baseScenario.space.about.profile.displayName);
    expect(await invitationRecord(platformInvitationId)).toEqual(before);
  });

  test('US3-AS5: a plain Space member cannot resend — authorization error, no mail', async () => {
    const { email, platformInvitationId } = await inviteNewAddress('member');

    const mails = await mailsToAfter(
      async () => {
        const res = await resendPlatformInvitation(platformInvitationId, TestUser.SPACE_MEMBER);
        expect([PhoenixErrorCode.FORBIDDEN, PhoenixErrorCode.NOT_FOUND]).toContain(getErrorCode(res));
      },
      email,
      0
    );
    expect(mails, mailSummary(mails)).toHaveLength(0);
  });

  test('US3-AS3: the cooldown belongs to the address on the role set — revoke and re-invite, then an immediate resend, is still throttled', async () => {
    const { email, platformInvitationId } = await inviteNewAddress('reinvite');
    let throttled: string | undefined;
    const mails = await mailsToAfter(
      async () => {
        expect((await resendPlatformInvitation(platformInvitationId, TestUser.SPACE_ADMIN)).error).toBeUndefined();
        expect((await deleteExternalInvitation(platformInvitationId, TestUser.SPACE_ADMIN)).error).toBeUndefined();
        const reinvited = await inviteForEntryRoleOnRoleSet(baseScenario.space.id, [], [email], message, [], TestUser.SPACE_ADMIN);
        const newId = reinvited.data?.invite[0].request?.id ?? '';
        expect(newId.length).toEqual(36);
        expect(newId).not.toEqual(platformInvitationId);
        throttled = getErrorCode(await resendPlatformInvitation(newId, TestUser.SPACE_ADMIN));
      },
      email,
      1
    );

    expect(REFUSAL_CODES).toContain(throttled);
    // The throttled resend sends nothing: the address gets the re-invitation's own mail (pinned by the next case)
    // and, only when it went out before the revoke, the first resend's mail (Phoenix drops a mail whose invitation
    // is no longer open when it is sent) — never a third.
    expect(mails.length, mailSummary(mails)).toBeGreaterThanOrEqual(1);
    expect(mails.length, mailSummary(mails)).toBeLessThanOrEqual(2);
  });

  // Phoenix checks that an invitation is still open at the moment its mail goes out, so a resend that is revoked
  // before it was delivered is dropped (the old platform sent it at the moment of the request). The resend is
  // therefore waited for before the revoke, and the new invitation's mail is counted on its own, from a mark taken
  // after the resend's mail arrived: only the re-invitation can put a mail in that second window.
  test('US3-AS3: a re-invitation after a revoke mails the address its new invitation', async () => {
    const { email, platformInvitationId } = await inviteNewAddress('reinvite-mail');
    const resent = await mailsToAfter(
      async () => {
        expect((await resendPlatformInvitation(platformInvitationId, TestUser.SPACE_ADMIN)).error).toBeUndefined();
      },
      email,
      1
    );
    expect(resent, mailSummary(resent)).toHaveLength(1);

    let newId = '';
    const reinvitedMails = await mailsToAfter(
      async () => {
        expect((await deleteExternalInvitation(platformInvitationId, TestUser.SPACE_ADMIN)).error).toBeUndefined();
        const reinvited = await inviteForEntryRoleOnRoleSet(baseScenario.space.id, [], [email], message, [], TestUser.SPACE_ADMIN);
        expect(reinvited.error, JSON.stringify(reinvited.error)).toBeUndefined();
        newId = reinvited.data?.invite[0].request?.id ?? '';
      },
      email,
      1
    );

    expect(newId.length).toEqual(36);
    expect(newId).not.toEqual(platformInvitationId);
    expect(reinvitedMails, mailSummary(reinvitedMails)).toHaveLength(1);
    expect(reinvitedMails[0].subject).toContain(baseScenario.space.about.profile.displayName);
  });

  test('US3-AS5: an admin of a different space — invite privilege on another role set only — cannot resend this one: authorization error, no mail', async () => {
    const { email, platformInvitationId } = await inviteNewAddress('otheradmin');
    const own = await inviteForEntryRoleOnRoleSet(
      otherScenario.space.id,
      [],
      [`own-${UniqueIDGenerator.getID()}@alkem.io`],
      message,
      [],
      TestUser.SUBSPACE_ADMIN
    );
    expect(own.error, 'the other admin may invite on their own space').toBeUndefined();

    const mails = await mailsToAfter(
      async () => {
        const res = await resendPlatformInvitation(platformInvitationId, TestUser.SUBSPACE_ADMIN);
        expect([PhoenixErrorCode.FORBIDDEN, PhoenixErrorCode.NOT_FOUND]).toContain(getErrorCode(res));
      },
      email,
      0
    );
    expect(mails, mailSummary(mails)).toHaveLength(0);
  });

  test('US3-AS5: an anonymous caller cannot resend — authorization error, no mail', async () => {
    const { email, platformInvitationId } = await inviteNewAddress('anon');

    const mails = await mailsToAfter(
      async () => {
        const res = await resendPlatformInvitation(platformInvitationId, 'anonymous');
        expect(res.error).toBeDefined();
        expect([PhoenixErrorCode.FORBIDDEN, PhoenixErrorCode.NOT_FOUND, PhoenixErrorCode.UNAUTHENTICATED]).toContain(getErrorCode(res));
      },
      email,
      0
    );
    expect(mails, mailSummary(mails)).toHaveLength(0);
  });

  test('US3-AS4: once the address has registered the invitation is consumed — resend is refused (not throttled) and sends nothing', async () => {
    const { email, platformInvitationId } = await inviteNewAddress('consumed');
    await registerVerifiedUser(email, 'fn', 'ln');
    // core captures the identity asynchronously; the email invitation closes once it has
    await expect.poll(async () => (await invitationRecord(platformInvitationId))?.state, { timeout: 15_000 }).not.toEqual(RequestState.Invited);

    const mails = await mailsToAfter(
      async () => {
        const res = await resendPlatformInvitation(platformInvitationId, TestUser.SPACE_ADMIN);
        expect(res.error, 'a consumed invitation cannot be resent').toBeDefined();
        expect(getErrorCode(res)).not.toEqual(THROTTLED_CODE);
      },
      email,
      0
    );
    expect(mails.filter(m => m.subject.includes(baseScenario.space.about.profile.displayName)), mailSummary(mails)).toHaveLength(0);
  });
});
