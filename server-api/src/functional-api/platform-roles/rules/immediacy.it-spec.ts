/**
 * A grant works and a revoke denies on the very next request (027: I1; FR-031, SC-016).
 *
 * The legacy server cached each person's credentials for a minute, so a change could land late. Every assertion here
 * is therefore made on a "warm" person: their previous request was answered with the OLD state, and the request right
 * after the change must already show the NEW one. The probe is a gated read — the audit trail, open to a Platform
 * Audit Reader only — so the probe changes nothing itself. No wait anywhere: a wait would hide exactly this defect.
 *
 * Phoenix (seen 2026-12-08 on develop d455e66): `auditEntries(subject)` answers FORBIDDEN without PLATFORM_AUDIT_READ.
 */
import { errorCode, PhoenixErrorCode, PlatformRole, readAuditEntries, setPlatformRoles } from '@alkemio/tests-lib';
import { ADMIN, ok, subject, type Subject } from './rules.support';

describe('I1.grant-revoke-next-request', () => {
  let person: Subject;
  /** 'ok' when the trail is served, else the refusal's code. */
  const probe = async (): Promise<string> => {
    const res = await readAuditEntries({ subject: person.id }, person.actor);
    return res.error ? String(errorCode(res)) : 'ok';
  };
  const grant = async () => ok(await setPlatformRoles(person.id, [PlatformRole.AUDIT_READER], ADMIN), 'grant');
  const revoke = async () => ok(await setPlatformRoles(person.id, [], ADMIN), 'revoke');

  beforeAll(async () => {
    person = await subject('i1');
  });

  test('positive: a grant works on the very next request, on a cache warm with "no role"', async () => {
    expect(await probe()).toBe(PhoenixErrorCode.FORBIDDEN);
    await grant();
    try {
      expect(await probe()).toBe('ok');
    } finally {
      await revoke();
    }
  });

  test('negative: a revoke denies on the very next request, on a cache warm with the role — 3 times over', async () => {
    const seen: string[] = [];
    for (let round = 0; round < 3; round++) {
      await grant();
      seen.push(await probe());
      await revoke();
      seen.push(await probe());
    }
    expect(seen).toEqual(['ok', 'FORBIDDEN', 'ok', 'FORBIDDEN', 'ok', 'FORBIDDEN']);
  });
});
