/**
 * The requirement: the platform and organisation rules, grace, refusal per transport, who is never evaluated, and
 * the two ways a covered member keeps to pass the second step (D55). Plan: ./second-factor-test-plan.md.
 *
 * Phoenix (re-checked 2026-12-14 on server-go develop 3f4861a): one switch, `setSecondFactorRequirement(id,
 * required)`, for the platform and for an organisation (internal/app/second_factor_settings.go); the status is
 * `viewer.secondFactorRequirement`; a refusal is the gateway's 403 SECOND_FACTOR_REQUIRED
 * (internal/adapter/http/middleware/auth.go). Every session here is a real sign-in through the BFF, so the count of
 * second-step ways a session holds is the one the server read from Kratos at that sign-in — the legacy track had to
 * state it. The audit entries are read through the API (`auditEntries`).
 *
 * What stays out of reach: everything PAST a rule's deadline. The deadline is the switch-on time plus 14 days, the
 * switch-on time is written by the mutation only, and the legacy harness aged it by SQL, which specs here may not
 * do. The three legacy cases that cross the deadline are kept skipped under their titles, written against Phoenix
 * and never run; the half of each that lies in grace runs in a case of its own, named "in grace".
 *
 * The platform rule is switched on in grace only and switched off again in `finally`; every other case uses an
 * organisation rule on a throwaway organisation.
 */
import type { GraphqlActor } from '@alkemio/tests-lib';
import {
  authenticationAuditRows,
  errorCodes,
  readOrganizationSecondFactorRequired,
  readSecondFactorRequirement,
  readServedUser,
  resetSecondFactor,
  setOrganizationRule,
  setPlatformRule,
  type SecondFactorRequirement,
} from './_support/graphql';
import {
  disableRecoveryCodes,
  enrolTotp,
  generateRecoveryCodes,
  loginWithPassword,
  loginWithTotp,
  secondFactorCredentialsLeft,
} from './_support/kratos';
import { subscribeToUnreadCount } from './_support/live';
import { ageRuleSince } from './_support/phoenix-gap';
import { readMySessionRaw, signIn } from './_support/sessions';
import { joinAsAssociate, withThrowawayOrganization, type ThrowawayUser } from './_support/throwaway';
import { roleUsers, secondFactorCases } from './_support/cases';

const throwawayUser = secondFactorCases();
const GRACE_MS = 14 * 24 * 60 * 60 * 1000;
const SKEW_MS = 60_000;
const DELIVERY_BOUND_MS = 30_000;
const UNCOVERED: SecondFactorRequirement = { covered: false, deadline: null, satisfied: false, secondWayNeeded: false };

/** An authenticator app, enrolled on a password session; its secret. */
const enrolAuthenticator = async (user: ThrowawayUser): Promise<string> =>
  enrolTotp((await loginWithPassword(user.email)).sessionToken);

/**
 * An authenticator app and recovery codes: two ways. Returns the app's secret and the second-factor Kratos session
 * that generated the codes, which may remove them again.
 */
const enrolAuthenticatorAndCodes = async (user: ThrowawayUser): Promise<{ secret: string; kratosSession: string }> => {
  const secret = await enrolAuthenticator(user);
  const { sessionToken } = await loginWithTotp(user.email, secret);
  await generateRecoveryCodes(sessionToken);
  return { secret, kratosSession: sessionToken };
};

/** A platform session of a sign-in that completed the second step with the authenticator app. */
const signInWithSecondFactor = async (user: ThrowawayUser, secret: string): Promise<GraphqlActor> => ({
  session: await signIn({ email: user.email, second: { totpSecret: secret } }),
});

const requirementOf = async (actor: GraphqlActor) => {
  const answer = await readSecondFactorRequirement(actor);
  expect(answer.body.errors, answer.raw).toBeUndefined();
  return answer.body.data!.viewer.secondFactorRequirement;
};

/**
 * `'refused'` when the server answers SECOND_FACTOR_REQUIRED, otherwise the user it served: a session it rejected or
 * read as anonymous is not "not refused".
 */
const servedAs = async (actor: GraphqlActor): Promise<string | null> => {
  const answer = await readServedUser(actor);
  if (errorCodes(answer).includes('SECOND_FACTOR_REQUIRED')) return 'refused';
  const viewer = answer.body.data?.viewer;
  return viewer?.session.authenticated ? viewer.id : null;
};

/** The `configuration_changed` entries of the platform rule since `from`, or of one organisation's rule. */
const ruleRows = async (scope: { organizationId: string } | { platformSince: Date }) => {
  const rows = await authenticationAuditRows(
    'organizationId' in scope
      ? { subjectId: scope.organizationId, action: 'configuration_changed' }
      : { from: scope.platformSince, action: 'configuration_changed' },
    roleUsers().auditReader.actor
  );
  return rows.filter(r => r.payload?.scope === ('organizationId' in scope ? 'organization' : 'platform'));
};

describe('Second factor — the requirement', () => {
  // Phoenix serves no read of the platform's security block (the legacy read gate, D35, has nothing to gate) and
  // writes no second, `platform_configuration` entry for the switch; the mutation returns the platform's id, not the
  // switch-on time, so the entry's `since` is checked against the deadline a role holder reads. The entry's
  // `initiatorRole` is "platform_admin" for every platform role: see reset.it-spec.ts for that defect.
  test('US4-AS1 D25 D35 the platform rule, switched on in grace: audit rows, the read gate, a role holder covered', async () => {
    const { settingsAdmin, support } = roleUsers();
    // The case switches the rule on from off, and back off when it ends. It never starts from on: on a stack where
    // the rule is live, switching it off would lift it for everyone. A platform role holder reads the rule on
    // themselves.
    if ((await requirementOf(settingsAdmin.actor)).covered) {
      throw new Error('second-factor: the platform rule is already on here; this case needs a stack where it is off');
    }
    const startedAt = new Date(Date.now() - SKEW_MS);
    let switchedOff = false;
    try {
      const rowsBefore = (await ruleRows({ platformSince: startedAt })).length;

      const on = await setPlatformRule(true, settingsAdmin.actor);
      expect(on.body.errors, on.raw).toBeUndefined();
      const rows = await ruleRows({ platformSince: startedAt });
      expect(rows).toHaveLength(rowsBefore + 1);
      expect(rows.at(-1)!).toMatchObject({
        initiatorId: settingsAdmin.id,
        payload: { scope: 'platform', from: false, to: true },
      });
      const since = Date.parse(rows.at(-1)!.payload.since);
      expect(since).toBeGreaterThanOrEqual(startedAt.getTime());
      expect(since).toBeLessThanOrEqual(Date.now() + SKEW_MS);

      // On→on is accepted and is no transition.
      const again = await setPlatformRule(true, settingsAdmin.actor);
      expect(again.body.errors, again.raw).toBeUndefined();
      expect(await ruleRows({ platformSince: startedAt })).toHaveLength(rowsBefore + 1);

      // A plain member may not switch it: refused, no row, still on.
      const member = await throwawayUser('reader');
      const byMember = await setPlatformRule(false, member.actor);
      expect(errorCodes(byMember), byMember.raw).toEqual(['FORBIDDEN']);
      expect(await ruleRows({ platformSince: startedAt })).toHaveLength(rowsBefore + 1);
      expect((await requirementOf(settingsAdmin.actor)).covered).toBe(true);
      // The platform rule covers role holders only.
      expect(await requirementOf(member.actor)).toEqual(UNCOVERED);

      // A role holder's sign-in is covered, in grace: the deadline is the entry's switch-on time plus the grace.
      const status = await requirementOf(support.actor);
      expect(status).toMatchObject({ covered: true, satisfied: false });
      expect(Date.parse(status.deadline!)).toBe(since + GRACE_MS);
      expect(await servedAs(support.actor)).toBe(support.id);
    } finally {
      // Off again through the API, which records the transition.
      const off = await setPlatformRule(false, settingsAdmin.actor).catch(() => undefined);
      switchedOff = off !== undefined && off.body.errors === undefined && off.body.data != null;
    }
    // Checked after the case's own outcome, which a throw in `finally` would mask.
    if (!switchedOff) {
      throw new Error(
        'second-factor: switching the platform rule off through the API failed — it is still ON for every platform role holder; switch it off by hand (setSecondFactorRequirement on the platform, as a Platform Settings Admin)'
      );
    }
    const rows = await ruleRows({ platformSince: startedAt });
    expect(rows.at(-1)!.payload).toMatchObject({ scope: 'platform', from: true, to: false });
    expect((await requirementOf(settingsAdmin.actor)).covered).toBe(false);
  });

  test('US4-AS2 D25 the organisation rule covers owner, admin and associate; only its admin switches it; off uncovers; each transition is one row', async () => {
    const admin = await throwawayUser('orgadmin');
    const associate = await throwawayUser('associate');
    await withThrowawayOrganization({ admin, associates: [associate] }, async org => {
      const startedAt = Date.now();
      const on = await setOrganizationRule(org.id, true, admin.actor);
      expect(on.body.data?.setSecondFactorRequirement, on.raw).toBe(org.id);
      expect(await readOrganizationSecondFactorRequired(org.id, admin.actor)).toBe(true);

      const [switchedOn] = await ruleRows({ organizationId: org.id });
      // The organisation's own admin holds no platform role: `self`.
      expect(switchedOn).toMatchObject({
        subjectId: org.id,
        initiatorId: admin.userId,
        initiatorRole: 'self',
        payload: { scope: 'organization', from: false, to: true },
      });
      const since = Date.parse(switchedOn.payload.since);
      expect(since).toBeGreaterThanOrEqual(startedAt - SKEW_MS);
      expect(since).toBeLessThanOrEqual(Date.now() + SKEW_MS);

      // The creator is the organisation's admin and associate (a new organisation has no owner on Phoenix, FC-D02a).
      for (const person of [admin, associate]) {
        const status = await requirementOf(person.actor);
        expect(status.covered, person.email).toBe(true);
        expect(Date.parse(status.deadline!)).toBe(since + GRACE_MS);
        expect(status.satisfied).toBe(false);
      }

      // An associate is covered but may not switch the rule: refused, no row, still on.
      const byAssociate = await setOrganizationRule(org.id, false, associate.actor);
      expect(errorCodes(byAssociate), byAssociate.raw).toEqual(['FORBIDDEN']);
      expect(await ruleRows({ organizationId: org.id })).toHaveLength(1);
      expect(await readOrganizationSecondFactorRequired(org.id, admin.actor)).toBe(true);

      // On→on is accepted and is no transition.
      expect((await setOrganizationRule(org.id, true, admin.actor)).body.errors).toBeUndefined();
      expect(await ruleRows({ organizationId: org.id })).toHaveLength(1);

      expect((await setOrganizationRule(org.id, false, admin.actor)).body.errors).toBeUndefined();
      const rows = await ruleRows({ organizationId: org.id });
      expect(rows).toHaveLength(2);
      expect(rows[1].payload).toMatchObject({ from: true, to: false });
      expect(await requirementOf(associate.actor)).toEqual(UNCOVERED);
    });
  });

  test('US4-AS3 US2-AS8 US4-AS5 US4-AS8 in grace: a covered member is served, a reset does not move the deadline, a late joiner is covered at once, nobody outside the rule is', async () => {
    const admin = await throwawayUser('rulesadmin');
    const member = await throwawayUser('covered');
    const lateJoiner = await throwawayUser('late');
    const uncovered = await throwawayUser('uncovered');
    const uncoveredEnrolled = await throwawayUser('uncenrolled');
    await enrolAuthenticator(member);
    const uncoveredSecret = await enrolAuthenticator(uncoveredEnrolled);

    await withThrowawayOrganization({ admin, associates: [member] }, async org => {
      expect((await setOrganizationRule(org.id, true, admin.actor)).body.errors).toBeUndefined();

      // In grace, covered and not yet satisfied: served all the same.
      const grace = await requirementOf(member.actor);
      expect(grace).toMatchObject({ covered: true, satisfied: false });
      expect(Date.parse(grace.deadline!)).toBeGreaterThan(Date.now());
      expect(await servedAs(member.actor)).toBe(member.userId);
      const hint = await readMySessionRaw(member.session);
      expect(hint.status).toBe(200);
      // Never the whole body in a failure message: it holds the id token.
      expect(hint.body?.second_factor_required).toBe(false);

      // A reset in grace does not shorten the grace: the member's next sign-in is served, with the same deadline.
      const reset = await resetSecondFactor(member.userId, roleUsers().support.actor, { invalidatePassword: false });
      expect(reset.body.errors, reset.raw).toBeUndefined();
      const afterReset = { session: await signIn({ email: member.email }) };
      expect(await servedAs(afterReset)).toBe(member.userId);
      expect(await requirementOf(afterReset)).toMatchObject({ covered: true, deadline: grace.deadline });

      // A late joiner is covered on the very next request. The session is read once right before the grant, so
      // whatever the server remembers about it is fresh when the grant lands.
      expect(await requirementOf(lateJoiner.actor)).toEqual(UNCOVERED);
      await joinAsAssociate(org.id, lateJoiner, admin.actor);
      expect(await requirementOf(lateJoiner.actor)).toMatchObject({ covered: true, deadline: grace.deadline });

      // Covered by no rule — never covered, enrolled or not, whatever the sign-in.
      const uncoveredSecondFactor = await signInWithSecondFactor(uncoveredEnrolled, uncoveredSecret);
      for (const [person, actor] of [
        [uncovered, uncovered.actor],
        [uncoveredEnrolled, uncoveredEnrolled.actor],
        [uncoveredEnrolled, uncoveredSecondFactor],
      ] as const) {
        expect(await servedAs(actor), person.email).toBe(person.userId);
        expect((await requirementOf(actor)).covered, person.email).toBe(false);
      }
    });
  });

  // PHOENIX GAP (re-checked 2026-12-14 on develop 3f4861a): crossing the deadline needs the rule's switch-on time
  // moved 15 days back, and nothing in the API does that (`ageRuleSince`, _support/phoenix-gap.ts); the legacy case
  // did it by SQL, which specs here may not. Written against Phoenix and never run. Left out because they cannot be
  // built at all on Phoenix: the fabricated `acr: aal1` session of an enrolled member (Kratos gives an enrolled
  // identity no password-only session), the non-interactive token (there is none; API keys reach MCP only), and the
  // REST controls on the memo PDF and calendar ICS routes (the refusal is the gateway's, before any route).
  test.skip('US4-AS3–AS10 grace, a reset in grace, the deadline passing, and who is never refused', async () => {
    const admin = await throwawayUser('rulesadmin');
    const member = await throwawayUser('covered');
    const twoWays = await throwawayUser('coveredtwo');
    const lateJoiner = await throwawayUser('late');
    const uncovered = await throwawayUser('uncovered');
    const { secret } = await enrolAuthenticatorAndCodes(twoWays);

    await withThrowawayOrganization({ admin, associates: [member, twoWays] }, async org => {
      expect((await setOrganizationRule(org.id, true, admin.actor)).body.errors).toBeUndefined();
      expect(await servedAs(member.actor)).toBe(member.userId);
      const compliant = await signInWithSecondFactor(twoWays, secret);
      const sub = await subscribeToUnreadCount(member.session.cookieHeader);
      try {
        // No cache — the very next request sees the aged rule.
        await ageRuleSince({ organizationId: org.id }, 15);

        // Refused on every transport.
        const viewer = await readServedUser(member.actor);
        expect(viewer.status).toBe(403);
        expect(errorCodes(viewer)).toEqual(['SECOND_FACTOR_REQUIRED']);
        const hint = await readMySessionRaw(member.session);
        expect(hint.status).toBe(200);
        // Never the whole body in a failure message: it holds the id token.
        expect(hint.body?.second_factor_required).toBe(true);
        expect(typeof hint.body?.id_token).toBe('string');
        // The established subscription delivers nothing more and closes 4403.
        await vi.waitFor(() => expect(sub.closeCode(), 'socket close').toBeDefined(), {
          timeout: DELIVERY_BOUND_MS,
          interval: 250,
        });
        expect(sub.closeCode()).toBe(4403);
      } finally {
        sub.dispose();
      }

      // A sign-in that completed the second factor, with two ways, is not refused.
      expect(await servedAs(compliant)).toBe(twoWays.userId);

      // A late joiner is refused on the very next request after the grant.
      expect(await servedAs(lateJoiner.actor)).toBe(lateJoiner.userId);
      await joinAsAssociate(org.id, lateJoiner, admin.actor);
      expect(await servedAs(lateJoiner.actor)).toBe('refused');

      // Covered by no rule — never refused.
      expect(await servedAs(uncovered.actor)).toBe(uncovered.userId);
    });
  });

  test('D55 one way in grace: a second way is needed; the password session is not asked for one and an uncovered member has no deadline', async () => {
    const admin = await throwawayUser('waysadmin');
    const member = await throwawayUser('oneway');
    const uncovered = await throwawayUser('uncoveredoneway');
    const secret = await enrolAuthenticator(member);
    const uncoveredSecret = await enrolAuthenticator(uncovered);
    for (const person of [member, uncovered]) {
      expect(await secondFactorCredentialsLeft(person.identityId), person.email).toEqual(['totp']);
    }

    await withThrowawayOrganization({ admin, associates: [member] }, async org => {
      expect((await setOrganizationRule(org.id, true, admin.actor)).body.errors).toBeUndefined();

      // In grace: covered, signed in with the second step, one way counted by the server at that sign-in.
      const oneWay = await signInWithSecondFactor(member, secret);
      const grace = await requirementOf(oneWay);
      // `satisfied` is the second step alone (internal/app/second_factor.go: Satisfied = AAL2); the second way is
      // its own flag, and past the deadline either one refuses.
      expect(grace).toMatchObject({ covered: true, satisfied: true, secondWayNeeded: true });
      expect(Date.parse(grace.deadline!)).toBeGreaterThan(Date.now());
      expect(await servedAs(oneWay)).toBe(member.userId);

      // Only a second-factor sign-in is asked for a second way: the password alone (the member's session from
      // before the app was enrolled) still owes the second step itself.
      expect(await requirementOf(member.actor)).toMatchObject({
        covered: true,
        satisfied: false,
        secondWayNeeded: false,
      });

      // Covered by no rule: no deadline, so one way never refuses.
      const uncoveredOneWay = await signInWithSecondFactor(uncovered, uncoveredSecret);
      expect(await servedAs(uncoveredOneWay)).toBe(uncovered.userId);
      expect(await requirementOf(uncoveredOneWay)).toMatchObject({ covered: false, deadline: null });
    });
  });

  // PHOENIX GAP (re-checked 2026-12-14 on develop 3f4861a): crossing the deadline needs `ageRuleSince`
  // (_support/phoenix-gap.ts; no database access from specs). Written against Phoenix and never run. Left out
  // because it cannot be built at all: the session "written before the count was recorded" (every Phoenix sign-in
  // records the count), which was the legacy control that the refusal is the count's.
  test.skip('D55 one way: in grace a second way is needed, past the deadline refused; a password sign-in, a session with no count and an uncovered member are not asked for one', async () => {
    const admin = await throwawayUser('waysadmin');
    const member = await throwawayUser('oneway');
    const secret = await enrolAuthenticator(member);

    await withThrowawayOrganization({ admin, associates: [member] }, async org => {
      expect((await setOrganizationRule(org.id, true, admin.actor)).body.errors).toBeUndefined();
      const oneWay = await signInWithSecondFactor(member, secret);
      expect(await servedAs(oneWay)).toBe(member.userId);

      await ageRuleSince({ organizationId: org.id }, 15);

      // Past the deadline, the very next request of the same session is refused, and so is a fresh one-way sign-in.
      const viewer = await readServedUser(oneWay);
      expect(viewer.status).toBe(403);
      expect(errorCodes(viewer)).toEqual(['SECOND_FACTOR_REQUIRED']);
      expect(await servedAs(await signInWithSecondFactor(member, secret))).toBe('refused');
    });
  });

  test('D55 two ways in grace: an authenticator app and recovery codes meet the rule', async () => {
    const admin = await throwawayUser('waysadmin');
    const member = await throwawayUser('twoways');
    const { secret } = await enrolAuthenticatorAndCodes(member);
    expect(await secondFactorCredentialsLeft(member.identityId)).toEqual(['lookup_secret', 'totp']);

    await withThrowawayOrganization({ admin, associates: [member] }, async org => {
      expect((await setOrganizationRule(org.id, true, admin.actor)).body.errors).toBeUndefined();

      const twoWays = await signInWithSecondFactor(member, secret);
      expect(await requirementOf(twoWays)).toMatchObject({ covered: true, satisfied: true, secondWayNeeded: false });
      expect(await servedAs(twoWays)).toBe(member.userId);
      // Control: the rule is in force here. The same account's password session (from before it enrolled) is not
      // satisfied.
      expect(await requirementOf(member.actor)).toMatchObject({ covered: true, satisfied: false });
    });
  });

  // PHOENIX GAP (re-checked 2026-12-14 on develop 3f4861a): crossing the deadline needs `ageRuleSince`
  // (_support/phoenix-gap.ts; no database access from specs). Written against Phoenix and never run.
  test.skip('D55 two ways satisfy: an authenticator app and recovery codes meet the rule in grace and are not refused past the deadline', async () => {
    const admin = await throwawayUser('waysadmin');
    const member = await throwawayUser('twoways');
    const { secret } = await enrolAuthenticatorAndCodes(member);

    await withThrowawayOrganization({ admin, associates: [member] }, async org => {
      expect((await setOrganizationRule(org.id, true, admin.actor)).body.errors).toBeUndefined();
      const twoWays = await signInWithSecondFactor(member, secret);

      await ageRuleSince({ organizationId: org.id }, 15);

      expect(await servedAs(twoWays)).toBe(member.userId);
      // Control: the rule is in force here. The same account's password session, from before it enrolled, is refused.
      expect(await servedAs(member.actor)).toBe('refused');
    });
  });

  test('D55 removing one of two ways: the session that counted two keeps its count; the next sign-in counts one and needs a second way again', async () => {
    const admin = await throwawayUser('waysadmin');
    const member = await throwawayUser('removeway');
    const { secret, kratosSession } = await enrolAuthenticatorAndCodes(member);
    expect(await secondFactorCredentialsLeft(member.identityId)).toEqual(['lookup_secret', 'totp']);

    await withThrowawayOrganization({ admin, associates: [member] }, async org => {
      expect((await setOrganizationRule(org.id, true, admin.actor)).body.errors).toBeUndefined();

      const before = await signInWithSecondFactor(member, secret);
      expect(await requirementOf(before)).toMatchObject({ covered: true, satisfied: true, secondWayNeeded: false });

      await disableRecoveryCodes(kratosSession);
      expect(await secondFactorCredentialsLeft(member.identityId)).toEqual(['totp']);

      // The ways are counted once per sign-in and kept on the session, never read per request: the earlier session
      // still holds two.
      expect(await requirementOf(before)).toMatchObject({ covered: true, satisfied: true, secondWayNeeded: false });

      // Signing in again counts the one way left.
      const after = await signInWithSecondFactor(member, secret);
      expect(await requirementOf(after)).toMatchObject({ covered: true, satisfied: true, secondWayNeeded: true });
    });
  });
});
