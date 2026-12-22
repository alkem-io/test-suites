/**
 * Becoming an associate of an organisation: who is told what (notifications knowledge NTF-62 … NTF-66, NTF-13;
 * legacy 062 "user → organization associates", US2 / US3 / US4 / US6).
 *
 * The rules:
 *  - a user who is invited is told by e-mail, in-app and push; the message is in the body, never in the subject;
 *    switching the row's e-mail off stops the e-mail (NTF-62);
 *  - when the invitation is accepted or declined, every admin of the organisation is told, the invited person is not;
 *    an acceptance sends no "joined" — the outcome takes its place (NTF-63, NTF-66);
 *  - an application notifies every admin (an owner who is not an admin is not one of them); with no admin at all one
 *    e-mail goes to platform support; an admin who switched the row off simply gets nothing (NTF-64);
 *  - the applicant is told the decision (NTF-65); an approved application, a domain join or a direct add tells the
 *    admins "joined", except the admin who acted and the new associate (NTF-66).
 *
 * Phoenix purposes: `user_membership_organization_associate_invitation_received`,
 * `organization_admin_associate_invitation_response`, `organization_associate_application`,
 * `user_membership_organization_associate_application_decided`, `organization_admin_associate_joined`.
 *
 * One legacy fixture has no Phoenix form: an admin who is not an associate (`setRoles` with `admin` alone answers
 * VALIDATION). The application carries form answers, not a free-text note, so the legacy "note in the body" has nothing
 * to assert. Push cannot be read from the harness.
 */
import { apply, invite, joinOrganization, RequestEvent, respondToRequest, setOrganizationVerification, setRoles, setSetting, TestUser, UniqueIDGenerator, VerificationEvent, registerTestUser, type TestUserAccount } from '@alkemio/tests-lib';
import { type Person } from '../../_support/platform-users';
import { newOrganization, personIn, requestsAs, rolesOn, type Org } from '../../roleset/_support/organizations';
import { mailText, setPrefs } from '../notification.helpers';
import { eventually, MAIL_WAIT_MS, mailsBySubject, mailsLike, mark, named, rowsAbout, toldByMail, toldInApp, type Mark, type Named } from '../_support/observed';

const ADMIN = TestUser.GLOBAL_ADMIN;
const INVITED = 'user_membership_organization_associate_invitation_received';
const RESPONSE = 'organization_admin_associate_invitation_response';
const APPLIED = 'organization_associate_application';
const DECIDED = 'user_membership_organization_associate_application_decided';
const JOINED = 'organization_admin_associate_joined';

const invitedSubject = (org: Org) => `You are invited to associate with ${org.name}`;
const responseSubject = (who: Named, verb: 'accepted' | 'declined', org: Org) => `${who.displayName} ${verb} the invitation to associate with ${org.name}`;
const appliedSubject = (who: Named, org: Org) => `${who.displayName} applied to associate with ${org.name}`;
const decidedSubject = (org: Org, verb: 'approved' | 'declined') => `Your application to associate with ${org.name} was ${verb}`;
const joinedSubject = (who: { displayName: string }, org: Org) => `${who.displayName} has joined ${org.name}`;

type Sent = { requestId: string; since: Mark };

const inviteUser = async (org: Org, invitee: Person, message?: string): Promise<Sent> => {
  const since = mark();
  const res = await invite(org.id, { actors: [invitee.id], message }, org.admin.actor);
  expect(res.error, JSON.stringify(res.error)).toBeUndefined();
  expect(res.data!.invite[0].outcome).toBe('SENT');
  return { requestId: res.data!.invite[0].request!.id, since };
};

/** The user applies; returns the mark taken before and the id of the application. */
const applyTo = async (org: Org, applicant: Person, reader: Person = org.admin): Promise<Sent> => {
  const since = mark();
  const res = await apply(org.id, applicant.id, [], applicant.actor);
  expect(res.error, JSON.stringify(res.error)).toBeUndefined();
  const row = (await requestsAs(org.id, reader.actor)).rows.find(r => r.actor?.id === applicant.id);
  return { requestId: row?.id ?? '', since };
};

describe('Organization associates — an organisation with two admins and an owner who is not an admin', () => {
  let org: Org;
  let secondAdmin: Person;
  let owner: Person;
  let admins: Person[];

  beforeAll(async () => {
    org = await newOrganization();
    secondAdmin = await personIn(org, 'ntf-assoc-admin2', ['associate', 'admin']);
    owner = await personIn(org, 'ntf-assoc-owner', ['associate', 'owner']);
    admins = [org.admin, secondAdmin];
  });

  describe('Organization associate invitations — the invitee is told (US2-AS1)', () => {
    let invitee: Named;
    let sent: Sent;
    const message = `Come associate! ${UniqueIDGenerator.getID()}`;

    beforeAll(async () => {
      invitee = await named('Invitee');
      sent = await inviteUser(org, invitee, message);
    });

    afterAll(async () => {
      await respondToRequest(sent.requestId, RequestEvent.CANCEL, org.admin.actor);
    });

    // Legacy title. The push half cannot be read (no queue).
    test('the invitee gets exactly one email, one in-app row and (where the queue is observable) one push emit; the admins get nothing yet', async () => {
      expect(await toldInApp(invitee, sent.since, INVITED, [org.id, invitee.id, sent.requestId])).toHaveLength(1);
      // Nothing has been answered and nobody joined: the admins have no row about this invitee.
      for (const admin of admins) {
        for (const purpose of [INVITED, RESPONSE, JOINED]) expect(await rowsAbout(admin, sent.since, purpose, org.id, invitee.id)).toEqual([]);
      }
    });

    test('the e-mail: exactly one, to the invitee, with the message in the body only and a link to the organisation', async () => {
      const mails = await toldByMail(invitee, sent.since, invitedSubject(org));
      expect(mails).toHaveLength(1);
      expect(mails[0].subject).not.toContain(message);
      expect(mailText(mails[0])).toContain(message);
      expect(mails[0].links.some(l => l.includes(`/organization/${org.name}`))).toBe(true);
      expect((await mailsBySubject(invitedSubject(org), sent.since)).flatMap(m => m.recipients)).toEqual([invitee.email]);
    });
  });

  describe('Organization associate invitations — the response is told to the other admins (US2-AS2/AS3/AS5)', () => {
    describe('the invitee accepts', () => {
      let invitee: Named;
      let sent: Sent;
      let since: Mark;

      beforeAll(async () => {
        invitee = await named('Accepter');
        sent = await inviteUser(org, invitee);
        since = mark();
        expect((await respondToRequest(sent.requestId, RequestEvent.ACCEPT, invitee.actor)).error).toBeUndefined();
      });

      test('ACCEPT notifies every admin (never the acceptor) and produces no "joined" for this acceptance', async () => {
        for (const admin of admins) expect(await toldInApp(admin, since, RESPONSE, [org.id, invitee.id, sent.requestId])).toHaveLength(1);
        expect(await rowsAbout(invitee, since, RESPONSE, org.id)).toEqual([]);
        expect(await rowsAbout(owner, since, RESPONSE, org.id, invitee.id)).toEqual([]);
        for (const person of [...admins, owner, invitee]) expect(await rowsAbout(person, since, JOINED, org.id, invitee.id)).toEqual([]);
      });

      test('the e-mails: "accepted" to every admin, none to the acceptor, and no "has joined"', async () => {
        for (const admin of admins) expect(await toldByMail(admin, since, responseSubject(invitee, 'accepted', org))).toHaveLength(1);
        expect((await mailsBySubject(responseSubject(invitee, 'accepted', org), since)).flatMap(m => m.recipients).sort()).toEqual(admins.map(a => a.email).sort());
        expect(await mailsBySubject(joinedSubject(invitee, org), since)).toEqual([]);
      });
    });

    // PRODUCT RULING P22 (confirmed 2026-12-14): "The invitee and the admins are told which role was not given."
    // (P3: the offered role is given on accept if the limits allow.) Legacy 062 US2-AS5.
    // An organisation has three Owner places and the fixture's owner holds one. The others are filled while the
    // invitation waits (server-go#223: with one place left the invitee gets Owner, and the e-mail rightly says nothing).
    describe('the invitation offers Owner, and Owner places are taken while it waits', () => {
      let invitee: Named;
      let requestId: string;
      let taken: Person[];

      beforeEach(async () => {
        [taken, requestId] = [[], ''];
        invitee = await named('Capped');
        const offered = await invite(org.id, { actors: [invitee.id], roles: ['associate', 'owner'] }, org.admin.actor);
        expect(offered.data?.invite[0].outcome, JSON.stringify(offered)).toBe('SENT');
        requestId = offered.data!.invite[0].request!.id;
      });

      // The organisation is shared: every Owner place this case holds or has on offer is given back, also when a step failed.
      afterEach(async () => {
        const results = [];
        for (const person of taken) results.push(await setRoles(org.id, person.id, [], org.admin.actor));
        if ((await rolesOn(org.id, invitee.id)).length) results.push(await setRoles(org.id, invitee.id, [], org.admin.actor));
        else if (requestId) results.push(await respondToRequest(requestId, RequestEvent.CANCEL, org.admin.actor));
        expect(results.map(r => r.error).filter(Boolean), 'clean-up').toEqual([]);
      });

      /** One more Owner; noted for the clean-up before the role is given. */
      const takeOwnerPlace = async () => {
        const person = await personIn(org, 'ntf-assoc-owner');
        taken.push(person);
        expect((await setRoles(org.id, person.id, ['associate', 'owner'], org.admin.actor)).error).toBeUndefined();
      };

      /** The invitee accepts: the roles reported as withheld, and the text of the "accepted" e-mail to each admin. */
      const accept = async () => {
        const since = mark();
        const accepted = await respondToRequest(requestId, RequestEvent.ACCEPT, invitee.actor);
        expect(accepted.error, JSON.stringify(accepted.error)).toBeUndefined();
        const mails: string[] = [];
        for (const admin of admins) mails.push(mailText((await toldByMail(admin, since, responseSubject(invitee, 'accepted', org)))[0]));
        return { withheld: accepted.data!.respondToRequest.request!.withheldRoles, mails };
      };

      test('accepting with a consumed Owner cap: Owner is withheld, and the request and the accepted email to every admin say so', async () => {
        await takeOwnerPlace();
        await takeOwnerPlace();
        const { withheld, mails } = await accept();
        expect(withheld).toEqual([{ role: 'owner', reason: 'ROLE_LIMITS' }]);
        expect(await rolesOn(org.id, invitee.id)).toEqual(['associate']);
        for (const mail of mails) expect(mail).toMatch(/Owner role could not be granted/i);
      });

      test('accepting with one Owner place left: Owner is given, and neither the request nor the accepted email says otherwise', async () => {
        await takeOwnerPlace();
        const { withheld, mails } = await accept();
        expect(withheld).toEqual([]);
        expect(await rolesOn(org.id, invitee.id)).toEqual(['associate', 'owner']);
        for (const mail of mails) expect(mail).not.toMatch(/could not be granted/i);
      });
    });

    describe('the invitee declines', () => {
      let invitee: Named;
      let sent: Sent;
      let since: Mark;

      beforeAll(async () => {
        invitee = await named('Decliner');
        sent = await inviteUser(org, invitee);
        since = mark();
        expect((await respondToRequest(sent.requestId, RequestEvent.REJECT, invitee.actor)).error).toBeUndefined();
      });

      test('REJECT notifies the admins with "declined"', async () => {
        for (const admin of admins) expect(await toldInApp(admin, since, RESPONSE, [org.id, invitee.id, sent.requestId])).toHaveLength(1);
        expect(await rowsAbout(invitee, since, RESPONSE, org.id)).toEqual([]);
        expect(await rowsAbout(owner, since, RESPONSE, org.id, invitee.id)).toEqual([]);
      });

      test('the e-mails: "declined" to every admin, none to the invitee, no "accepted"', async () => {
        for (const admin of admins) expect(await toldByMail(admin, since, responseSubject(invitee, 'declined', org))).toHaveLength(1);
        expect((await mailsBySubject(responseSubject(invitee, 'declined', org), since)).flatMap(m => m.recipients).sort()).toEqual(admins.map(a => a.email).sort());
        expect(await mailsBySubject(responseSubject(invitee, 'accepted', org), since)).toEqual([]);
      });
    });
  });

  describe('Organization associate applications — the admins are told, the applicant is told the decision (US3-AS2/AS3/AS4)', () => {
    describe('a user applies and is approved', () => {
      let applicant: Named;
      let applied: Sent;
      let sinceApproval: Mark;

      beforeAll(async () => {
        applicant = await named('Applicant');
        applied = await applyTo(org, applicant);
        for (const admin of admins) await toldInApp(admin, applied.since, APPLIED, [org.id, applicant.id]);
        sinceApproval = mark();
        expect((await respondToRequest(applied.requestId, RequestEvent.APPROVE, org.admin.actor)).error).toBeUndefined();
      });

      // Legacy title; the note and the admin who is not an associate have no Phoenix form (header).
      test('applying notifies every ADMIN (note in body, not subject); ADMIN-not-associate included, OWNER-not-admin excluded', async () => {
        for (const admin of admins) expect(await rowsAbout(admin, applied.since, APPLIED, org.id, applicant.id)).toHaveLength(1);
        expect(await rowsAbout(owner, applied.since, APPLIED, org.id, applicant.id)).toEqual([]);
        expect(await rowsAbout(applicant, applied.since, APPLIED, org.id)).toEqual([]);
      });

      test('the e-mail for the application: one to every admin with the link to the associates settings, none to the owner', async () => {
        for (const admin of admins) {
          const mails = await toldByMail(admin, applied.since, appliedSubject(applicant, org));
          expect(mails).toHaveLength(1);
          expect(mails[0].links.some(l => l.includes('/settings/associates'))).toBe(true);
        }
        expect((await mailsBySubject(appliedSubject(applicant, org), applied.since)).flatMap(m => m.recipients).sort()).toEqual(admins.map(a => a.email).sort());
      });

      test('APPROVE tells the applicant ("approved") and the OTHER admins ("joined", approver excluded); REJECT tells the applicant ("declined")', async () => {
        expect(await toldInApp(applicant, sinceApproval, DECIDED, [org.id, applicant.id])).toHaveLength(1);
        expect(await toldInApp(secondAdmin, sinceApproval, JOINED, [org.id, applicant.id])).toHaveLength(1);
        // NTF-66: not the admin who approved, not the new associate; NTF-13: not the owner who is not an admin.
        for (const person of [org.admin, applicant, owner]) expect(await rowsAbout(person, sinceApproval, JOINED, org.id, applicant.id)).toEqual([]);

        const rejected = await named('Rejected');
        const second = await applyTo(org, rejected);
        for (const admin of admins) await toldInApp(admin, second.since, APPLIED, [org.id, rejected.id]);
        const sinceRejection = mark();
        expect((await respondToRequest(second.requestId, RequestEvent.REJECT, org.admin.actor)).error).toBeUndefined();
        expect(await toldInApp(rejected, sinceRejection, DECIDED, [org.id, rejected.id])).toHaveLength(1);
        // Nobody joined.
        for (const admin of admins) expect(await rowsAbout(admin, sinceRejection, JOINED, org.id, rejected.id)).toEqual([]);
      });

      test('the e-mails for the approval: "approved" with a link to the organisation to the applicant, "has joined" to the other admin only', async () => {
        const [decision] = await toldByMail(applicant, sinceApproval, decidedSubject(org, 'approved'));
        expect(decision.links.some(l => l.includes(`/organization/${org.name}`))).toBe(true);
        expect(await toldByMail(secondAdmin, sinceApproval, joinedSubject(applicant, org))).toHaveLength(1);
        expect((await mailsBySubject(joinedSubject(applicant, org), sinceApproval)).flatMap(m => m.recipients)).toEqual([secondAdmin.email]);
        expect(await mailsLike(applicant, sinceApproval, 'declined')).toEqual([]);
      });
    });

    describe('a user applies and is rejected', () => {
      let applicant: Named;
      let since: Mark;

      beforeAll(async () => {
        applicant = await named('Turneddown');
        const applied = await applyTo(org, applicant);
        since = mark();
        expect((await respondToRequest(applied.requestId, RequestEvent.REJECT, org.admin.actor)).error).toBeUndefined();
      });

      test('the e-mail for the rejection: "declined" to the applicant, and no "has joined" to anybody', async () => {
        expect(await toldByMail(applicant, since, decidedSubject(org, 'declined'))).toHaveLength(1);
        expect(await mailsBySubject(joinedSubject(applicant, org), since)).toEqual([]);
      });
    });
  });
});

describe('Organization associate applications — an organisation with no admin', () => {
  let org: Org;
  let associate: Person;
  let applicant: Named;
  let applied: Sent;
  let control: Org;
  let controlApplied: Sent;

  beforeAll(async () => {
    org = await newOrganization();
    associate = await personIn(org, 'ntf-assoc-plain');
    expect((await setRoles(org.id, org.admin.id, ['associate'], org.admin.actor)).error).toBeUndefined();
    control = await newOrganization();
    applicant = await named('Orphanapplicant');
    applied = { since: mark(), requestId: '' };
    expect((await apply(org.id, applicant.id, [], applicant.actor)).error).toBeUndefined();
    controlApplied = await applyTo(control, applicant);
  });

  // The control is the same applicant's application to an organisation that has an admin, made right after.
  test('US3-AS8: a zero-admin organization escalates to support; nobody gets an in-app row', async () => {
    await toldInApp(control.admin, controlApplied.since, APPLIED, [control.id, applicant.id]);
    for (const person of [org.admin, associate, applicant]) expect(await rowsAbout(person, applied.since, APPLIED, org.id, applicant.id)).toEqual([]);
  });

  test('the e-mail: exactly one, to an address that is nobody in the organisation, greeting nobody by name', async () => {
    const subject = appliedSubject(applicant, org);
    await eventually(async () => (await mailsBySubject(subject, applied.since)).length, 1, MAIL_WAIT_MS, 2_000);
    const [mail] = await mailsBySubject(subject, applied.since);
    for (const person of [org.admin, associate, applicant]) expect(mail.recipients).not.toContain(person.email);
    expect(mailText(mail)).toContain('Hello,');
    expect(mailText(mail)).toContain('no administrators');
  });
});

describe('Domain-match join notifies the other admins (US4-AS1)', () => {
  let org: Org;
  let secondAdmin: Person;
  let joiner: TestUserAccount & { displayName: string };
  let since: Mark;

  beforeAll(async () => {
    const domain = `ntfdom${UniqueIDGenerator.getID()}.test`.toLowerCase();
    org = await newOrganization({ domain });
    secondAdmin = await personIn(org, 'ntf-dom-admin2', ['associate', 'admin']);
    expect((await setOrganizationVerification(org.id, VerificationEvent.Request, ADMIN)).error).toBeUndefined();
    expect((await setOrganizationVerification(org.id, VerificationEvent.Verify, ADMIN)).error).toBeUndefined();
    // The user registers before the door is opened, so they are let in by asking and not by the registration rule.
    const last = `N${UniqueIDGenerator.getID()}`.replace(/[^a-z0-9]/gi, '');
    const user = await registerTestUser({ email: `joiner-${UniqueIDGenerator.getID()}@${domain}`.toLowerCase(), name: { first: 'Joiner', last } });
    joiner = { ...user, displayName: `Joiner ${last}` };
    const settings = { allow_applications: true, allow_domain_join: true, contribution_roles_publicly_visible: true, membership: { allow_space_invitations: true } };
    expect((await setSetting(org.id, 'core', 'org_settings', settings, org.admin.actor)).error).toBeUndefined();
    since = mark();
    expect((await joinOrganization(org.id, joiner.id, { session: joiner.session })).error).toBeUndefined();
  });

  test('joining via the domain door notifies every admin ("joined"); the joiner gets nothing', async () => {
    for (const admin of [org.admin, secondAdmin]) expect(await toldInApp(admin, since, JOINED, [org.id, joiner.id])).toHaveLength(1);
    for (const purpose of [JOINED, DECIDED, RESPONSE]) expect(await rowsAbout(joiner, since, purpose, org.id)).toEqual([]);
  });

  test('the e-mail: "has joined" to every admin and to nobody else', async () => {
    for (const admin of [org.admin, secondAdmin]) expect(await toldByMail(admin, since, joinedSubject(joiner, org))).toHaveLength(1);
    expect((await mailsBySubject(joinedSubject(joiner, org), since)).flatMap(m => m.recipients).sort()).toEqual([org.admin.email, secondAdmin.email].sort());
  });
});

describe('Notification settings mute the right event only (US6-AS2)', () => {
  describe('one of two admins switched "someone applied to associate" off', () => {
    let org: Org;
    let muted: Person;
    let applicant: Named;
    let applied: Sent;

    beforeAll(async () => {
      org = await newOrganization();
      muted = await personIn(org, 'ntf-mute-admin', ['associate', 'admin']);
      expect((await setPrefs(muted, { [APPLIED]: { email: false, inapp: false, push: false } })).error).toBeUndefined();
      applicant = await named('Applicant');
      applied = await applyTo(org, applicant);
    });

    afterAll(async () => {
      await respondToRequest(applied.requestId, RequestEvent.REJECT, org.admin.actor);
    });

    test('muting "someone applied to associate" on one admin: that admin gets nothing, the other admins are notified, no support escalation', async () => {
      expect(await toldInApp(org.admin, applied.since, APPLIED, [org.id, applicant.id])).toHaveLength(1);
      expect(await rowsAbout(muted, applied.since, APPLIED, org.id, applicant.id)).toEqual([]);
    });

    test('the e-mail: one, to the admin who left the row on — not to the muted admin, not to support', async () => {
      await toldByMail(org.admin, applied.since, appliedSubject(applicant, org));
      expect((await mailsBySubject(appliedSubject(applicant, org), applied.since)).flatMap(m => m.recipients)).toEqual([org.admin.email]);
    });

    // The mute is of that one row: the same admin is still told when the applicant is approved and joins.
    test('the muted admin is still told other events of the organisation', async () => {
      const other = await named('Otherapplicant');
      const second = await applyTo(org, other);
      const since = mark();
      expect((await respondToRequest(second.requestId, RequestEvent.APPROVE, org.admin.actor)).error).toBeUndefined();
      expect(await toldInApp(muted, since, JOINED, [org.id, other.id])).toHaveLength(1);
    });
  });

  // NTF-02: the e-mail switch stops the e-mail only, so the in-app row of the same invitation is the control.
  describe('an invitee who switched the "invited to associate" e-mail off', () => {
    let org: Org;
    let invitee: Named;
    let control: Named;
    let sent: Sent;
    let sentControl: Sent;

    beforeAll(async () => {
      org = await newOrganization();
      [invitee, control] = await Promise.all(['Mutedinvitee', 'Unmuted'].map(named));
      expect((await setPrefs(invitee, { [INVITED]: { email: false } })).error).toBeUndefined();
      sent = await inviteUser(org, invitee);
      sentControl = await inviteUser(org, control);
    });

    afterAll(async () => {
      for (const s of [sent, sentControl]) await respondToRequest(s.requestId, RequestEvent.CANCEL, org.admin.actor);
    });

    test('the in-app notification is still delivered', async () => {
      expect(await toldInApp(invitee, sent.since, INVITED, [org.id, invitee.id, sent.requestId])).toHaveLength(1);
    });

    test('muting the invitee-side "invited to associate" setting suppresses the invitation email', async () => {
      await toldByMail(control, sentControl.since, invitedSubject(org));
      expect((await mailsBySubject(invitedSubject(org), sent.since)).flatMap(m => m.recipients)).toEqual([control.email]);
    });
  });
});
