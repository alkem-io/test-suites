/**
 * A user's answer to a space invitation is told to the admins of that space (notifications knowledge NTF-32; legacy
 * notifications#356, cases UO-1 … UO-3).
 *
 * The rule: when an invitation is accepted or declined, every admin of that space except the person who answered is
 * told the outcome, by e-mail, in-app and push. No "joined" notification is sent for that space — the outcome takes
 * its place, so a co-admin is told exactly once. The invitee who accepted is welcomed (NTF-31). Parent spaces joined
 * on the way in still get the ordinary "joined".
 *
 * PRODUCT RULING P17 (confirmed 2026-12-14): the new member always gets the welcome, "both when their application is
 * accepted and when they accept an invitation"; nobody is told about their own action; the admins are told.
 *
 * Phoenix purposes: `space_admin_community_invitation_response` (the outcome; the word "accepted" / "declined" is in
 * the e-mail subject, the in-app row names the space, the invitee and the request), `member_joined` (the ordinary
 * "joined"), `user_membership_space_community_joined` (the welcome).
 *
 * Every space has two admins besides the platform admin who created it, so "every admin" is more than the inviter.
 */
import { invite, RequestEvent, respondToRequest, TestUser, TestUserManager } from '@alkemio/tests-lib';
import { newSpace, seat, type SpaceRef } from '../../../journey/conversion/move.support';
import { mailsLike, mark, named, rowsAbout, toldByMail, toldByMailLike, toldInApp, type Mark, type Named } from '../../_support/observed';

const ADMIN = TestUser.GLOBAL_ADMIN;
const OUTCOME = 'space_admin_community_invitation_response';
const JOINED = 'member_joined';
const WELCOME = 'user_membership_space_community_joined';

const outcomeSubject = (who: Named, verb: 'accepted' | 'declined', space: SpaceRef) => `${who.displayName} ${verb} the invitation to ${space.displayName}`;
const welcomeSubject = (space: SpaceRef) => `${space.displayName} - Welcome to the Community!`;
/** Legacy subject: user "<name>" joined <space>. */
const joinedFragments = (who: Named, space: SpaceRef) => [who.displayName, `joined ${space.displayName}`];

/** `by` invites `invitee` as member, the invitee answers; returns the mark taken just before the answer. */
const inviteAndAnswer = async (space: SpaceRef, invitee: Named, by: Named, event: string): Promise<{ since: Mark; requestId: string }> => {
  const sent = await invite(space.id, { actors: [invitee.id], roles: ['member'] }, by.actor);
  expect(sent.error, JSON.stringify(sent.error)).toBeUndefined();
  expect(sent.data!.invite[0].outcome).toBe('SENT');
  const requestId = sent.data!.invite[0].request!.id;
  const since = mark();
  expect((await respondToRequest(requestId, event, invitee.actor)).error).toBeUndefined();
  return { since, requestId };
};

describe('User Space invitations — the invitee is the actor (notifications#356)', () => {
  let space: SpaceRef;
  let inviter: Named;
  let coAdmin: Named;

  beforeAll(async () => {
    space = await newSpace({ account: (await TestUserManager.user(ADMIN)).accountId });
    [inviter, coAdmin] = await Promise.all(['Inviter', 'Coadmin'].map(named));
    await seat(inviter, [space], ['admin']);
    await seat(coAdmin, [space], ['admin']);
  });

  describe('UO-1 — user accepts an L0 invitation', () => {
    let invitee: Named;
    let since: Mark;
    let requestId: string;

    beforeAll(async () => {
      invitee = await named('Accepter');
      ({ since, requestId } = await inviteAndAnswer(space, invitee, inviter, RequestEvent.ACCEPT));
    });

    test('UO-1 — user accepts an L0 invitation: every Space admin hears "accepted", nobody hears "joined", the invitee is welcomed', async () => {
      for (const admin of [inviter, coAdmin]) {
        expect(await toldInApp(admin, since, OUTCOME, [space.id, invitee.id, requestId]), admin.firstName).toHaveLength(1);
      }
      expect(await toldInApp(invitee, since, WELCOME, [space.id, invitee.id])).toHaveLength(1);
      // The outcome replaces the ordinary "joined" for this space, and the person who answered is not told the outcome.
      for (const admin of [inviter, coAdmin]) expect(await rowsAbout(admin, since, JOINED, space.id, invitee.id), admin.firstName).toEqual([]);
      expect(await rowsAbout(invitee, since, OUTCOME, space.id)).toEqual([]);
    });

    test('UO-1 — the e-mails: "accepted" to every Space admin, the welcome to the invitee, no "joined"', async () => {
      for (const admin of [inviter, coAdmin]) {
        expect(await toldByMail(admin, since, outcomeSubject(invitee, 'accepted', space)), admin.firstName).toHaveLength(1);
      }
      expect(await toldByMail(invitee, since, welcomeSubject(space))).toHaveLength(1);
      for (const admin of [inviter, coAdmin]) expect(await mailsLike(admin, since, ...joinedFragments(invitee, space)), admin.firstName).toEqual([]);
      expect(await mailsLike(invitee, since, 'the invitation to')).toEqual([]);
    });
  });

  describe('UO-2 — user declines an L0 invitation', () => {
    let invitee: Named;
    let since: Mark;
    let requestId: string;

    beforeAll(async () => {
      invitee = await named('Decliner');
      ({ since, requestId } = await inviteAndAnswer(space, invitee, inviter, RequestEvent.REJECT));
    });

    test('UO-2 — user declines an L0 invitation: every Space admin hears "declined"', async () => {
      for (const admin of [inviter, coAdmin]) {
        expect(await toldInApp(admin, since, OUTCOME, [space.id, invitee.id, requestId]), admin.firstName).toHaveLength(1);
      }
      // Nobody joined: no welcome, no "joined", and the person who answered is not told the outcome.
      expect(await rowsAbout(invitee, since, WELCOME, space.id)).toEqual([]);
      expect(await rowsAbout(invitee, since, OUTCOME, space.id)).toEqual([]);
      for (const admin of [inviter, coAdmin]) expect(await rowsAbout(admin, since, JOINED, space.id, invitee.id), admin.firstName).toEqual([]);
    });

    test('UO-2 — the e-mails: "declined" to every Space admin, nothing to the invitee', async () => {
      for (const admin of [inviter, coAdmin]) {
        expect(await toldByMail(admin, since, outcomeSubject(invitee, 'declined', space)), admin.firstName).toHaveLength(1);
        expect(await mailsLike(admin, since, invitee.displayName, 'accepted'), admin.firstName).toEqual([]);
      }
      expect(await mailsLike(invitee, since, space.displayName)).toEqual([]);
    });
  });

  // Legacy: the subspace admin invites somebody who is not in the parent; accepting lets them into the parent on the
  // way in. On Phoenix only somebody who may invite into the parent can send that invitation (a subspace admin cannot:
  // PHOENIX DEFECT RS-32, roleset/invitations/invitation-subspace-admin.it-spec.ts), so the inviter here administers
  // both levels; the subspace has an admin of its own, and the parent has `coAdmin`, who is not in the subspace.
  describe('UO-3 — user accepts an L1 invitation and joins the parent on the way in', () => {
    let subspace: SpaceRef;
    let subspaceAdmin: Named;
    let invitee: Named;
    let since: Mark;
    let requestId: string;

    beforeAll(async () => {
      subspace = await newSpace({ parent: space.id });
      subspaceAdmin = await named('Subadmin');
      await seat(subspaceAdmin, [space, subspace], ['admin']);
      await seat(inviter, [space, subspace], ['admin']);
      invitee = await named('Viaparent');
      ({ since, requestId } = await inviteAndAnswer(subspace, invitee, inviter, RequestEvent.ACCEPT));
    });

    test('UO-3 — the L1 admin hears "accepted" (not "joined"); the invitee is welcomed to the subspace and to its parent', async () => {
      expect(await toldInApp(subspaceAdmin, since, OUTCOME, [subspace.id, invitee.id, requestId])).toHaveLength(1);
      expect(await toldInApp(invitee, since, WELCOME, [subspace.id, invitee.id])).toHaveLength(1);
      expect(await toldInApp(invitee, since, WELCOME, [space.id, invitee.id])).toHaveLength(1);
      expect(await rowsAbout(subspaceAdmin, since, JOINED, subspace.id, invitee.id)).toEqual([]);
      // The outcome belongs to the subspace: an admin of the parent only is not told it.
      expect(await rowsAbout(coAdmin, since, OUTCOME, subspace.id, invitee.id)).toEqual([]);
    });

    test('UO-3 — the e-mails: "accepted" to the L1 admin, the subspace welcome to the invitee', async () => {
      expect(await toldByMail(subspaceAdmin, since, outcomeSubject(invitee, 'accepted', subspace))).toHaveLength(1);
      expect(await toldByMail(invitee, since, welcomeSubject(subspace))).toHaveLength(1);
      expect(await mailsLike(subspaceAdmin, since, ...joinedFragments(invitee, subspace))).toEqual([]);
      expect(await mailsLike(coAdmin, since, invitee.displayName, 'the invitation to')).toEqual([]);
    });

    // Reported fixed by server-go #26 (CTO verdicts, 2026-12-11): the skip is off since that date. What was seen before:
    // PHOENIX DEFECT (seen 2026-12-08 on develop 78226a9): the parent joined on the way in notifies none of its
    // admins — no `member_joined` row or e-mail for the parent (the server's delivery table holds only the outcome
    // for the subspace admin and two welcomes for the invitee). NTF-32: "Parent spaces joined on the way in still
    // get the ordinary joined"; without it the parent's admins never learn of their new member.
    test('UO-3 — user accepts an L1 invitation via invitedToParent: the L1 admin hears "accepted" (not "joined"), the L0 ancestor admins hear "joined" as normal', async () => {
      expect(await toldInApp(subspaceAdmin, since, OUTCOME, [subspace.id, invitee.id, requestId])).toHaveLength(1);
      expect(await toldInApp(coAdmin, since, JOINED, [space.id, invitee.id])).toHaveLength(1);
      expect(await toldByMailLike(coAdmin, since, joinedFragments(invitee, space))).toHaveLength(1);
    });
  });

  // Reported fixed by server-go #26 (CTO verdicts, 2026-12-11): the skip is off since that date. What was seen before:
  // PHOENIX DEFECT (seen 2026-12-08 on develop 78226a9): an invitee who is offered the admin role is an admin of the
  // space once they accept, and is then told their own acceptance in-app and by e-mail ("<name> accepted the
  // invitation to <space>", actors [invitee, invitee]) — the person who answered is left out of the push only.
  // NTF-32 / NTF-15: every admin except the person who answered.
  test('an invitee who accepts an invitation that makes them an admin is not told their own acceptance', async () => {
    const invitee = await named('Newadmin');
    const sent = await invite(space.id, { actors: [invitee.id], roles: ['member', 'admin'] }, inviter.actor);
    const requestId = sent.data!.invite[0].request!.id;
    const since = mark();
    expect((await respondToRequest(requestId, RequestEvent.ACCEPT, invitee.actor)).error).toBeUndefined();

    // The co-admin has been told, so the acceptance has been delivered.
    await toldInApp(coAdmin, since, OUTCOME, [space.id, invitee.id, requestId]);
    expect(await rowsAbout(invitee, since, OUTCOME, space.id, invitee.id)).toEqual([]);
    // The same by e-mail: the co-admin has the "accepted" mail, the invitee has none.
    await toldByMail(coAdmin, since, outcomeSubject(invitee, 'accepted', space));
    expect(await mailsLike(invitee, since, 'the invitation to')).toEqual([]);
  });
});
