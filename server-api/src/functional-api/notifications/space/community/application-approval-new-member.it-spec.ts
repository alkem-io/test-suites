/**
 * Approving an application is not an invitation (notifications knowledge NTF-33, NTF-31; legacy ruling R40 /
 * FR-020a(c)): no "application approved" notification exists, so the other admins of the space still get the ordinary
 * "joined" notification — suppressing it, as for an accepted invitation, would leave them told nothing. The new member
 * gets the welcome.
 *
 * Phoenix purposes: `member_joined` (to the admins; e-mail `User "<name>" joined <space>`) and
 * `user_membership_space_community_joined` (the welcome; e-mail "<space> - Welcome to the Community!").
 *
 * PRODUCT RULING P17 (confirmed 2026-12-14): "Nobody is notified about their own action, so the approving admin
 * gets no 'X joined'. The new member always gets 'Welcome to...'. Admins only, not leads." Not chosen: "tell the
 * approver too, as today". Confirmed with two clarifications: the other admins are told, for transparency; the
 * welcome is sent both when an application is approved and when an invitation is accepted (the invitation half is in
 * user-invitation-outcomes.it-spec.ts).
 */
import { apply, readRequests, RequestEvent, respondToRequest, TestUser, TestUserManager, updateSpaceSettings } from '@alkemio/tests-lib';
import { newSpace, seat, type SpaceRef } from '../../../journey/conversion/move.support';
import { mailsLike, mark, named, rowsAbout, toldByMail, toldByMailLike, toldInApp, type Mark, type Named } from '../../_support/observed';

const ADMIN = TestUser.GLOBAL_ADMIN;

describe('Notifications - approving an application (R40)', () => {
  let space: SpaceRef;
  let approver: Named;
  let coAdmin: Named;
  let applicant: Named;
  let lead: Named;
  let since: Mark;

  beforeAll(async () => {
    space = await newSpace({ account: (await TestUserManager.user(ADMIN)).accountId });
    [approver, coAdmin, applicant, lead] = await Promise.all(['Approver', 'Coadmin', 'Applicant', 'Lead'].map(named));
    await seat(approver, [space], ['admin']);
    await seat(coAdmin, [space], ['admin']);
    await seat(lead, [space], ['lead']);
    expect((await updateSpaceSettings(space.id, { membership_policy: 'applications' }, ADMIN)).error).toBeUndefined();

    expect((await apply(space.id, applicant.id, [], applicant.actor)).error).toBeUndefined();
    const application = (await readRequests({ resource: space.id }, ADMIN)).data!.requests.edges.find(e => e.node.actor?.id === applicant.id)!.node;
    since = mark();
    expect((await respondToRequest(application.id, RequestEvent.APPROVE, approver.actor)).error).toBeUndefined();
  });

  test('the admin who did NOT approve is still told; the new member gets their welcome', async () => {
    expect(await toldInApp(coAdmin, since, 'member_joined', [space.id, applicant.id])).toHaveLength(1);
    expect(await toldInApp(applicant, since, 'user_membership_space_community_joined', [space.id, applicant.id])).toHaveLength(1);
    // The approval is not an invitation outcome, and the applicant is not told their own joining as an admin would be.
    expect(await rowsAbout(coAdmin, since, 'space_admin_community_invitation_response', space.id, applicant.id)).toEqual([]);
    expect(await rowsAbout(applicant, since, 'member_joined', space.id, applicant.id)).toEqual([]);
  });

  // Ruling P17: "Admins only, not leads." Runs after the co-admin's row is there (case above), so the lead's would be too.
  test('a lead who is not an admin is not told "joined", in the app or by mail', async () => {
    expect(await toldInApp(coAdmin, since, 'member_joined', [space.id, applicant.id])).toHaveLength(1);
    expect(await rowsAbout(lead, since, 'member_joined', space.id, applicant.id)).toEqual([]);
    expect(await toldByMailLike(coAdmin, since, [applicant.displayName, `joined ${space.displayName}`])).toHaveLength(1);
    expect(await mailsLike(lead, since, applicant.displayName, `joined ${space.displayName}`)).toEqual([]);
  });

  // Ruling P17: "Nobody is notified about their own action, so the approving admin gets no 'X joined'."
  // Reported fixed by server-go #46 (PHX-81) (CTO verdicts, 2026-12-11): the skip is off since that date. What was seen before:
  // PHOENIX DEFECT against the ruling (seen 2026-12-08 on develop 78226a9, and the same on acceptance v0.175.0): the
  // admin who approved gets the "joined" notification about the member they just approved.
  test('the admin who approved is not told "joined" about their own approval', async () => {
    // The co-admin's row proves the notification went out before the approver's absence is read.
    expect(await toldInApp(coAdmin, since, 'member_joined', [space.id, applicant.id])).toHaveLength(1);
    expect(await rowsAbout(approver, since, 'member_joined', space.id, applicant.id)).toEqual([]);
    expect(await mailsLike(approver, since, applicant.displayName, `joined ${space.displayName}`)).toEqual([]);
  });

  test('the e-mails: "joined" to the admin who did not approve, the welcome to the new member', async () => {
    const joined = await toldByMailLike(coAdmin, since, [applicant.displayName, `joined ${space.displayName}`]);
    expect(joined).toHaveLength(1);
    expect(await toldByMail(applicant, since, `${space.displayName} - Welcome to the Community!`)).toHaveLength(1);
  });
});
