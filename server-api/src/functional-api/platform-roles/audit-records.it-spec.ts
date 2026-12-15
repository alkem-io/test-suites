/**
 * What the platform WRITES to its audit trail (workspace#027 FR-015, FR-018, FR-019, FR-025, FR-026, FR-030, SC-015).
 *
 * The rule:
 *  - AR1: every grant and every revoke of a platform or Feature role leaves a record: who did it, to whom (a user or
 *    an organisation, as a typed subject), which role, what happened, under which authorizing role.
 *  - AR2: actions where the operator is also the target are retrievable as a class by ONE predicate — initiator =
 *    subject — with no false positives: an action on somebody else, or on the platform as a whole, is not returned.
 *    A rejected self-grant is part of that class (FR-015: blocked AND recorded).
 *
 * Phoenix: read back with `auditEntries(subject, initiator, category)` as the run's Platform Audit Reader. A role
 * change is one `platform_role_assignment` record whose payload lists the roles `granted` and `removed`
 * (membership.graphql: "The audit records the added and removed roles … in the same transaction").
 *
 * Every case acts with its own throwaway operator and subject, so a count is exact: nothing else in the run touches
 * these users. Roles given here are taken back when the file ends (`platformUser`) or by the case itself.
 */
import { adminChangeEmail, createOrganization, errorCode, inspectAccess, PlatformRole as Role, readPlatformConfig, setPlatformRoles, TestUser, UniqueIDGenerator } from '@alkemio/tests-lib';
import { plainUser, platformUser } from '../_support/platform-users';
import { auditTrail, ROLE_ASSIGNMENT } from './_support/audit-assertions';
import { REFUSED } from './lists-audit.support';

const ADMIN = TestUser.GLOBAL_ADMIN;

/** The role-assignment records about `subject`, newest first. */
const assignmentsOf = (subject: string) => auditTrail({ subject, category: ROLE_ASSIGNMENT });

/** The class SC-015 asks for: the operator was also the target. */
const selfAffecting = (user: string) => auditTrail({ subject: user, initiator: user });

describe('AR1.grant-revoke-recorded', () => {
  test('positive: a grant and a revoke each leave one record naming operator, subject, role and what happened', async () => {
    const operator = await platformUser('pr-ar1-op', Role.ROLES_ADMIN);
    const subject = await plainUser('pr-ar1');
    expect(await assignmentsOf(subject.id)).toEqual([]);

    expect((await setPlatformRoles(subject.id, [Role.SUPPORT], operator.actor)).error).toBeUndefined();
    const afterGrant = await assignmentsOf(subject.id);
    expect(afterGrant).toHaveLength(1);
    expect(afterGrant[0]).toMatchObject({
      initiator: { id: operator.id },
      subject: { id: subject.id, entityType: 'user' },
      payload: { granted: [Role.SUPPORT], removed: [] },
    });

    expect((await setPlatformRoles(subject.id, [], operator.actor)).error).toBeUndefined();
    const afterRevoke = await assignmentsOf(subject.id);
    expect(afterRevoke).toHaveLength(2);
    // Newest first.
    expect(afterRevoke[0]).toMatchObject({
      initiator: { id: operator.id },
      subject: { id: subject.id, entityType: 'user' },
      payload: { granted: [], removed: [Role.SUPPORT] },
    });
    expect(afterRevoke[1].id).toBe(afterGrant[0].id);
    // Each record says how the attempt ended (the legacy values were role_granted / role_revoked; Phoenix writes
    // one value for both and tells them apart in the payload above).
    for (const record of afterRevoke) expect(record.outcome).toBe('committed');
  });

  // PHOENIX DEFECT (seen 2026-12-08 on develop d455e66): the record does not name the authorizing role. FR-025: "the
  // audit record MUST attribute an action to the precise role that authorized it, as a first-class, queryable field
  // of the record". Every platform_role_assignment record has initiatorRole "" (915 of 915 in the local database on
  // that date, read-only query on audit_entry), whether a Roles Admin or a Users Admin made the change.
  // Issue: alkem-io/server-go#210 (filed 2026-12-15).
  test.skip('positive: the record of a grant and of a revoke names the role that authorized it', async () => {
    const operator = await platformUser('pr-ar1-role', Role.ROLES_ADMIN);
    const subject = await plainUser('pr-ar1-attributed');
    expect((await setPlatformRoles(subject.id, [Role.SUPPORT], operator.actor)).error).toBeUndefined();
    expect((await setPlatformRoles(subject.id, [], operator.actor)).error).toBeUndefined();

    const records = await assignmentsOf(subject.id);
    expect(records).toHaveLength(2);
    // 027 data-model §6 names the value `platform_roles_admin`; any spelling of that role is accepted here.
    for (const record of records) expect(record.initiatorRole).toMatch(/roles[-_]admin/i);
  });

  test('positive: a Feature role given by a Users Admin is recorded with the Users Admin as operator', async () => {
    const operator = await platformUser('pr-ar1-ua', Role.USERS_ADMIN);
    const subject = await plainUser('pr-ar1-feature');

    expect((await setPlatformRoles(subject.id, [Role.FEATURE_BETA_TESTER], operator.actor)).error).toBeUndefined();
    expect((await setPlatformRoles(subject.id, [], operator.actor)).error).toBeUndefined();

    const records = await assignmentsOf(subject.id);
    expect(records.map(record => [record.initiator?.id, record.payload.granted, record.payload.removed])).toEqual([
      [operator.id, [], [Role.FEATURE_BETA_TESTER]],
      [operator.id, [Role.FEATURE_BETA_TESTER], []],
    ]);
    // And they are the operator's only records: found by operator as well as by subject.
    expect((await auditTrail({ initiator: operator.id })).map(record => record.id)).toEqual(records.map(record => record.id));
  });

  // FR-026: an organisation target is as attributable and filterable as a user target — a typed subject, not a payload
  // convention. (On the legacy server this half could not be automated: the audit tool filtered by subject USER only.)
  test('positive: a Feature role given to and taken from an organization is recorded with the organization as its typed subject', async () => {
    const operator = await platformUser('pr-ar1-org-op', Role.ROLES_ADMIN);
    const creator = await platformUser('pr-ar1-org', Role.FEATURE_ORGANIZATION_CREATOR);
    const name = `prar1${UniqueIDGenerator.getID()}`.toLowerCase();
    const org = await createOrganization({ displayName: name, handle: name }, creator.actor);
    expect(org.error, JSON.stringify(org.error)).toBeUndefined();
    const orgId = org.data!.createOrganization.node.id;
    expect(await assignmentsOf(orgId)).toEqual([]);

    expect((await setPlatformRoles(orgId, [Role.FEATURE_VC_CAMPAIGN], operator.actor)).error).toBeUndefined();
    expect((await setPlatformRoles(orgId, [], operator.actor)).error).toBeUndefined();

    const records = await assignmentsOf(orgId);
    expect(records).toHaveLength(2);
    for (const record of records) {
      expect(record.subject).toEqual({ id: orgId, entityType: 'organization' });
      expect(record.subjectId).toBe(orgId);
      expect(record.initiator?.id).toBe(operator.id);
    }
    expect(records.map(record => [record.payload.granted, record.payload.removed])).toEqual([
      [[], [Role.FEATURE_VC_CAMPAIGN]],
      [[Role.FEATURE_VC_CAMPAIGN], []],
    ]);
  });
});

describe('AR2.self-affecting-predicate', () => {
  // PHOENIX GAP (seen 2026-12-08 on develop d455e66): a refused role change is not recorded at all. FR-015: the
  // rejection "MUST be written to the audit trail as a rejected attempt (FR-018a), so a blocked self-grant is as
  // visible as a successful one". The self-grant below is refused (FORBIDDEN) and the operator's trail is unchanged;
  // the same holds for a Users Admin granting a Platform role (NOT_FOUND, no record) and for Audit Reader + another
  // Platform role (VALIDATION, no record). In the local database on that date all 915 platform_role_assignment
  // records have outcome "committed" (read-only query on audit_entry) — after a day of refused attempts by this suite.
  // Issue: alkem-io/server-go#210 (filed 2026-12-15).
  test.skip('positive: a rejected self-grant is returned by initiator = subject', async () => {
    const operator = await platformUser('pr-ar2-self', Role.ROLES_ADMIN);
    expect(await selfAffecting(operator.id)).toEqual([]);

    const selfGrant = await setPlatformRoles(operator.id, [Role.ROLES_ADMIN, Role.SUPPORT], operator.actor);
    expect(REFUSED).toContain(errorCode(selfGrant));

    const own = await selfAffecting(operator.id);
    expect(own).toHaveLength(1);
    expect(own[0].category).toBe(ROLE_ASSIGNMENT);
    // 027 names the outcome role_grant_rejected; Phoenix's own vocabulary for a refusal is "refused".
    expect(own[0].outcome).toMatch(/reject|refus/i);
    // The record names the rule that refused.
    expect(JSON.stringify(own[0].payload)).toMatch(/self/i);
  });

  // FR-030: a self-targeted administrative action is permitted and recorded with the operator as its subject.
  test('positive: a self-targeted admin action (a Users Admin changing its own login e-mail) is returned by initiator = subject', async () => {
    const operator = await platformUser('pr-ar2-own', Role.USERS_ADMIN);
    // The grant it received is on its trail, made by somebody else: not self-affecting.
    expect((await auditTrail({ subject: operator.id, category: ROLE_ASSIGNMENT })).map(record => record.initiator?.id === operator.id)).toEqual([false]);
    expect(await selfAffecting(operator.id)).toEqual([]);

    const address = `pr-ar2-own-${Date.now().toString(36)}@${operator.email.split('@')[1]}`.toLowerCase();
    const changed = await adminChangeEmail({ user: operator.id, email: address, reason: 'platform-roles AR2', approver: { name: 'Fixture Approver', role: 'QA lead', organization: 'Alkemio' } }, operator.actor);
    expect(changed.error, JSON.stringify(changed.error)).toBeUndefined();

    const own = await selfAffecting(operator.id);
    expect(own.length).toBeGreaterThanOrEqual(1);
    for (const record of own) {
      expect(record.category).toBe('email_change');
      expect(record.initiator?.id).toBe(operator.id);
      expect(record.subject).toEqual({ id: operator.id, entityType: 'user' });
    }
    expect(own.filter(record => record.action === 'email_change').map(record => record.outcome)).toContain('completed');
  });

  test('negative: a grant to another user is not returned, for the operator or for the other user', async () => {
    const operator = await platformUser('pr-ar2-op', Role.USERS_ADMIN);
    const other = await plainUser('pr-ar2-other');

    expect((await setPlatformRoles(other.id, [Role.FEATURE_BETA_TESTER], operator.actor)).error).toBeUndefined();
    // Control: the record exists and names the operator and the other user.
    const made = await auditTrail({ initiator: operator.id });
    expect(made.map(record => [record.category, record.subjectId])).toEqual([[ROLE_ASSIGNMENT, other.id]]);
    expect((await setPlatformRoles(other.id, [], ADMIN)).error).toBeUndefined();

    expect(await selfAffecting(operator.id)).toEqual([]);
    expect(await selfAffecting(other.id)).toEqual([]);
  });

  // The legacy "platform-wide" action was an authorization reset; its on-demand half (a search reindex through
  // `ops`) is exclusive/audit-platform-wide-action.it-spec.ts. This is a platform-wide action that is safe beside
  // other tests: an Operations Admin inspecting somebody's access on the platform, recorded with the PLATFORM as subject.
  test('negative: an action on the platform as a whole is not returned for the operator who ran it', async () => {
    const operator = await platformUser('pr-ar2-ops', Role.OPERATIONS_ADMIN);
    const somebody = await plainUser('pr-ar2-inspected');
    const config = await readPlatformConfig(ADMIN);
    const platformId = config.data!.config.platformId;

    expect((await inspectAccess(somebody.id, platformId, operator.actor)).error).toBeUndefined();

    // Control: it was recorded, by this operator, about the platform — not about the operator.
    const made = await auditTrail({ initiator: operator.id });
    expect(made.map(record => [record.category, record.subjectId])).toEqual([['platform_operations', platformId]]);
    expect(await selfAffecting(operator.id)).toEqual([]);
  });
});
