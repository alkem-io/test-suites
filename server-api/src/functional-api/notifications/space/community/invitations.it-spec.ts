/**
 * A user who is invited to a space is told once (notifications knowledge NTF-34; legacy invitations.it-spec.ts,
 * mail "Invitation to join <space>"). The invitation concerns one named person, so it reaches them whether or not
 * they are a member of anything (NTF-14); a person who switched the row off gets nothing (NTF-06).
 *
 * Phoenix: purpose `invitation_received`, produced by `invite(space, { actors })`. The in-app row names the space,
 * the invitee and the request; the e-mail is asserted in a case of its own (see _support/observed.ts).
 *
 * The world is one PUBLIC top-level space with a subspace and a sub-subspace, all with their own admin. The space is
 * PUBLIC because of the PHOENIX DEFECT pinned at the end: on a space that is not PUBLIC the invitee is told nothing.
 *
 * Six legacy cases depend on a subspace admin inviting into the PARENT community (legacy setting
 * `allowSubspaceAdminsToInviteMembers`, Phoenix `subspace_invites`). That right does not work on Phoenix — PHOENIX
 * DEFECT RS-32 / RS-07, pinned in roleset/invitations/invitation-subspace-admin.it-spec.ts — so those cases are kept
 * with their bodies and skipped: without the right, their positives cannot happen and their negatives have no control.
 */
import { invite, RequestEvent, respondToRequest, TestUser, TestUserManager, updateSpaceSettings, type GraphqlActor } from '@alkemio/tests-lib';
import { newSpace, seat, type SpaceRef } from '../../../journey/conversion/move.support';
import { setPrefs } from '../../notification.helpers';
import { mailsLike, mark, named, rowsAbout, toldByMail, toldInApp, type Mark, type Named } from '../../_support/observed';

const ADMIN = TestUser.GLOBAL_ADMIN;
const PURPOSE = 'invitation_received';
const subjectFor = (space: SpaceRef) => `Invitation to join ${space.displayName}`;

let l0: SpaceRef;
let l1: SpaceRef;
let l2: SpaceRef;
let l0Admin: Named;
let l1Admin: Named;
let l2Admin: Named;
const open: { id: string; by: GraphqlActor }[] = [];

type Sent = { outcome: string; requestId?: string; since: Mark };

/** Invites `invitee` as member; the invitation is withdrawn after the file. */
const inviteUser = async (space: SpaceRef, invitee: Named, by: Named): Promise<Sent> => {
  const since = mark();
  const res = await invite(space.id, { actors: [invitee.id], roles: ['member'], message: 'welcome' }, by.actor);
  expect(res.error, JSON.stringify(res.error)).toBeUndefined();
  const outcome = res.data!.invite[0];
  if (outcome.request) open.push({ id: outcome.request.id, by: by.actor });
  return { outcome: outcome.outcome as string, requestId: outcome.request?.id, since };
};

beforeAll(async () => {
  const account = (await TestUserManager.user(ADMIN)).accountId;
  l0 = await newSpace({ account }, 'PUBLIC');
  l1 = await newSpace({ parent: l0.id });
  l2 = await newSpace({ parent: l1.id });
  [l0Admin, l1Admin, l2Admin] = await Promise.all(['Rootadmin', 'Subadmin', 'Subsubadmin'].map(named));
  await seat(l0Admin, [l0], ['admin']);
  await seat(l1Admin, [l0, l1], ['admin']);
  await seat(l2Admin, [l0, l1, l2], ['admin']);
  for (const space of [l0, l1]) {
    expect((await updateSpaceSettings(space.id, { subspace_invites: true }, ADMIN)).error).toBeUndefined();
  }
});

afterAll(async () => {
  for (const { id, by } of open) await respondToRequest(id, RequestEvent.CANCEL, by);
});

describe('Notifications - invitations', () => {
  describe('a user who is in no space is invited to the top-level space by its admin', () => {
    let invitee: Named;
    let sent: Sent;

    beforeAll(async () => {
      invitee = await named('Outsider');
      sent = await inviteUser(l0, invitee, l0Admin);
    });

    test('non space user receive invitation for SPACE community from space admin', async () => {
      expect(sent.outcome).toBe('SENT');
      const rows = await toldInApp(invitee, sent.since, PURPOSE, [l0.id, invitee.id, sent.requestId!]);
      expect(rows).toHaveLength(1);
      // NTF-15: the admin who invited is not told about their own invitation.
      expect(await rowsAbout(l0Admin, sent.since, PURPOSE, l0.id)).toEqual([]);
    });

    test('non space user receive invitation for SPACE community from space admin — the e-mail', async () => {
      const mails = await toldByMail(invitee, sent.since, subjectFor(l0));
      expect(mails).toHaveLength(1);
      expect(mails[0].links.some(l => l.endsWith('/home?dialog=invitations'))).toBe(true);
      expect(await mailsLike(l0Admin, sent.since, subjectFor(l0))).toEqual([]);
    });
  });

  describe('a member of the top-level space is invited to the subspace by the subspace admin', () => {
    let invitee: Named;
    let sent: Sent;

    beforeAll(async () => {
      invitee = await named('Rootmember');
      await seat(invitee, [l0]);
      sent = await inviteUser(l1, invitee, l1Admin);
    });

    test('told once in-app, about the subspace and not about its parent', async () => {
      expect(sent.outcome).toBe('SENT');
      expect(await toldInApp(invitee, sent.since, PURPOSE, [l1.id, invitee.id, sent.requestId!])).toHaveLength(1);
      expect(await rowsAbout(invitee, sent.since, PURPOSE, l0.id)).toEqual([]);
    });

    test('one e-mail, naming the subspace', async () => {
      expect(await toldByMail(invitee, sent.since, subjectFor(l1))).toHaveLength(1);
    });
  });

  describe('a member of the subspace is invited to the sub-subspace by its admin', () => {
    let invitee: Named;
    let sent: Sent;

    beforeAll(async () => {
      invitee = await named('Submember');
      await seat(invitee, [l0, l1]);
      sent = await inviteUser(l2, invitee, l2Admin);
    });

    test('told once in-app, about the sub-subspace', async () => {
      expect(sent.outcome).toBe('SENT');
      expect(await toldInApp(invitee, sent.since, PURPOSE, [l2.id, invitee.id, sent.requestId!])).toHaveLength(1);
    });

    test('one e-mail, naming the sub-subspace', async () => {
      expect(await toldByMail(invitee, sent.since, subjectFor(l2))).toHaveLength(1);
    });
  });

  // NTF-06. The control is a second invitee with the row left on, invited after the muted one by the same admin:
  // once the control has been told, the muted invitee would have been.
  describe('an invitee who switched the invitation row off', () => {
    let muted: Named;
    let control: Named;
    let sentMuted: Sent;
    let sentControl: Sent;

    beforeAll(async () => {
      [muted, control] = await Promise.all(['Muted', 'Unmuted'].map(named));
      expect((await setPrefs(muted, { [PURPOSE]: { email: false, inapp: false, push: false } })).error).toBeUndefined();
      sentMuted = await inviteUser(l0, muted, l0Admin);
      sentControl = await inviteUser(l0, control, l0Admin);
    });

    test("non space user doesn't receive invitation for SPACE community from space admin", async () => {
      expect(sentMuted.outcome).toBe('SENT');
      await toldInApp(control, sentControl.since, PURPOSE, [l0.id, control.id]);
      expect(await rowsAbout(muted, sentMuted.since, PURPOSE, l0.id)).toEqual([]);
    });

    test("non space user doesn't receive invitation for SPACE community from space admin — the e-mail", async () => {
      await toldByMail(control, sentControl.since, subjectFor(l0));
      expect(await mailsLike(muted, sentMuted.since, subjectFor(l0))).toEqual([]);
    });
  });

  // ---- PHOENIX DEFECT RS-32 / RS-07 (seen 2026-12-08 on develop 78226a9): with `subspace_invites` on, the admin of
  // a subspace still cannot invite into the parent community — `invite` answers PARENT_NOT_AUTHORIZED for somebody
  // who is not in the parent, and FORBIDDEN for an invitation into the parent itself (also for the sub-subspace admin
  // inviting into the subspace). The six cases below need that right.

  test.skip('non space user receive invitation for SPACE community from subspace admin', async () => {
    const invitee = await named('Outsider');
    const sent = await inviteUser(l0, invitee, l1Admin);

    expect(sent.outcome).toBe('SENT');
    expect(await toldInApp(invitee, sent.since, PURPOSE, [l0.id, invitee.id])).toHaveLength(1);
    expect(await toldByMail(invitee, sent.since, subjectFor(l0))).toHaveLength(1);
  });

  test.skip('non space user receive invitation for CHALLENGE community from subspace admin', async () => {
    const invitee = await named('Outsider');
    const sent = await inviteUser(l1, invitee, l1Admin);

    expect(sent.outcome).toBe('SENT');
    expect(await toldInApp(invitee, sent.since, PURPOSE, [l1.id, invitee.id])).toHaveLength(1);
    expect(await toldByMail(invitee, sent.since, subjectFor(l1))).toHaveLength(1);
  });

  // Legacy: the sub-subspace admin (a plain member of the subspace) may invite a member of the top-level space into
  // the subspace, and is refused for somebody who would first have to be let into the top-level space.
  test.skip('space member receive invitation for CHALLENGE community from subsubspace admin', async () => {
    const invitee = await named('Rootmember');
    await seat(invitee, [l0]);
    const sent = await inviteUser(l1, invitee, l2Admin);

    expect(sent.outcome).toBe('SENT');
    expect(await toldInApp(invitee, sent.since, PURPOSE, [l1.id, invitee.id])).toHaveLength(1);
    expect(await toldByMail(invitee, sent.since, subjectFor(l1))).toHaveLength(1);
  });

  // The control of this negative is the case above (same inviter, same subspace, an invitee who is in the parent);
  // while that one is refused too, a refusal here proves nothing about the rule.
  test.skip("non space user don't receive invitation for CHALLENGE community from subsubspace admin", async () => {
    const invitee = await named('Outsider');
    const control = await named('Rootmember');
    await seat(control, [l0]);

    const sent = await inviteUser(l1, invitee, l2Admin);
    const sentControl = await inviteUser(l1, control, l2Admin);

    expect(sentControl.outcome).toBe('SENT');
    expect(sent.outcome).toBe('PARENT_NOT_AUTHORIZED');
    await toldInApp(control, sentControl.since, PURPOSE, [l1.id, control.id]);
    expect(await rowsAbout(invitee, sent.since, PURPOSE, l1.id)).toEqual([]);
  });

  test.skip('non space user receive invitation for OPPORTUNITY community from subsubspace admin', async () => {
    const invitee = await named('Outsider');
    const sent = await inviteUser(l2, invitee, l2Admin);

    expect(sent.outcome).toBe('SENT');
    expect(await toldInApp(invitee, sent.since, PURPOSE, [l2.id, invitee.id])).toHaveLength(1);
    expect(await toldByMail(invitee, sent.since, subjectFor(l2))).toHaveLength(1);
  });

  // With the setting off the subspace admin's invitation of an outsider is refused and nobody is told; with it on
  // (the control) the invitation is sent. The control is the RS-32 defect, so the negative is not proven either.
  test.skip("non space user doesn't receive invitation for CHALLENGE community from subspace admin, flag disabled", async () => {
    const control = await named('Outsider');
    const sentControl = await inviteUser(l1, control, l1Admin);
    expect(sentControl.outcome).toBe('SENT');
    await toldInApp(control, sentControl.since, PURPOSE, [l1.id, control.id]);

    expect((await updateSpaceSettings(l0.id, { subspace_invites: false }, ADMIN)).error).toBeUndefined();
    try {
      const invitee = await named('Outsider');
      const sent = await inviteUser(l1, invitee, l1Admin);
      expect(sent.outcome).toBe('PARENT_NOT_AUTHORIZED');
      expect(await rowsAbout(invitee, sent.since, PURPOSE, l1.id)).toEqual([]);
    } finally {
      await updateSpaceSettings(l0.id, { subspace_invites: true }, ADMIN);
    }
  });
});

// Reported fixed by server-go #13 (CTO verdicts, 2026-12-11): the skip is off since that date. What was seen before:
// PHOENIX DEFECT (seen 2026-12-08 on develop 78226a9): a user invited to a top-level space that is not PUBLIC is
// told nothing — no in-app row, no e-mail, no push (no row in the server's delivery table either) — while the same
// invitation to a PUBLIC space is delivered (the cases above). NTF-34 / NTF-14: the invitee is told whatever the
// space's visibility; an invitation is the only way into a space one cannot see. Legacy ran these cases on a
// private space.
describe('Notifications - invitations (a space that is not public)', () => {
  test('non space user receive invitation for a non-public SPACE community from space admin', async () => {
    const account = (await TestUserManager.user(ADMIN)).accountId;
    const closed = await newSpace({ account });
    const admin = await named('Closedadmin');
    await seat(admin, [closed], ['admin']);
    const invitee = await named('Outsider');

    const sent = await inviteUser(closed, invitee, admin);

    expect(sent.outcome).toBe('SENT');
    expect(await toldInApp(invitee, sent.since, PURPOSE, [closed.id, invitee.id])).toHaveLength(1);
    expect(await toldByMail(invitee, sent.since, subjectFor(closed))).toHaveLength(1);
  });
});
