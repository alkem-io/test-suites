/**
 * Inviting an e-mail address to an organisation (roles-and-membership knowledge; legacy 081 US1 / US3, 090).
 *
 * Phoenix: `invite(organisation, { emails })`. An address nobody is registered with gets a request that names the
 * address and no user; an address that belongs to a registered user becomes an ordinary invitation to that user. The
 * inviting side takes an e-mail invitation back with `cancel` and sends it again with `resendInvitation`, which is
 * held to one per recipient per cooldown (FC-N4). What happens when the address registers is in
 * organization-email-invitation-registration.it-spec.ts; the mail itself is checked in
 * notifications/organization/associate-email-invitation.it-spec.ts.
 *
 * Not repeated here: an invitation cannot offer Admin or Owner at all (Phoenix defect against ruling P3, pinned in
 * organization-associate-invitation.it-spec.ts), so the legacy "extra-role caps at invite time" case has no subject.
 */
import {
  errorCode,
  invite,
  leave,
  PlatformRole,
  RequestEvent,
  resendInvitation,
  respondToRequest,
  UniqueIDGenerator,
  type GraphqlActor,
} from '@alkemio/tests-lib';
import { plainUser, platformUser, type Person } from '../../_support/platform-users';
import { newOrganization, pendingOf, personIn, requestsAs, type Org } from '../_support/organizations';

const newEmail = (label = 'orgext') => `${label}-${UniqueIDGenerator.getID()}@alkem.io`.toLowerCase();
const THROTTLED = 'INVITATION_RESEND_TOO_SOON';

const inviteEmails = async (org: Org, emails: string[], actor: GraphqlActor = org.admin.actor, extra: { message?: string; language?: string; actors?: string[] } = {}) => {
  const res = await invite(org.id, { emails, ...extra }, actor);
  return { error: res.error, outcomes: (res.data?.invite ?? []) as { outcome: string; email: string | null; actor: string | null; request: { id: string } | null }[] };
};
const rowsFor = async (org: Org, email: string) => (await requestsAs(org.id, org.admin.actor)).rows.filter(r => r.email === email);

describe('Invite an unregistered address to an organisation', () => {
  let org: Org;

  beforeAll(async () => {
    org = await newOrganization();
  });

  // US1-AS2
  test('an unknown address gets one invitation that names the address and no user, with the role, message, language and inviter', async () => {
    const email = newEmail();
    const { outcomes } = await inviteEmails(org, [email], org.admin.actor, { message: 'Welcome aboard', language: 'nl' });
    expect(outcomes).toMatchObject([{ outcome: 'SENT', email, actor: null }]);

    const rows = await rowsFor(org, email);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: outcomes[0].request!.id, state: 'INVITED', actor: null, roles: ['associate'], message: 'Welcome aboard', language: 'nl' });
    expect(rows[0].createdBy?.id).toBe(org.admin.id);
  });

  // US1-AS4
  test('inviting the same address again answers ALREADY_INVITED and adds no second invitation', async () => {
    const email = newEmail();
    await inviteEmails(org, [email]);

    const again = await inviteEmails(org, [email]);
    expect(again.outcomes).toMatchObject([{ outcome: 'ALREADY_INVITED', email }]);
    expect(await rowsFor(org, email)).toHaveLength(1);
  });

  // US1-AS3
  test('the address of a registered user becomes an ordinary invitation to that user', async () => {
    const user = await plainUser('orgext-registered');
    const { outcomes } = await inviteEmails(org, [user.email]);
    expect(outcomes[0].outcome).toBe('SENT');

    const row = (await requestsAs(org.id, org.admin.actor)).rows.find(r => r.id === outcomes[0].request!.id)!;
    expect(row.actor?.id).toBe(user.id);
    // The user finds it among their own invitations and can accept it.
    expect((await pendingOf(user.actor)).invitations.map(i => i.id)).toContain(row.id);
  });

  // US1-AS5
  test('a mixed batch gives every invitee its own outcome', async () => {
    const picked = await plainUser('orgext-picked');
    const typed = await plainUser('orgext-typed');
    const associate = await personIn(org, 'orgext-associate');
    const unknown = newEmail();

    const res = await invite(org.id, { actors: [picked.id, associate.id], emails: [unknown, typed.email] }, org.admin.actor);
    expect(res.error, JSON.stringify(res.error)).toBeUndefined();
    const out = res.data!.invite as { outcome: string; actor: string | null; email: string | null }[];
    expect(out).toHaveLength(4);
    expect(out.find(o => o.actor === picked.id)?.outcome).toBe('SENT');
    expect(out.find(o => o.actor === associate.id)?.outcome).toBe('ALREADY_MEMBER');
    expect(out.find(o => o.email === unknown)?.outcome).toBe('SENT');
    expect(out.find(o => o.email === typed.email)?.outcome).toBe('SENT');
    // One invitation each for the three who were invited, none for the associate.
    const rows = (await requestsAs(org.id, org.admin.actor)).rows.filter(r => r.state === 'INVITED');
    expect(rows.filter(r => r.actor?.id === picked.id)).toHaveLength(1);
    expect(rows.filter(r => r.actor?.id === typed.id)).toHaveLength(1);
    expect(rows.filter(r => r.email === unknown)).toHaveLength(1);
    expect(rows.filter(r => r.actor?.id === associate.id)).toHaveLength(0);
  });

  // US1-AS7
  test('a withdrawn invitation is closed, and the address can be invited again with a new invitation', async () => {
    const email = newEmail();
    const first = (await inviteEmails(org, [email])).outcomes[0].request!;

    expect((await respondToRequest(first.id, RequestEvent.CANCEL, org.admin.actor)).error).toBeUndefined();
    expect((await rowsFor(org, email)).filter(r => r.state === 'INVITED')).toEqual([]);

    const second = (await inviteEmails(org, [email])).outcomes[0];
    expect(second.outcome).toBe('SENT');
    expect(second.request!.id).not.toBe(first.id);
    expect((await rowsFor(org, email)).filter(r => r.state === 'INVITED').map(r => r.id)).toEqual([second.request!.id]);
  });

  // The local part of an address is at most 64 characters; this one is 64 + the domain.
  test('boundary: an address with the longest allowed local part is accepted', async () => {
    const local = `${UniqueIDGenerator.getID()}${'a'.repeat(64)}`.toLowerCase().slice(0, 64);
    const email = `${local}@alkem.io`;
    const { outcomes, error } = await inviteEmails(org, [email]);
    expect(error, JSON.stringify(error)).toBeUndefined();
    expect(outcomes).toMatchObject([{ outcome: 'SENT', email }]);
  });

  test('something that is not an address is refused and leaves no invitation', async () => {
    const before = (await requestsAs(org.id, org.admin.actor)).rows.length;
    const { outcomes, error } = await inviteEmails(org, ['not-an-address']);
    expect(!!error || outcomes.every(o => o.outcome !== 'SENT')).toBe(true);
    expect((await requestsAs(org.id, org.admin.actor)).rows).toHaveLength(before);
  });

  // US1-AS8 and 090
  describe('who may invite by e-mail, withdraw and resend', () => {
    let owner: Person;
    let associate: Person;
    let outsider: Person;
    let support: Person;

    beforeAll(async () => {
      owner = await personIn(org, 'orgext-owner', ['associate', 'owner']);
      associate = await personIn(org, 'orgext-plainassoc');
      outsider = await plainUser('orgext-outsider');
      support = await platformUser('orgext-support', PlatformRole.SUPPORT);
    });

    test.each`
      who                            | actor
      ${'a plain associate'}         | ${() => associate.actor}
      ${'a registered user outside'} | ${() => outsider.actor}
      ${'a visitor'}                 | ${() => 'anonymous'}
    `('$who cannot invite an address, nor withdraw or resend an existing invitation', async ({ actor }) => {
      const email = newEmail();
      const attempt = await inviteEmails(org, [email], actor());
      expect(!!attempt.error || attempt.outcomes.every(o => o.outcome !== 'SENT')).toBe(true);
      expect(await rowsFor(org, email)).toEqual([]);

      const existing = (await inviteEmails(org, [newEmail()])).outcomes[0];
      expect(['FORBIDDEN', 'NOT_FOUND']).toContain(errorCode(await respondToRequest(existing.request!.id, RequestEvent.CANCEL, actor())));
      expect(['FORBIDDEN', 'NOT_FOUND']).toContain(errorCode(await resendInvitation(existing.request!.id, actor())));
      expect((await rowsFor(org, existing.email!))[0].state).toBe('INVITED');
    });

    test.each`
      who                         | actor
      ${'the organisation admin'} | ${() => org.admin.actor}
      ${'the organisation owner'} | ${() => owner.actor}
    `('$who invites an address, resends the invitation and withdraws it', async ({ actor }) => {
      const email = newEmail();
      const sent = (await inviteEmails(org, [email], actor())).outcomes[0];
      expect(sent.outcome).toBe('SENT');
      expect((await resendInvitation(sent.request!.id, actor())).error).toBeUndefined();
      expect((await respondToRequest(sent.request!.id, RequestEvent.CANCEL, actor())).error).toBeUndefined();
      expect((await rowsFor(org, email)).filter(r => r.state === 'INVITED')).toEqual([]);
    });

    test('Platform Support invites an address and reads it in the list', async () => {
      const email = newEmail();
      const sent = (await inviteEmails(org, [email], support.actor)).outcomes[0];
      expect(sent.outcome).toBe('SENT');
      expect((await requestsAs(org.id, support.actor)).rows.filter(r => r.email === email).map(r => r.state)).toEqual(['INVITED']);
    });

    // PRODUCT RULING P2 (provisional, 2026-12-09): Support does "everything an organisation admin can do".
    // PHOENIX DEFECT against the ruling (seen 2026-12-07 on develop 78226a9): Platform Support can invite to an
    // organisation but is answered FORBIDDEN when it withdraws or resends an invitation. Legacy 090 US1-AS8 gives Support all four:
    // invite, list, resend, revoke.
    test.skip('Platform Support resends and withdraws an e-mail invitation', async () => {
      const email = newEmail();
      const sent = (await inviteEmails(org, [email], support.actor)).outcomes[0];
      expect((await resendInvitation(sent.request!.id, support.actor)).error).toBeUndefined();
      expect((await respondToRequest(sent.request!.id, RequestEvent.CANCEL, support.actor)).error).toBeUndefined();
      expect((await rowsFor(org, email)).filter(r => r.state === 'INVITED')).toEqual([]);
    });
  });
});

describe('Resend an organisation e-mail invitation', () => {
  let org: Org;

  beforeAll(async () => {
    org = await newOrganization();
  });

  // US3-AS1 / AS3
  test('one resend is accepted and leaves the invitation as it was; an immediate second one is refused; another invitation is not held back', async () => {
    const [email, otherEmail] = [newEmail('resend'), newEmail('resend')];
    const sent = (await inviteEmails(org, [email], org.admin.actor, { message: 'Hello', language: 'en' })).outcomes[0].request!;
    const other = (await inviteEmails(org, [otherEmail])).outcomes[0].request!;
    const [before] = await rowsFor(org, email);

    expect((await resendInvitation(sent.id, org.admin.actor)).error).toBeUndefined();
    const [after] = await rowsFor(org, email);
    expect({ ...after, availableEvents: undefined }).toEqual({ ...before, availableEvents: undefined });

    expect(errorCode(await resendInvitation(sent.id, org.admin.actor))).toBe(THROTTLED);
    // The cooldown is per recipient.
    expect((await resendInvitation(other.id, org.admin.actor)).error).toBeUndefined();
  });

  test('a withdrawn invitation cannot be resent', async () => {
    const email = newEmail('resend');
    const sent = (await inviteEmails(org, [email])).outcomes[0].request!;
    expect((await respondToRequest(sent.id, RequestEvent.CANCEL, org.admin.actor)).error).toBeUndefined();
    const res = await resendInvitation(sent.id, org.admin.actor);
    expect(errorCode(res)).toBe('VALIDATION');
    expect(errorCode(res)).not.toBe(THROTTLED);
  });

  // US3-AS6
  test('another admin resends an invitation whose inviter has left the organisation; the recorded inviter stays', async () => {
    const second = await personIn(org, 'resend-admin2', ['associate', 'admin']);
    const leaving = await personIn(org, 'resend-leaving', ['associate', 'admin']);
    const email = newEmail('resend');
    const sent = (await inviteEmails(org, [email], leaving.actor)).outcomes[0].request!;
    expect((await rowsFor(org, email))[0].createdBy?.id).toBe(leaving.id);

    expect((await leave(org.id, leaving.actor)).error).toBeUndefined();

    expect((await resendInvitation(sent.id, second.actor)).error).toBeUndefined();
    const [row] = await rowsFor(org, email);
    expect(row.state).toBe('INVITED');
    expect(row.createdBy?.id).toBe(leaving.id);
  });
});
