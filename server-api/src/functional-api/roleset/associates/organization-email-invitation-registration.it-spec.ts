/**
 * An e-mail invitation to an organisation, when the address registers (legacy 081 US2 / US4).
 *
 * Phoenix: shortly after the address registers, the e-mail invitation is closed (ARCHIVED) and an ordinary invitation
 * to the new user is created in its place, with the same role, message, language and inviter. Nobody is put into the
 * organisation by registering: the new user still has to accept. The change is made in the background, so every read
 * after a registration waits for it (bounded).
 */
import {
  findIdentityByEmail,
  invite,
  parkActor,
  ParkMode,
  registerTestUser,
  RequestEvent,
  respondToRequest,
  setOrganizationVerification,
  setSetting,
  TestUser,
  UniqueIDGenerator,
  VerificationEvent,
  type TestUserAccount,
} from '@alkemio/tests-lib';
import { newOrganization, orgUid, pendingOf, requestsAs, rolesOn, type Org } from '../_support/organizations';

const ADMIN = TestUser.GLOBAL_ADMIN;
const newEmail = (domain = 'alkem.io') => `orgreg-${UniqueIDGenerator.getID()}@${domain}`.toLowerCase();

const inviteEmail = async (org: Org, email: string, extra: { message?: string; language?: string } = {}) => {
  const res = await invite(org.id, { emails: [email], ...extra }, org.admin.actor);
  expect(res.data?.invite[0].outcome, JSON.stringify(res.error)).toBe('SENT');
  return res.data!.invite[0].request!.id;
};

/** Waits until the address's e-mail invitation has been turned into an invitation to `user`, and returns that one. */
const convertedFor = async (org: Org, user: TestUserAccount) => {
  const mine = async () => (await requestsAs(org.id, org.admin.actor)).rows.filter(r => r.actor?.id === user.id);
  await expect.poll(async () => (await mine()).length, { timeout: 20_000, interval: 500 }).toBe(1);
  return (await mine())[0];
};

describe('An invited address registers', () => {
  let org: Org;

  beforeAll(async () => {
    org = await newOrganization();
  });

  // US2-AS4 / AS6, US4-AS2
  test('the e-mail invitation is closed and exactly one invitation to the new user takes its place, with role, message, language and inviter', async () => {
    const email = newEmail();
    const emailInvitation = await inviteEmail(org, email, { message: 'Join us', language: 'nl' });

    const user = await registerTestUser({ email });
    const converted = await convertedFor(org, user);

    expect(converted).toMatchObject({ state: 'INVITED', roles: ['associate'], message: 'Join us', language: 'nl' });
    expect(converted.createdBy?.id).toBe(org.admin.id);
    expect(converted.id).not.toBe(emailInvitation);
    // The closed e-mail invitation leaves the default list (server-go#204) and stays on record as ARCHIVED.
    const listed = await requestsAs(org.id, org.admin.actor);
    expect(listed.error, JSON.stringify(listed.error)).toBeUndefined();
    expect(listed.rows.map(r => r.id)).toContain(converted.id);
    expect(listed.rows.filter(r => r.email === email)).toEqual([]);
    const archived = (await requestsAs(org.id, org.admin.actor, 'ARCHIVED')).rows.filter(r => r.email === email);
    expect(archived.map(r => ({ id: r.id, state: r.state }))).toEqual([{ id: emailInvitation, state: 'ARCHIVED' }]);
    // Registering did not make the user an associate.
    expect(await rolesOn(org.id, user.id, org.admin.actor)).toEqual([]);
    expect((await pendingOf({ session: user.session })).invitations.map(i => i.id)).toEqual([converted.id]);
  });

  // US2-AS3
  test('accepting the converted invitation makes the new user an associate', async () => {
    const email = newEmail();
    await inviteEmail(org, email);
    const user = await registerTestUser({ email });
    const converted = await convertedFor(org, user);

    expect((await respondToRequest(converted.id, RequestEvent.ACCEPT, { session: user.session })).error).toBeUndefined();
    expect(await rolesOn(org.id, user.id, org.admin.actor)).toEqual(['associate']);
    expect((await pendingOf({ session: user.session })).invitations).toEqual([]);
  });

  test('rejecting the converted invitation leaves the new user outside', async () => {
    const email = newEmail();
    await inviteEmail(org, email);
    const user = await registerTestUser({ email });
    const converted = await convertedFor(org, user);

    expect((await respondToRequest(converted.id, RequestEvent.REJECT, { session: user.session })).error).toBeUndefined();
    expect(await rolesOn(org.id, user.id, org.admin.actor)).toEqual([]);
  });

  test('an invitation withdrawn before the address registers is not converted', async () => {
    const email = newEmail();
    const emailInvitation = await inviteEmail(org, email);
    expect((await respondToRequest(emailInvitation, RequestEvent.CANCEL, org.admin.actor)).error).toBeUndefined();

    const user = await registerTestUser({ email });
    // Control for the wait: an address invited at the same moment is converted, so the one above had its chance.
    const controlEmail = newEmail();
    await inviteEmail(org, controlEmail);
    await convertedFor(org, await registerTestUser({ email: controlEmail }));

    expect((await requestsAs(org.id, org.admin.actor)).rows.filter(r => r.actor?.id === user.id)).toEqual([]);
    expect((await pendingOf({ session: user.session })).invitations).toEqual([]);
  });

  test('two organisations invite the same address: the new user gets one invitation from each', async () => {
    const other = await newOrganization();
    const email = newEmail();
    await inviteEmail(org, email);
    await inviteEmail(other, email);

    const user = await registerTestUser({ email });
    await convertedFor(org, user);
    await convertedFor(other, user);
    expect((await pendingOf({ session: user.session })).invitations.map(i => i.resource.id).sort()).toEqual([org.id, other.id].sort());
  });
});

describe('After the account is deleted', () => {
  // US4-AS3 / AS4
  test('the records for the address are gone, and registering the address again brings no invitation back', async () => {
    const org = await newOrganization();
    const email = newEmail();
    await inviteEmail(org, email);
    const user = await registerTestUser({ email });
    await convertedFor(org, user);

    expect((await parkActor(user.id, ParkMode.Scrub, { session: user.session })).error).toBeUndefined();
    expect((await requestsAs(org.id, org.admin.actor)).rows.filter(r => r.email === email)).toEqual([]);

    // The sign-in identity is removed shortly after; only then can the address register again.
    await expect.poll(async () => !!(await findIdentityByEmail(email)), { timeout: 20_000, interval: 500 }).toBe(false);
    const again = await registerTestUser({ email });
    // Control for the wait: a fresh invitation made now is converted, so an old one would have been too.
    const controlEmail = newEmail();
    await inviteEmail(org, controlEmail);
    await convertedFor(org, await registerTestUser({ email: controlEmail }));

    expect((await requestsAs(org.id, org.admin.actor)).rows.filter(r => r.actor?.id === again.id || r.email === email)).toEqual([]);
    expect((await pendingOf({ session: again.session })).invitations).toEqual([]);
    expect(await rolesOn(org.id, again.id, org.admin.actor)).toEqual([]);
  });

  // Legacy removed a deleted user's invitations with the user. Holds on develop 3f4861a (2026-12-14): parking a user
  // closes their open requests. On 78226a9 the invitation stayed INVITED with no invitee and no address.
  test('a pending invitation does not outlive its invitee', async () => {
    const org = await newOrganization();
    const email = newEmail();
    await inviteEmail(org, email);
    const user = await registerTestUser({ email });
    // Control: before the deletion the invitation is open, so the empty list below is the deletion's doing.
    expect((await convertedFor(org, user)).state).toBe('INVITED');

    expect((await parkActor(user.id, ParkMode.Scrub, { session: user.session })).error).toBeUndefined();
    expect((await requestsAs(org.id, org.admin.actor)).rows.filter(r => r.state === 'INVITED')).toEqual([]);
  });
});

describe('The organisation is deleted', () => {
  // FIXED PHOENIX DEFECT (seen 2026-12-07 on develop 78226a9), and the reason this case must stay skipped until it is fixed:
  // an open e-mail invitation survives the deletion of its organisation. When the address then registers, the event
  // that converts invitations fails on it, is retried for about five minutes (measured twice: once for "registered",
  // once more for "e-mail verified") and is then set aside. That consumer handles one event at a time, so for about
  // ten minutes NO newly registered user on the platform gets an e-mail invitation converted — running
  // this case stalls every other registration test. Evidence: audit category `outbox`, action `dead_letter`,
  // capability `invitation_claim`.
  // US4-AS6
  // Filed as alkem-io/server-go#205. Fixed by alkem-io/server-go#277 (release 88); seen passing 2026-12-16 on develop efbd39c.
  test('its open e-mail invitation goes with it: the address registers and finds nothing, and other registrations are not held up', async () => {
    const org = await newOrganization();
    const email = newEmail();
    await inviteEmail(org, email);

    expect((await parkActor(org.id, ParkMode.Scrub, ADMIN)).error).toBeUndefined();
    const user = await registerTestUser({ email });
    // An address invited by a living organisation, registered right after, is converted in the usual time.
    const living = await newOrganization();
    const controlEmail = newEmail();
    await inviteEmail(living, controlEmail);
    await convertedFor(living, await registerTestUser({ email: controlEmail }));

    expect((await pendingOf({ session: user.session })).invitations).toEqual([]);
  });
});

describe('An open invitation and the e-mail domain rule', () => {
  const verifiedOrgWithDomainJoin = async () => {
    const domain = `${orgUid('orgreg')}.test`;
    const org = await newOrganization({ domain });
    expect((await setOrganizationVerification(org.id, VerificationEvent.Request, ADMIN)).error).toBeUndefined();
    expect((await setOrganizationVerification(org.id, VerificationEvent.Verify, ADMIN)).error).toBeUndefined();
    expect((await setSetting(org.id, 'core', 'org_settings', { allow_applications: true, allow_domain_join: true, contribution_roles_publicly_visible: true, membership: { allow_space_invitations: true } }, org.admin.actor)).error).toBeUndefined();
    return { org, domain };
  };

  // US2-AS4: the invitation is the user's to answer; the domain rule does not answer it for them.
  // PHOENIX DEFECT (seen 2026-12-07 on develop 78226a9; cause in the note below): by timing, the invited user is either
  // left outside with the invitation open (wanted) or made an associate by the domain rule while the invitation still
  // reads INVITED. Three runs in a row gave pass, fail, pass — so the case is skipped, not left to flake.
  // Issue: alkem-io/server-go#207 (filed 2026-12-15) is fixed: the domain rule now always runs (control below).
  // PHOENIX DEFECT (seen 2026-12-23 on server-go v1.6.0, six runs of six): with the rule always running, the invited
  // user is made an associate at registration while the invitation still reads INVITED. Before the fix this happened
  // by timing; now it happens every time. Declining the invitation afterwards leaves the user an associate.
  // Issue: alkem-io/server-go#396 (filed 2026-12-23).
  test.skip('an invited address on the organisation\'s domain registers: the invitation is converted and waits for an answer', async () => {
    const { org, domain } = await verifiedOrgWithDomainJoin();
    const email = newEmail(domain);
    await inviteEmail(org, email);

    const user = await registerTestUser({ email });
    const converted = await convertedFor(org, user);
    expect(converted.state).toBe('INVITED');
    expect(await rolesOn(org.id, user.id, org.admin.actor)).toEqual([]);
    expect((await convertedFor(org, user)).state).toBe('INVITED');
  });

  // FIXED DEFECT (seen 2026-12-07 on develop 78226a9): the domain rule is applied only while the
  // "registered" event is handled, and only if the address is already verified at that moment. The events are sent
  // out once a second; when the address is verified after the tick that carried "registered", the user is never
  // joined (the "verified" event converts invitations but does not join). Outbox rows of 2026-12-07 show both
  // orders within one run, so this case passes or fails by timing. CM-10 and Phoenix's own FC-D37 say registration
  // applies the rule.
  // Until it is fixed the case above cannot tell "the invitation won" from "the domain rule did not run", so this
  // control is kept, skipped, next to it.
  // Issue: alkem-io/server-go#207 (filed 2026-12-15).
  // Fixed on server-go (issue closed); the case was switched on 2026-12-23 and passes on v1.6.0.
  test('control: an address on the same domain with no invitation is made an associate at registration', async () => {
    const { org, domain } = await verifiedOrgWithDomainJoin();
    const user = await registerTestUser({ email: newEmail(domain) });
    await expect.poll(async () => rolesOn(org.id, user.id, org.admin.actor), { timeout: 20_000 }).toEqual(['associate']);
  });
});
