/**
 * A member's own change to their second factor is recorded in the audit trail — the standing proof that Kratos'
 * settings hooks run for totp and lookup_secret. Plan: ./second-factor-test-plan.md.
 *
 * Phoenix (re-checked 2026-12-14 on server-go develop 3f4861a): Kratos' `settings.after.{totp,lookup_secret,webauthn}`
 * hooks call core (deploy/dev/kratos/hooks.json → /internal/kratos/second-factor-changed), which writes one
 * `authentication` audit entry with action `second_factor_changed` per hook call
 * (internal/app/identity_capture_factor.go). The entries are read through the API (`auditEntries`, as the run's
 * Platform Audit Reader), never from the database. The hook path's known holes are ledger row
 * GAP-ID1N-SECOND-FACTOR-DURABLE-CHANGE. The webauthn hook is the browser track's (security-key.spec.ts).
 */
import { delay } from '@alkemio/tests-lib';
import { authenticationAuditRows, type AuthenticationAuditRow } from './_support/graphql';
import {
  disableRecoveryCodes,
  enrolTotp,
  generateRecoveryCodes,
  loginWithPassword,
  loginWithTotp,
  removeTotp,
} from './_support/kratos';
import { roleUsers, secondFactorCases } from './_support/cases';
import type { ThrowawayUser } from './_support/throwaway';

const throwawayUser = secondFactorCases();
const ROW_BOUND_MS = 10_000;

const observedRows = async (user: ThrowawayUser, method: string) =>
  (
    await authenticationAuditRows({ subjectId: user.userId, action: 'second_factor_changed' }, roleUsers().auditReader.actor)
  ).filter(r => r.payload?.method === method);

/** Polls the audit trail until `count` entries for `method` exist, within the bound. */
const awaitObservedRows = async (
  user: ThrowawayUser,
  method: string,
  count: number
): Promise<AuthenticationAuditRow[]> => {
  const deadline = Date.now() + ROW_BOUND_MS;
  for (;;) {
    const rows = await observedRows(user, method);
    if (rows.length >= count) return rows;
    if (Date.now() > deadline) {
      throw new Error(
        `${method}: settings hook did not run — ${rows.length} of ${count} 'second_factor_changed' entries within ${ROW_BOUND_MS} ms`
      );
    }
    await delay(250);
  }
};

/**
 * Holds `count` entries for `method` until the bound has passed since `since`, the end of the change that wrote the
 * last of them. Without it a late duplicate of that entry would stand in for the next change's missing one.
 */
const holdObservedRows = async (user: ThrowawayUser, method: string, count: number, since: number): Promise<void> => {
  for (;;) {
    expect(
      (await observedRows(user, method)).length,
      `${method}: an entry written after its change, which would count for the next change`
    ).toBe(count);
    if (Date.now() >= since + ROW_BOUND_MS) return;
    await delay(500);
  }
};

const expectRowShape = (row: AuthenticationAuditRow, user: ThrowawayUser) => {
  expect(row.subjectId).toBe(user.userId);
  expect(row.initiatorId).toBe(user.userId);
  expect(row.initiatorRole).toBe('self');
  expect(row.outcome).toBe('completed');
  // The entry names the method and nothing else: no address, no request context.
  expect(JSON.stringify(row.payload)).not.toContain(user.email);
  expect(Object.keys(row.payload)).toEqual(['method']);
};

describe('Second factor — a member’s own change is recorded', () => {
  test('US2-AS12 enrolling and removing an authenticator, generating and removing recovery codes: one observed row each', async () => {
    const user = await throwawayUser('record');

    const secret = await enrolTotp((await loginWithPassword(user.email)).sessionToken);
    const enrolled = Date.now();
    const [enrolment] = await awaitObservedRows(user, 'totp', 1);
    expect(await observedRows(user, 'totp')).toHaveLength(1);
    expectRowShape(enrolment, user);

    const secondFactor = await loginWithTotp(user.email, secret);
    await generateRecoveryCodes(secondFactor.sessionToken);
    const generated = Date.now();
    expectRowShape((await awaitObservedRows(user, 'lookup_secret', 1))[0], user);
    await holdObservedRows(user, 'lookup_secret', 1, generated);

    await disableRecoveryCodes(secondFactor.sessionToken);
    expectRowShape((await awaitObservedRows(user, 'lookup_secret', 2))[1], user);
    expect(await observedRows(user, 'lookup_secret')).toHaveLength(2);

    await holdObservedRows(user, 'totp', 1, enrolled);
    await removeTotp(secondFactor.sessionToken);
    expectRowShape((await awaitObservedRows(user, 'totp', 2))[1], user);
    expect(await observedRows(user, 'totp')).toHaveLength(2);
  });
});
