/**
 * Approving an application is not an invitation (notifications knowledge NTF-33, NTF-31; legacy ruling R40 /
 * FR-020a(c)): no "application approved" notification exists, so the other admins of the space still get the ordinary
 * "joined" notification — suppressing it, as for an accepted invitation, would leave them told nothing. The new member
 * gets the welcome.
 *
 * Phoenix purposes: `member_joined` (to the admins; e-mail `User "<name>" joined <space>`) and
 * `user_membership_space_community_joined` (the welcome; e-mail "<space> - Welcome to the Community!").
 *
 * Not pinned here, as in the legacy case: whether the admin who approved is told as well (Phoenix tells them too).
 */
import { apply, readRequests, RequestEvent, respondToRequest, TestUser, TestUserManager, updateSpaceSettings } from '@alkemio/tests-lib';
import { newSpace, seat, type SpaceRef } from '../../../journey/conversion/move.support';
import { mark, named, rowsAbout, toldByMail, toldByMailLike, toldInApp, type Mark, type Named } from '../../_support/observed';

const ADMIN = TestUser.GLOBAL_ADMIN;

describe('Notifications - approving an application (R40)', () => {
  let space: SpaceRef;
  let approver: Named;
  let coAdmin: Named;
  let applicant: Named;
  let since: Mark;

  beforeAll(async () => {
    space = await newSpace({ account: (await TestUserManager.user(ADMIN)).accountId });
    [approver, coAdmin, applicant] = await Promise.all(['Approver', 'Coadmin', 'Applicant'].map(named));
    await seat(approver, [space], ['admin']);
    await seat(coAdmin, [space], ['admin']);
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

  test('the e-mails: "joined" to the admin who did not approve, the welcome to the new member', async () => {
    const joined = await toldByMailLike(coAdmin, since, [applicant.displayName, `joined ${space.displayName}`]);
    expect(joined).toHaveLength(1);
    expect(await toldByMail(applicant, since, `${space.displayName} - Welcome to the Community!`)).toHaveLength(1);
  });
});
