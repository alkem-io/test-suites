/**
 * Inviting an organisation to a space notifies its admins; the space admins learn the outcome (notifications
 * knowledge NTF-38, NTF-39, NTF-32, NTF-13; legacy 061 US2 / US4, rulings R3, R17b, R33, R37).
 *
 * The rules:
 *  - invited: each ADMIN of the organisation gets an e-mail, an in-app notification and a push with the inviter, the
 *    space, the role and the message. An owner who is not an admin, a plain associate and the space admin get nothing.
 *    With no admin at all, one e-mail goes to platform support instead; a single admin who switched the row off gets
 *    nothing and support is not told.
 *  - answered: every admin of the space is told the outcome (never the generic "joined"); when the organisation
 *    joined, its OTHER admins are told it is now a member — never the admin who accepted.
 *
 * Phoenix purposes: `organization_invited_to_space` (the invitation, and — for the organisation's other admins — the
 * "has joined" after an acceptance; told apart by when the row was written) and
 * `space_admin_community_invitation_response` (the outcome for the space admins).
 *
 * Phoenix differs from the legacy fixture in one point: an organisation admin is always an associate (`setRoles` with
 * `admin` alone answers VALIDATION), so the legacy "ADMIN who is not an associate" recipient cannot exist; the second
 * admin here is an associate too.
 *
 * The space is PUBLIC because of the PHOENIX DEFECT pinned at the end: for a top-level space that is not PUBLIC the
 * organisation's admins are told neither the invitation nor the joining.
 */
import { invite, parkActor, ParkMode, RequestEvent, respondToRequest, setRoles, TestUser, TestUserManager, type GraphqlActor } from '@alkemio/tests-lib';
import { type Person } from '../../../_support/platform-users';
import { newSpace, seat, type SpaceRef } from '../../../journey/conversion/move.support';
import { newOrganization, personIn, type Org } from '../../../roleset/_support/organizations';
import { mailText, setPrefs } from '../../notification.helpers';
import { eventually, MAIL_WAIT_MS, mailsBySubject, mailsLike, mailsWith, mark, named, rowsAbout, toldByMail, toldInApp, type Mark, type Named } from '../../_support/observed';

const ADMIN = TestUser.GLOBAL_ADMIN;
const INVITED = 'organization_invited_to_space';
const OUTCOME = 'space_admin_community_invitation_response';
const JOINED = 'member_joined';
const ALL_OFF = { email: false, inapp: false, push: false };

const invitedSubject = (org: Org, space: SpaceRef) => `Invitation for ${org.name} to join ${space.displayName}`;
const outcomeSubject = (org: Org, verb: 'accepted' | 'declined', space: SpaceRef) => `${org.name} ${verb} the invitation to ${space.displayName}`;
const joinedSubject = (org: Org, space: SpaceRef) => `${org.name} has joined ${space.displayName}`;

let space: SpaceRef;
let inviter: Named;
let coAdmin: Named;
const open: { id: string; by: GraphqlActor }[] = [];

type Sent = { requestId: string; since: Mark; noOrganizationAdmin: boolean };

/** Invites the organisation as member, with a message; the invitation is withdrawn after the file if still open. */
const inviteOrg = async (target: SpaceRef, org: Org, by: Person, message = 'Join our community'): Promise<Sent> => {
  const since = mark();
  const res = await invite(target.id, { actors: [org.id], roles: ['member'], message }, by.actor);
  expect(res.error, JSON.stringify(res.error)).toBeUndefined();
  const outcome = res.data!.invite[0];
  expect(outcome.outcome).toBe('SENT');
  open.push({ id: outcome.request!.id, by: by.actor });
  return { requestId: outcome.request!.id, since, noOrganizationAdmin: outcome.noOrganizationAdmin };
};

beforeAll(async () => {
  space = await newSpace({ account: (await TestUserManager.user(ADMIN)).accountId }, 'PUBLIC');
  [inviter, coAdmin] = await Promise.all(['Inviter', 'Coadmin'].map(named));
  await seat(inviter, [space], ['admin']);
  await seat(coAdmin, [space], ['admin']);
});

afterAll(async () => {
  for (const { id, by } of open) await respondToRequest(id, RequestEvent.CANCEL, by);
});

describe('Organization Space invitations — organization admins are notified (US2)', () => {
  describe('an organisation with two admins, an owner who is not an admin and a plain associate', () => {
    let org: Org;
    let secondAdmin: Person;
    let owner: Person;
    let associate: Person;
    let sent: Sent;
    const message = 'Bring your <b>people</b> & ideas';

    beforeAll(async () => {
      org = await newOrganization();
      secondAdmin = await personIn(org, 'ntf-org-admin2', ['associate', 'admin']);
      owner = await personIn(org, 'ntf-org-owner', ['associate', 'owner']);
      associate = await personIn(org, 'ntf-org-assoc');
      sent = await inviteOrg(space, org, inviter, message);
    });

    // Legacy title; the second admin is an associate too (file header).
    test('the ADMIN and the ADMIN-not-associate are each notified once; the OWNER-not-admin, a plain ASSOCIATE and the space admin get nothing (R17b)', async () => {
      expect(sent.noOrganizationAdmin).toBe(false);
      for (const admin of [org.admin, secondAdmin]) {
        expect(await toldInApp(admin, sent.since, INVITED, [space.id, org.id, sent.requestId])).toHaveLength(1);
      }
      for (const other of [owner, associate, inviter, coAdmin]) {
        expect(await rowsAbout(other, sent.since, INVITED, space.id, org.id)).toEqual([]);
      }
    });

    test('the e-mail: one to each admin, with the message in the body only and the link to the organisation\'s invitations', async () => {
      const subject = invitedSubject(org, space);
      for (const admin of [org.admin, secondAdmin]) {
        const mails = await toldByMail(admin, sent.since, subject);
        expect(mails).toHaveLength(1);
        expect(mailText(mails[0])).toContain('Bring your');
        expect(mails[0].links.some(l => l.includes('/settings/invitations'))).toBe(true);
      }
      expect(subject).not.toContain('Bring your');
      // Nobody else is mailed this invitation: not the owner, the associate, the space admins, nor support.
      expect((await mailsBySubject(subject, sent.since)).flatMap(m => m.recipients).sort()).toEqual([org.admin.email, secondAdmin.email].sort());
    });
  });

  // The control is a second organisation invited afterwards by the same admin: once its admin has been told, the
  // muted admin of the first would have been.
  describe('a sole admin who switched the row off', () => {
    let org: Org;
    let control: Org;
    let sent: Sent;
    let sentControl: Sent;

    beforeAll(async () => {
      org = await newOrganization();
      control = await newOrganization();
      expect((await setPrefs(org.admin, { [INVITED]: ALL_OFF })).error).toBeUndefined();
      sent = await inviteOrg(space, org, inviter);
      sentControl = await inviteOrg(space, control, inviter);
    });

    test('a sole admin who switched the notification off entirely receives nothing, and the support fallback does not fire', async () => {
      // The organisation has an admin, so the invitation is not flagged as one nobody can answer.
      expect(sent.noOrganizationAdmin).toBe(false);
      await toldInApp(control.admin, sentControl.since, INVITED, [space.id, control.id]);
      expect(await rowsAbout(org.admin, sent.since, INVITED, space.id, org.id)).toEqual([]);
    });

    test('the e-mail: none to the muted admin and none to support', async () => {
      await toldByMail(control.admin, sentControl.since, invitedSubject(control, space));
      expect(await mailsBySubject(invitedSubject(org, space), sent.since)).toEqual([]);
    });
  });

  describe('an organisation whose only admin stepped down', () => {
    let org: Org;
    let associate: Person;
    let control: Org;
    let sent: Sent;
    let sentControl: Sent;

    beforeAll(async () => {
      org = await newOrganization();
      associate = await personIn(org, 'ntf-org-assoc');
      expect((await setRoles(org.id, org.admin.id, ['associate'], org.admin.actor)).error).toBeUndefined();
      control = await newOrganization();
      sent = await inviteOrg(space, org, inviter);
      sentControl = await inviteOrg(space, control, inviter);
    });

    test('an organization with no admins or owners escalates to the support address; nobody gets an in-app row', async () => {
      expect(sent.noOrganizationAdmin).toBe(true);
      await toldInApp(control.admin, sentControl.since, INVITED, [space.id, control.id]);
      for (const person of [org.admin, associate, inviter]) {
        expect(await rowsAbout(person, sent.since, INVITED, space.id, org.id)).toEqual([]);
      }
    });

    test('the e-mail: exactly one, to an address that is nobody in the organisation or the space, greeting nobody by name', async () => {
      const subject = invitedSubject(org, space);
      await eventually(async () => (await mailsBySubject(subject, sent.since)).length, 1, MAIL_WAIT_MS, 2_000);
      const [mail] = await mailsBySubject(subject, sent.since);
      for (const person of [org.admin, associate, inviter, coAdmin]) expect(mail.recipients).not.toContain(person.email);
      expect(mailText(mail)).toContain('Hello,');
      expect(mailText(mail)).toContain('no administrators');
    });
  });

  describe('an invitation to a sub-subspace', () => {
    let l1: SpaceRef;
    let l2: SpaceRef;
    let org: Org;
    let sent: Sent;

    beforeAll(async () => {
      l1 = await newSpace({ parent: space.id });
      l2 = await newSpace({ parent: l1.id });
      org = await newOrganization();
      // The platform admin created the three levels and administers each of them.
      sent = await inviteOrg(l2, org, { ...inviter, actor: ADMIN });
    });

    test('the organisation admin is told once, about the sub-subspace', async () => {
      expect(await toldInApp(org.admin, sent.since, INVITED, [l2.id, org.id, sent.requestId])).toHaveLength(1);
    });

    test('an invitation to L2 lists every ancestor Space in the email body', async () => {
      const [mail] = await toldByMail(org.admin, sent.since, invitedSubject(org, l2));
      const body = mailText(mail);
      for (const level of [space, l1, l2]) expect(body, level.displayName).toContain(level.displayName);
    });
  });
});

describe('Organization Space invitations — the inviter learns the outcome (US4)', () => {
  describe('the organisation accepts', () => {
    let org: Org;
    let acceptor: Person;
    let owner: Person;
    let sent: Sent;
    let since: Mark;

    beforeAll(async () => {
      org = await newOrganization();
      acceptor = await personIn(org, 'ntf-org-acceptor', ['associate', 'admin']);
      owner = await personIn(org, 'ntf-org-owner', ['associate', 'owner']);
      sent = await inviteOrg(space, org, inviter);
      // The invitation has reached both admins before it is answered, so no row written after the mark is the invitation's.
      for (const admin of [org.admin, acceptor]) await toldInApp(admin, sent.since, INVITED, [space.id, org.id, sent.requestId]);
      // The same for the e-mail, which is sent later than the in-app row: an invitation mail landing after the mark
      // would be read as a mail about the outcome (seen once on 2026-12-08, in a full run).
      for (const admin of [org.admin, acceptor]) await toldByMail(admin, sent.since, invitedSubject(org, space));
      since = mark();
      expect((await respondToRequest(sent.requestId, RequestEvent.ACCEPT, acceptor.actor)).error).toBeUndefined();
    });

    test('accepting notifies the inviter ("accepted") and the OTHER organization admin ("has joined") but never the acceptor, and NOT the generic "new member" notification', async () => {
      for (const admin of [inviter, coAdmin]) {
        expect(await toldInApp(admin, since, OUTCOME, [space.id, org.id, sent.requestId]), admin.firstName).toHaveLength(1);
      }
      expect(await toldInApp(org.admin, since, INVITED, [space.id, org.id])).toHaveLength(1);
      // R33: the admin who accepted is not told their own click; R17b: nor is an owner who is not an admin.
      expect(await rowsAbout(acceptor, since, INVITED, space.id, org.id)).toEqual([]);
      expect(await rowsAbout(owner, since, INVITED, space.id, org.id)).toEqual([]);
      // The outcome takes the place of the generic "joined".
      for (const admin of [inviter, coAdmin]) expect(await rowsAbout(admin, since, JOINED, space.id, org.id), admin.firstName).toEqual([]);
    });

    test('the e-mails: "accepted" to the space admins, "has joined" to the other organisation admin, nothing to the acceptor or the owner', async () => {
      for (const admin of [inviter, coAdmin]) {
        expect(await toldByMail(admin, since, outcomeSubject(org, 'accepted', space)), admin.firstName).toHaveLength(1);
      }
      expect(await toldByMail(org.admin, since, joinedSubject(org, space))).toHaveLength(1);
      // The mail mark reaches a second back, so the acceptor's own invitation mail (waited for above) may fall inside it;
      // it is the only subject left out. The owner, who is no admin, never got one.
      const about = async (person: Person) => (await mailsLike(person, since, org.name, space.displayName)).map(m => m.subject);
      expect((await about(acceptor)).filter(subject => subject !== invitedSubject(org, space))).toEqual([]);
      expect(await about(owner)).toEqual([]);
      for (const admin of [inviter, coAdmin]) expect(await mailsLike(admin, since, org.name, 'joined'), admin.firstName).toEqual([]);
    });
  });

  describe('the organisation declines', () => {
    let org: Org;
    let sent: Sent;
    let since: Mark;

    beforeAll(async () => {
      org = await newOrganization();
      sent = await inviteOrg(space, org, inviter);
      await toldInApp(org.admin, sent.since, INVITED, [space.id, org.id, sent.requestId]);
      since = mark();
      expect((await respondToRequest(sent.requestId, RequestEvent.REJECT, org.admin.actor)).error).toBeUndefined();
    });

    // Legacy title; the subject is "<organisation> declined the invitation to <space>".
    test('declining notifies the inviter with "declined your invitation"', async () => {
      for (const admin of [inviter, coAdmin]) {
        expect(await toldInApp(admin, since, OUTCOME, [space.id, org.id, sent.requestId]), admin.firstName).toHaveLength(1);
      }
      // Nothing joined: the organisation's admin gets no "has joined".
      expect(await rowsAbout(org.admin, since, INVITED, space.id, org.id)).toEqual([]);
    });

    test('the e-mail: "declined" to the space admins, and no "accepted"', async () => {
      for (const admin of [inviter, coAdmin]) {
        expect(await toldByMail(admin, since, outcomeSubject(org, 'declined', space)), admin.firstName).toHaveLength(1);
        expect(await mailsWith(admin, since, outcomeSubject(org, 'accepted', space)), admin.firstName).toEqual([]);
      }
    });
  });

  // NTF-02 / NTF-06: the e-mail switch stops the e-mail only. The co-admin, who left the row on, is the control.
  describe('an inviter who switched the outcome e-mail off', () => {
    let mutedInviter: Named;
    let org: Org;
    let sent: Sent;
    let since: Mark;

    beforeAll(async () => {
      mutedInviter = await named('Mutedinviter');
      await seat(mutedInviter, [space], ['admin']);
      expect((await setPrefs(mutedInviter, { [OUTCOME]: { email: false } })).error).toBeUndefined();
      org = await newOrganization();
      sent = await inviteOrg(space, org, mutedInviter);
      since = mark();
      expect((await respondToRequest(sent.requestId, RequestEvent.ACCEPT, org.admin.actor)).error).toBeUndefined();
    });

    afterAll(async () => {
      await setRoles(space.id, mutedInviter.id, [], ADMIN);
    });

    test('the in-app notification is still delivered to that inviter', async () => {
      expect(await toldInApp(mutedInviter, since, OUTCOME, [space.id, org.id, sent.requestId])).toHaveLength(1);
    });

    test('an inviter who switched off "someone responded to my invitation" receives no outcome email on accept', async () => {
      await toldByMail(coAdmin, since, outcomeSubject(org, 'accepted', space));
      expect(await mailsLike(mutedInviter, since, org.name, 'the invitation to')).toEqual([]);
    });
  });

  // The outcome goes to whoever administers the space when it is answered. Legacy ran this with the inviter as the
  // only admin ("nobody is notified"); here a co-admin remains, and being told is the control for the demoted inviter.
  describe('an inviter who is no longer a Space admin when the organisation declines', () => {
    let exAdmin: Named;
    let org: Org;
    let sent: Sent;
    let since: Mark;
    let declineError: unknown;

    beforeAll(async () => {
      exAdmin = await named('Exadmin');
      await seat(exAdmin, [space], ['admin']);
      org = await newOrganization();
      sent = await inviteOrg(space, org, exAdmin);
      expect((await setRoles(space.id, exAdmin.id, ['member'], ADMIN)).error).toBeUndefined();
      since = mark();
      declineError = (await respondToRequest(sent.requestId, RequestEvent.REJECT, org.admin.actor)).error;
    });

    test('an inviter no longer a Space admin at decline time: mutation succeeds, nobody is notified of the outcome', async () => {
      expect(declineError).toBeUndefined();
      await toldInApp(coAdmin, since, OUTCOME, [space.id, org.id, sent.requestId]);
      expect(await rowsAbout(exAdmin, since, OUTCOME, space.id, org.id)).toEqual([]);
    });

    test('the e-mail: none to the former admin', async () => {
      await toldByMail(coAdmin, since, outcomeSubject(org, 'declined', space));
      expect(await mailsLike(exAdmin, since, org.name, 'the invitation to')).toEqual([]);
    });
  });

  describe('an inviter whose account no longer exists when the organisation declines', () => {
    let org: Org;
    let sent: Sent;
    let since: Mark;
    let declineError: unknown;

    beforeAll(async () => {
      const gone = await named('Goneinviter');
      await seat(gone, [space], ['admin']);
      org = await newOrganization();
      sent = await inviteOrg(space, org, gone);
      expect((await parkActor(gone.id, ParkMode.Scrub, ADMIN)).error).toBeUndefined();
      since = mark();
      declineError = (await respondToRequest(sent.requestId, RequestEvent.REJECT, org.admin.actor)).error;
    });

    test('an inviter whose account no longer exists at decline time: mutation succeeds and the remaining Space admins are still told', async () => {
      expect(declineError).toBeUndefined();
      for (const admin of [inviter, coAdmin]) {
        expect(await toldInApp(admin, since, OUTCOME, [space.id, org.id, sent.requestId]), admin.firstName).toHaveLength(1);
      }
    });

    test('the e-mail: "declined" to the remaining Space admins', async () => {
      for (const admin of [inviter, coAdmin]) {
        expect(await toldByMail(admin, since, outcomeSubject(org, 'declined', space)), admin.firstName).toHaveLength(1);
      }
    });
  });
});

// Reported fixed by server-go #13 (CTO verdicts, 2026-12-11): the skip is off since that date. What was seen before:
// PHOENIX DEFECT (seen 2026-12-08 on develop 78226a9): when the top-level space is not PUBLIC, the organisation's
// admins are told nothing — no `organization_invited_to_space` row, e-mail or push for the invitation (whether a space
// admin or the platform admin invites), and no "has joined" for the other admin after an acceptance — while the space
// admins do get the outcome. The same invitation to a PUBLIC space, or to a subspace of the non-public one, is
// delivered. NTF-38 / NTF-39 do not depend on the space's visibility, and an organisation can only answer an
// invitation it has been told about. Legacy ran this file on a private space.
describe('Organization Space invitations — a space that is not public', () => {
  test('the organisation admins are told the invitation, and the other admin is told when it joined', async () => {
    const closed = await newSpace({ account: (await TestUserManager.user(ADMIN)).accountId });
    const closedAdmin = await named('Closedadmin');
    await seat(closedAdmin, [closed], ['admin']);
    const org = await newOrganization();
    const acceptor = await personIn(org, 'ntf-org-acceptor', ['associate', 'admin']);

    const sent = await inviteOrg(closed, org, closedAdmin);
    for (const admin of [org.admin, acceptor]) {
      expect(await toldInApp(admin, sent.since, INVITED, [closed.id, org.id, sent.requestId])).toHaveLength(1);
    }

    const since = mark();
    expect((await respondToRequest(sent.requestId, RequestEvent.ACCEPT, acceptor.actor)).error).toBeUndefined();
    expect(await toldInApp(org.admin, since, INVITED, [closed.id, org.id])).toHaveLength(1);
    expect(await toldByMail(org.admin, since, joinedSubject(org, closed))).toHaveLength(1);
  });
});
