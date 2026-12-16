/**
 * The support reset of a member's second factor: who may reset whom, what it removes and records, the sessions it
 * ends, and the subscriptions it ends. Plan: ./second-factor-test-plan.md.
 *
 * Phoenix (re-checked 2026-12-14 on server-go develop 3f4861a): `adminResetUserSecondFactor` is served
 * (internal/app/second_factor_reset.go, privilege PLATFORM_SECOND_FACTOR_RESET: Platform Support and Platform Users
 * Admin). `sessionsRevoked` counts the member's Kratos sessions (ledger FC-SECOND-FACTOR-RESET-SESSION-COUNT). The
 * audit entries are read through the API (`auditEntries`). Every platform session is a real sign-in; rooms are Matrix
 * on Phoenix, so the subscription under test is the member's own `notificationsUnreadCount`, fed by contact messages.
 * Needs the Kratos admin port.
 */
import { deleteIdentity, sendContactMessage, setSetting, unwrap } from '@alkemio/tests-lib';
import { GENERIC_MESSAGES, NEUTRAL_ERROR_CODE } from '@functional-api/error-response/error-response.constants';
import { authenticationAuditRows, errorCodes, readServedUser, resetSecondFactor } from './_support/graphql';
import {
  credentialTypes,
  enrolTotp,
  generateRecoveryCodes,
  identitySessions,
  loginWithPassword,
  loginWithTotp,
  secondFactorCredentialsLeft,
} from './_support/kratos';
import { subscribeToUnreadCount, type LiveSubscription } from './_support/live';
import { readMySessionRaw, signIn, signOut } from './_support/sessions';
import { roleUsers, secondFactorCases } from './_support/cases';
import type { ThrowawayUser } from './_support/throwaway';

const throwawayUser = secondFactorCases();
const SECOND_FACTOR_TYPES = ['lookup_secret', 'totp', 'webauthn'];
const DELIVERY_BOUND_MS = 30_000;

/** A member with an authenticator app and recovery codes; the app's secret. */
const enrolledMember = async (tag: string) => {
  const user = await throwawayUser(tag);
  const secret = await enrolTotp((await loginWithPassword(user.email)).sessionToken);
  await generateRecoveryCodes((await loginWithTotp(user.email, secret)).sessionToken);
  return { user, secret };
};

const resetRows = async (userId: string) =>
  (await authenticationAuditRows({ subjectId: userId }, roleUsers().auditReader.actor)).filter(r =>
    r.action.startsWith('second_factor_reset_')
  );

/** `member` accepts contact messages: each one lands in the member's inbox and moves the unread count. */
const acceptMessages = async (member: ThrowawayUser) =>
  unwrap(await setSetting(member.userId, 'core', 'email_contact', true, member.actor), 'accept contact messages');

const messageTo = async (member: ThrowawayUser, poster: ThrowawayUser) =>
  unwrap(await sendContactMessage(member.userId, 'second factor', poster.actor), 'contact message');

/** The subscription delivers the count after `poster`'s message: it is live before the action. */
const expectLive = async (sub: LiveSubscription, member: ThrowawayUser, poster: ThrowawayUser) => {
  const before = sub.pushes.length;
  await messageTo(member, poster);
  await vi.waitFor(() => expect(sub.pushes.length).toBeGreaterThan(before), {
    timeout: DELIVERY_BOUND_MS,
    interval: 250,
  });
};

/** The next message is not delivered and the socket closes with `code`. */
const expectClosedOnNextMessage = async (
  sub: LiveSubscription,
  member: ThrowawayUser,
  poster: ThrowawayUser,
  code: number
) => {
  const before = sub.pushes.length;
  await messageTo(member, poster);
  await vi.waitFor(
    () =>
      expect(
        sub.closeCode(),
        `the socket is still open, and delivered ${sub.pushes.length - before} more push(es) after the action`
      ).toBeDefined(),
    { timeout: DELIVERY_BOUND_MS, interval: 250 }
  );
  expect(sub.closeCode()).toBe(code);
  expect(sub.pushes.length).toBe(before);
};

describe('Second factor — support reset', () => {
  // The legacy title also named "the fence" and the subscriptions. The fence was three fabricated sessions begun one
  // second before, at and after the reset's marker; Phoenix sessions are real sign-ins, so the case proves the two
  // sides it can reach: every session from before the reset is refused, and a sign-in after it is served. The
  // subscription and the role each row names are the two cases after this one.
  test('US2-AS5 Platform Support resets an enrolled member: credentials and sessions end; a later sign-in is served; two audit rows', async () => {
    const { user: member, secret } = await enrolledMember('reset');
    const support = roleUsers().support;
    const before = await credentialTypes(member.identityId);
    expect(before).toEqual(expect.arrayContaining(['lookup_secret', 'totp']));

    // Two platform sessions from before the reset: the password one (made before enrolment) and a second-factor one.
    const withSecondFactor = await signIn({ email: member.email, second: { totpSecret: secret } });
    for (const session of [member.session, withSecondFactor]) {
      expect((await readMySessionRaw(session)).status).toBe(200);
    }
    const sessionsBefore = await identitySessions(member.identityId);
    expect(sessionsBefore.length).toBeGreaterThan(0);

    const reset = await resetSecondFactor(member.userId, support.actor, { invalidatePassword: false });
    const result = reset.body.data?.adminResetUserSecondFactor;
    expect(result, reset.raw).toBeDefined();
    expect([...result!.removedCredentialTypes].sort()).toEqual(before.filter(t => SECOND_FACTOR_TYPES.includes(t)));
    expect(result!.passwordInvalidated).toBe(false);
    // FC-SECOND-FACTOR-RESET-SESSION-COUNT: the member's active Kratos sessions the reset ended.
    expect(result!.sessionsRevoked).toBe(sessionsBefore.length);

    expect(await secondFactorCredentialsLeft(member.identityId)).toEqual([]);
    expect(await identitySessions(member.identityId)).toEqual([]);

    // Cut off: each is answered as signed out on its next request, on the BFF and on GraphQL.
    for (const session of [member.session, withSecondFactor]) {
      expect((await readMySessionRaw(session)).status).toBe(401);
      const served = await readServedUser({ session });
      expect(served.status).toBe(401);
      expect(errorCodes(served)).toEqual(['UNAUTHENTICATED']);
    }
    // A sign-in after the reset is served, with the password alone: no factor is left to ask for.
    const after = await signIn({ email: member.email });
    const served = await readServedUser({ session: after });
    expect(served.body.data?.viewer, served.raw).toMatchObject({
      id: member.userId,
      session: { authenticated: true, authMethods: ['password'] },
    });

    const rows = await resetRows(member.userId);
    expect(rows.map(r => r.action)).toEqual(['second_factor_reset_started', 'second_factor_reset_completed']);
    expect(rows.map(r => r.outcome)).toEqual(['requested', 'completed']);
    for (const row of rows) expect(row.initiatorId).toBe(support.id);
    expect(rows[0].correlationId).toBeTruthy();
    expect(rows[1].correlationId).toBe(rows[0].correlationId);
    expect(rows[0].payload).toMatchObject({ invalidatePassword: false });
    expect(rows[1].payload).toMatchObject({
      removedCredentialTypes: result!.removedCredentialTypes,
      sessionsRevoked: result!.sessionsRevoked,
      passwordInvalidated: false,
    });
    expect(JSON.stringify(rows.map(r => r.payload))).not.toContain(member.email);
  });

  // PHOENIX DEFECT (seen 2026-12-14 on develop 3f4861a): the member's second-factor session held an open
  // `notificationsUnreadCount` subscription; Platform Support reset the member (the same session then answered 401
  // on its next request); a contact message was sent to the member. The socket stayed open for 30 s and delivered the
  // new unread count, where the rule (US2-AS5, R11) says the reset ends the member's subscriptions: closed with 4401,
  // nothing more delivered. A socket is admitted once and then ends only at its session's expiry
  // (internal/adapter/graphql/server.go admitSocket); a push is read under the actor without the session.
  // Knowledge: docs/qa/server-rebuild/knowledge/second-factor.md 2FA-03; question Q41, open with the Security Lead since 2026-12-15.
  test.skip('US2-AS5 an open subscription of the reset member delivers nothing more and closes with 4401', async () => {
    const { user: member, secret } = await enrolledMember('resetsub');
    const poster = await throwawayUser('poster');
    await acceptMessages(member);
    const session = await signIn({ email: member.email, second: { totpSecret: secret } });
    const sub = await subscribeToUnreadCount(session.cookieHeader);
    try {
      await expectLive(sub, member, poster);

      const reset = await resetSecondFactor(member.userId, roleUsers().support.actor, { invalidatePassword: false });
      expect(reset.body.data?.adminResetUserSecondFactor, reset.raw).toBeDefined();
      // Control: the session itself is cut off.
      expect((await readMySessionRaw(session)).status).toBe(401);

      await expectClosedOnNextMessage(sub, member, poster, 4401);
    } finally {
      sub.dispose();
    }
  });

  // PHOENIX DEFECT (seen 2026-12-14 on develop 3f4861a): Platform Support reset one member and Platform Users Admin
  // another; all four audit entries came back with initiatorRole "platform_admin", where the rule (US2-AS5 audit, D6)
  // says the rows name the role the reset was made under (`platform_support`, `platform_users_admin`). The service
  // writes one fixed value (internal/app/second_factor_reset.go: InitiatorRole: audit.InitiatorPlatformAdmin). The
  // same finding stands for platform role assignments (platform-roles/audit-records.it-spec.ts, FR-025).
  // Issue: alkem-io/server-go#235 (filed 2026-12-15; product ruling of 2026-12-15: file).
  test.skip('US2-AS5 D6 both rows of a reset name the role it was made under', async () => {
    const { user: bySupport } = await enrolledMember('rolesupport');
    const { user: byUsersAdmin } = await enrolledMember('roleusers');
    for (const [member, role, name] of [
      [bySupport, roleUsers().support, 'platform_support'],
      [byUsersAdmin, roleUsers().usersAdmin, 'platform_users_admin'],
    ] as const) {
      const reset = await resetSecondFactor(member.userId, role.actor, { invalidatePassword: false });
      expect(reset.body.data?.adminResetUserSecondFactor, reset.raw).toBeDefined();
      const rows = await resetRows(member.userId);
      expect(rows).toHaveLength(2);
      for (const row of rows) expect(row).toMatchObject({ initiatorId: role.id, initiatorRole: name });
    }
  });

  test('D6 Platform Users Admin may reset; Platform Settings Admin is refused with no row', async () => {
    const { user: member } = await enrolledMember('roles');

    const refused = await resetSecondFactor(member.userId, roleUsers().settingsAdmin.actor, {
      invalidatePassword: false,
    });
    expect(errorCodes(refused)).toEqual(['FORBIDDEN']);
    expect(await resetRows(member.userId)).toEqual([]);
    expect(await credentialTypes(member.identityId)).toContain('totp');

    const usersAdmin = roleUsers().usersAdmin;
    const allowed = await resetSecondFactor(member.userId, usersAdmin.actor, { invalidatePassword: false });
    expect(allowed.body.data?.adminResetUserSecondFactor.removedCredentialTypes, allowed.raw).toContain('totp');
    expect(await credentialTypes(member.identityId)).not.toContain('totp');
    const rows = await resetRows(member.userId);
    expect(rows.map(r => r.action)).toEqual(['second_factor_reset_started', 'second_factor_reset_completed']);
    for (const row of rows) expect(row.initiatorId).toBe(usersAdmin.id);
  });

  test('US2-AS7 a self-target and a user whose record links no identity are refused, with no row', async () => {
    const support = roleUsers().support;
    const selfRowsBefore = (await resetRows(support.id)).length;
    const self = await resetSecondFactor(support.id, support.actor, { invalidatePassword: false });
    expect(self.body.data?.adminResetUserSecondFactor).toBeFalsy();
    // The self-target guard, not the privilege check: the role case above proves the support role holds the
    // privilege. The guard's refusal is the generic one, word for word what a caller without the privilege reads.
    expect(errorCodes(self)).toEqual(['FORBIDDEN']);
    expect(self.body.errors?.[0]?.message, 'refusal carries the generic sentence').toBe(GENERIC_MESSAGES.FORBIDDEN);
    expect((await resetRows(support.id)).length).toBe(selfRowsBefore);

    // Phoenix has no user without an identity from the start (a user exists because an identity registered). The
    // record stops linking one when the identity is deleted at Kratos: core retires the link, and from then on the
    // user's own session is answered as signed out — which is how the case knows the link is gone.
    const unlinked = await throwawayUser('unlinked');
    await deleteIdentity(unlinked.identityId);
    await vi.waitFor(async () => expect((await readServedUser(unlinked.actor)).status).toBe(401), {
      timeout: 30_000,
      interval: 500,
    });
    const answer = await resetSecondFactor(unlinked.userId, support.actor, { invalidatePassword: false });
    expect(answer.body.data?.adminResetUserSecondFactor).toBeFalsy();
    expect(errorCodes(answer)).toEqual([NEUTRAL_ERROR_CODE]);
    expect(await resetRows(unlinked.userId)).toEqual([]);
  });

  // PHOENIX DEFECT (seen 2026-12-14 on develop 3f4861a): a member's session held an open `notificationsUnreadCount`
  // subscription and was then signed out at the BFF (GET /api/auth/oidc/logout; the session answered 401 afterwards);
  // a contact message was sent to the member. The socket stayed open for 30 s and delivered the new unread count,
  // where the rule (D37, R11) says a subscription whose session record is gone is closed with 4401 and delivers
  // nothing. Same cause as the reset case above.
  // Knowledge: docs/qa/server-rebuild/knowledge/second-factor.md 2FA-03; question Q41, open with the Security Lead since 2026-12-15.
  test.skip('D37 a subscription whose session record is gone is closed with 4401 and delivers nothing', async () => {
    const member = await throwawayUser('dropped');
    const poster = await throwawayUser('dposter');
    await acceptMessages(member);
    // Its own sign-in, ended at the BFF: the sign-out destroys the session record.
    const session = await signIn({ email: member.email });
    const sub = await subscribeToUnreadCount(session.cookieHeader);
    try {
      await expectLive(sub, member, poster);
      await signOut(session);
      expect((await readMySessionRaw(session)).status).toBe(401);
      await expectClosedOnNextMessage(sub, member, poster, 4401);
    } finally {
      sub.dispose();
    }
  });
});
