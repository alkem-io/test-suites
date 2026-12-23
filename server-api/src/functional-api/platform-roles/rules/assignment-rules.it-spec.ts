/**
 * The six assignment rules of the platform-role redesign (027: R1–R6; FR-002, FR-003, FR-013a, FR-015, FR-028).
 *
 *  - R1: who may give a role depends on the role's family. A Users Admin gives and takes Feature roles; only a Roles
 *    Admin gives and takes Platform roles.
 *  - R2: a Feature role may be held by an organisation; a Platform role never.
 *  - R3: Platform Spaces Reader goes to service accounts only, never to a person.
 *  - R4: Platform Audit Reader excludes every other Platform role, in both directions; a Feature role beside it is fine.
 *  - R5: the last Platform Roles Admin cannot be removed.
 *  - R6: nobody gives or takes a role on themselves; a second Roles Admin does it.
 *
 * Phoenix (seen 2026-12-08 on develop d455e66): `setPlatformRoles(actor, roles)` writes the exact set and
 * `setPlatformRole(actor, role, held)` one holding; see rules.support.ts. Every refusal here is made by somebody who
 * could carry out the neighbouring allowed act in the same case, so it is the rule that refuses and not a missing
 * privilege. Every role lands on a throwaway user or organisation; no shared persona is given or loses a role.
 *
 * Not on Phoenix, kept as skipped cases with the rule as their body:
 *  - a refusal for want of the privilege is not recorded (product decision OD-1); a refusal by an assignment rule is
 *    recorded (server-go#210), but R2's waits on the holder-kind ruling below;
 *  - an organisation is accepted as the holder of a Platform role (signed change FC-ANY-ACTOR-ANY-CREDENTIAL, which
 *    contradicts 027 FR-002 — needs a ruling; what 027 protects, that nobody in the organisation gains anything, is
 *    proven in organization-inheritance.it-spec.ts O2).
 */
import { deleteSpace, errorCode, execute, PhoenixErrorCode, PlatformRole, readRolePolicies, readPlatformConfig, setPlatformRoles, setSetting, TestUserManager } from '@alkemio/tests-lib';
import { newOrganization, type Org } from '../../roleset/_support/organizations';
import { newSpace } from '../../journey/conversion/move.support';
import { ADMIN, accessOf, expectNotAllowed, expectRefusalRecorded, FEATURE_ROLES, holder, isListed, ok, PLATFORM_FAMILY, rolesOf, setOneRole, subject, type Subject } from './rules.support';

const { ROLES_ADMIN, USERS_ADMIN, AUDIT_READER, SPACES_READER, SUPPORT } = PlatformRole;
const EXCLUDED_BY_AUDIT_READER = PLATFORM_FAMILY.filter(role => role !== AUDIT_READER);
/** The eight a person can hold; Spaces Reader needs a marked service account. */
const HOLDABLE_BESIDE = EXCLUDED_BY_AUDIT_READER.filter(role => role !== SPACES_READER);

let rolesAdmin: Subject;
let usersAdmin: Subject;

beforeAll(async () => {
  rolesAdmin = await holder('rule-roles-admin', ROLES_ADMIN);
  usersAdmin = await holder('rule-users-admin', USERS_ADMIN);
}, 120_000);

describe('R1.assigner-capability', () => {
  test('positive: Users Admin grants a Feature role and the holder list shows the target', async () => {
    const target = await subject('r1-feature');
    const role = PlatformRole.FEATURE_VIRTUAL_ASSISTANT;
    expect(await isListed(role, target, 'user', usersAdmin.actor)).toBe(false);

    expect((await setPlatformRoles(target.id, [role], usersAdmin.actor)).error).toBeUndefined();

    expect(await rolesOf(target.actor)).toEqual([role]);
    expect(await isListed(role, target, 'user', usersAdmin.actor)).toBe(true);
  });

  test('negative: Users Admin grants a Platform role — refused by rule 1, target holds nothing', async () => {
    const target = await subject('r1-platform');
    const feature = PlatformRole.FEATURE_BETA_TESTER;
    // Control: this Users Admin does give this target a role of the family it may assign.
    expect((await setPlatformRoles(target.id, [feature], usersAdmin.actor)).error).toBeUndefined();
    const before = await accessOf(target.actor);

    expectNotAllowed(await setPlatformRoles(target.id, [feature, SUPPORT], usersAdmin.actor));
    expectNotAllowed(await setOneRole(target.id, SUPPORT, true, usersAdmin.actor));

    expect(await accessOf(target.actor)).toEqual(before);
    expect(await isListed(SUPPORT, target)).toBe(false);
  });

  test('negative: Users Admin takes a Platform role away — refused by rule 1, the holder keeps it', async () => {
    const target = await holder('r1-keeps', SUPPORT, PlatformRole.FEATURE_BETA_TESTER);

    expectNotAllowed(await setPlatformRoles(target.id, [PlatformRole.FEATURE_BETA_TESTER], usersAdmin.actor));
    expectNotAllowed(await setOneRole(target.id, SUPPORT, false, usersAdmin.actor));
    expect(await rolesOf(target.actor)).toEqual([PlatformRole.FEATURE_BETA_TESTER, SUPPORT]);

    // Control: the Feature role beside it is the Users Admin's to take.
    expect((await setOneRole(target.id, PlatformRole.FEATURE_BETA_TESTER, false, usersAdmin.actor)).error).toBeUndefined();
    expect(await rolesOf(target.actor)).toEqual([SUPPORT]);
  });

  // Not recorded by decision: a caller without the privilege to make the change writes no audit row, so no signed-in
  // account can write audit rows by calling setPlatformRole (spec OD-1, a product decision; server-go#210).
  test.skip('negative: the refusal is recorded against the target', async () => {
    const target = await subject('r1-recorded');
    await expectRefusalRecorded(target.id, () => setPlatformRoles(target.id, [SUPPORT], usersAdmin.actor));
  });
});

describe('R2.holder-kind', () => {
  let org: Org;
  const listed = (role: string) => isListed(role, org, 'organization');

  beforeAll(async () => {
    org = await newOrganization();
  }, 120_000);

  afterAll(async () => {
    await setPlatformRoles(org.id, [], ADMIN);
  });

  test.each(FEATURE_ROLES)('positive: %s granted to an organization shows in organizationsInRole', async role => {
    try {
      expect(await listed(role)).toBe(false);
      expect((await setPlatformRoles(org.id, [role], usersAdmin.actor)).error).toBeUndefined();
      expect(await listed(role)).toBe(true);
    } finally {
      ok(await setPlatformRoles(org.id, [], ADMIN), 'take the role back from the organisation');
    }
  });

  // SIGNED CHANGE, NEEDS A RULING (seen 2026-12-08 on develop d455e66): Phoenix accepts an organisation as the holder
  // of a Platform role — `setPlatformRoles(<organisation>, ["support"])`, likewise roles-admin and audit-reader, by a
  // Roles Admin answers no error, the organisation is on that role's holder list and the grant is in the audit trail.
  // The server's ledger signs this as FC-ANY-ACTOR-ANY-CREDENTIAL (2026-11-24, "any actor may hold any declared
  // role"); 027 FR-002 says a Platform role is for named people only. Only spaces-reader is refused (VALIDATION), and
  // that is rule 3, not rule 2. The rule of 027 stays as the body.
  test.skip.each(PLATFORM_FAMILY)('negative: %s granted to an organization — refused for the holder kind, organization not listed', async role => {
    // Control: the same Roles Admin gives the same organisation a Feature role.
    expect((await setPlatformRoles(org.id, [PlatformRole.FEATURE_BETA_TESTER], rolesAdmin.actor)).error).toBeUndefined();
    try {
      const refused = await setPlatformRoles(org.id, [PlatformRole.FEATURE_BETA_TESTER, role], rolesAdmin.actor);
      expect(errorCode(refused)).toBe(PhoenixErrorCode.VALIDATION);
      expect(await listed(role)).toBe(false);
    } finally {
      await setPlatformRoles(org.id, [], ADMIN);
    }
  });

  // Waits on the holder-kind ruling above: an organisation is accepted as a Platform-role holder today, so there is
  // no refusal to record. Once that rule refuses, the refusal is recorded by server-go#210's change.
  test.skip('negative: rejection audit record for the organization', async () => {
    await expectRefusalRecorded(org.id, () => setPlatformRoles(org.id, [SUPPORT], rolesAdmin.actor));
  });
});

describe('R3.spaces-reader-service-account', () => {
  // FIXED DEFECT (server-go#304): no account could be marked, so nobody could hold the role.
  // Fixed on server-go (issue closed); the case was switched on 2026-12-23 and passes on v1.6.0.
  test('positive: a service account is granted Spaces Reader and reads a private space', async () => {
    const service = await subject('r3-service');
    const space = await newSpace({ account: (await TestUserManager.user(ADMIN)).accountId }, 'RESTRICTED');
    // setupTests.ts deletes nothing for platform-roles files, so the case removes its own Space.
    try {
      // A private space still shows its face to anybody (READ_META), so "reads it" is the READ privilege on it — the
      // same oracle as roles/private-space-read.it-spec.ts.
      const privilegesOnSpace = async () => {
        const res = await execute<{ node: { can: { privileges: string[] } } | null }, { id: string }>(
          'query($id: UUID!) { node(id: $id) { ... on Space { can { privileges } } } }',
          { id: space.id },
          service.actor
        );
        expect(res.error, JSON.stringify(res.error)).toBeUndefined();
        return res.data?.node?.can.privileges ?? [];
      };
      // Control: without the role the private space is closed to it.
      expect(await privilegesOnSpace()).not.toContain('READ');
      ok(await setSetting(service.id, 'core', 'service_profile', true, rolesAdmin.actor), 'mark as a service account');

      expect((await setPlatformRoles(service.id, [SPACES_READER], rolesAdmin.actor)).error).toBeUndefined();

      expect(await rolesOf(service.actor)).toEqual([SPACES_READER]);
      expect(await privilegesOnSpace()).toContain('READ');
    } finally {
      await deleteSpace(space.id, ADMIN).catch(() => undefined);
    }
  });

  test('negative: a human target — refused by rule 3, not a holder', async () => {
    const human = await subject('r3-human');
    const before = await accessOf(human.actor);

    expect(errorCode(await setPlatformRoles(human.id, [SPACES_READER], rolesAdmin.actor))).toBe(PhoenixErrorCode.VALIDATION);
    expect(errorCode(await setOneRole(human.id, SPACES_READER, true, rolesAdmin.actor))).toBe(PhoenixErrorCode.VALIDATION);

    expect(await accessOf(human.actor)).toEqual(before);
    expect(await isListed(SPACES_READER, human)).toBe(false);
    // Control: the refusal is about this role — the same Roles Admin gives the same person another Platform role.
    expect((await setPlatformRoles(human.id, [SUPPORT], rolesAdmin.actor)).error).toBeUndefined();
    expect(await rolesOf(human.actor)).toEqual([SUPPORT]);
  });

  // FR-018a: a refusal by an assignment rule is recorded against its subject (server-go#210).
  test('negative: the refusal is recorded against the target', async () => {
    const human = await subject('r3-recorded');
    await expectRefusalRecorded(human.id, () => setPlatformRoles(human.id, [SPACES_READER], rolesAdmin.actor));
  });
});

describe('R4.audit-reader-exclusion', () => {
  /** Holds one Platform role at a time (direction 1). */
  let other: Subject;
  /** Holds Audit Reader for the whole block (direction 2); no case changes that. */
  let reader: Subject;

  beforeAll(async () => {
    other = await subject('r4-other');
    reader = await holder('r4-reader', AUDIT_READER);
  }, 120_000);

  test('positive: an Audit Reader is granted a Feature role — the boundary of the exclusion', async () => {
    const both = await holder('r4-boundary', AUDIT_READER);

    expect((await setOneRole(both.id, PlatformRole.FEATURE_VIRTUAL_ASSISTANT, true, rolesAdmin.actor)).error).toBeUndefined();

    expect(await rolesOf(both.actor)).toEqual([AUDIT_READER, PlatformRole.FEATURE_VIRTUAL_ASSISTANT]);
  });

  const direction1 = async (held: string) => {
    ok(await setPlatformRoles(other.id, [held], ADMIN), `give ${held}`);
    const before = await accessOf(other.actor);
    expect(before.roles).toEqual([held]);

    expect(errorCode(await setOneRole(other.id, AUDIT_READER, true, rolesAdmin.actor))).toBe(PhoenixErrorCode.VALIDATION);
    expect(errorCode(await setPlatformRoles(other.id, [held, AUDIT_READER], rolesAdmin.actor))).toBe(PhoenixErrorCode.VALIDATION);

    expect(await accessOf(other.actor)).toEqual(before);
    expect(await isListed(AUDIT_READER, other)).toBe(false);
  };
  test.each(HOLDABLE_BESIDE)('negative: direction 1 — a %s holder is refused Audit Reader, state unchanged', direction1);
  // FIXED DEFECT (server-go#304): nobody could hold Spaces Reader, so there was no holder to refuse.
  // Fixed on server-go (issue closed); the case was switched on 2026-12-23 and passes on v1.6.0.
  test(`negative: direction 1 — a ${SPACES_READER} holder is refused Audit Reader, state unchanged`, async () => {
    ok(await setSetting(other.id, 'core', 'service_profile', true, rolesAdmin.actor), 'mark as a service account');
    await direction1(SPACES_READER);
  });

  const direction2 = async (wanted: string) => {
    const before = await accessOf(reader.actor);
    expect(before.roles).toEqual([AUDIT_READER]);

    expect(errorCode(await setOneRole(reader.id, wanted, true, rolesAdmin.actor))).toBe(PhoenixErrorCode.VALIDATION);
    expect(errorCode(await setPlatformRoles(reader.id, [AUDIT_READER, wanted], rolesAdmin.actor))).toBe(PhoenixErrorCode.VALIDATION);

    expect(await accessOf(reader.actor)).toEqual(before);
    expect(await isListed(wanted, reader)).toBe(false);
  };
  // The control of both directions is the positive above: the same Roles Admin does add a role beside Audit Reader
  // when that role is a Feature role, and (direction 1) each held role was given to this very person.
  test.each(HOLDABLE_BESIDE)('negative: direction 2 — an Audit Reader is refused %s, state unchanged', direction2);
  // FIXED DEFECT (server-go#304): a person is refused Spaces Reader by rule 3 with the same VALIDATION, so
  // without a marked account the refusal cannot be told from rule 4's.
  // Fixed on server-go (issue closed); the case was switched on 2026-12-23 and passes on v1.6.0.
  test(`negative: direction 2 — an Audit Reader is refused ${SPACES_READER}, state unchanged`, async () => {
    ok(await setSetting(reader.id, 'core', 'service_profile', true, rolesAdmin.actor), 'mark as a service account');
    await direction2(SPACES_READER);
  });

  // FR-018a: a refusal by an assignment rule is recorded against its subject (server-go#210).
  test('negative: direction 1 — the refusal is recorded against the holder', async () => {
    const supportHolder = await holder('r4-recorded-1', SUPPORT);
    await expectRefusalRecorded(supportHolder.id, () => setOneRole(supportHolder.id, AUDIT_READER, true, rolesAdmin.actor));
  });

  // FR-018a: a refusal by an assignment rule is recorded against its subject (server-go#210).
  test('negative: direction 2 — the refusal is recorded against the Audit Reader', async () => {
    await expectRefusalRecorded(reader.id, () => setOneRole(reader.id, SUPPORT, true, rolesAdmin.actor));
  });
});

/**
 * R5. The refusal itself — taking the role from the LAST Roles Admin — is not tested here and cannot be on a shared
 * stack: to make a throwaway user the last holder, every other Roles Admin (the platform admin persona, the seeded
 * role users of every run, other agents' throwaway admins) would have to lose the role first, and if the rule were
 * broken nobody could give it back. It belongs to the on-demand `exclusive` project (scenario R5, negative half).
 * What can be shown safely: the platform declares the minimum the rule rests on, and above it a revoke goes through.
 */
describe('R5.last-roles-admin', () => {
  test('positive: with other holders present, revoking one Roles Admin succeeds', async () => {
    const second = await holder('r5-second', ROLES_ADMIN);
    expect(await isListed(ROLES_ADMIN, second)).toBe(true);
    expect(await isListed(ROLES_ADMIN, rolesAdmin)).toBe(true);

    expect((await setPlatformRoles(second.id, [], rolesAdmin.actor)).error).toBeUndefined();

    expect(await rolesOf(second.actor)).toEqual([]);
    expect(await isListed(ROLES_ADMIN, second)).toBe(false);
  });

  test('the platform declares a minimum of one holder for Roles Admin and for no other platform role', async () => {
    const platformId = ok(await readPlatformConfig(ADMIN), 'config').config.platformId;
    const policies = ok(await readRolePolicies(platformId, ADMIN), 'role policies').rolePolicies;

    const floors = Object.fromEntries(policies.map(policy => [policy.role, policy.minHolders ?? 0]));
    expect(floors).toEqual(Object.fromEntries(Object.values(PlatformRole).map(role => [role, role === ROLES_ADMIN ? 1 : 0])));
    // The count behind the floor is live and above it — the revoke in the case above was not the last one.
    expect(policies.find(policy => policy.role === ROLES_ADMIN)!.holders).toBeGreaterThan(1);
  });
});

describe('R6.self-assignment', () => {
  let adminOne: Subject;
  let adminTwo: Subject;

  beforeAll(async () => {
    adminOne = await holder('r6-one', ROLES_ADMIN);
    adminTwo = await holder('r6-two', ROLES_ADMIN);
  }, 120_000);

  const refusedOnSelf = async (act: () => ReturnType<typeof setPlatformRoles>) => {
    const before = await accessOf(adminOne.actor);
    expect(errorCode(await act())).toBe(PhoenixErrorCode.FORBIDDEN);
    expect(await accessOf(adminOne.actor)).toEqual(before);
  };

  test('negative: a Roles Admin grants itself a Platform role — refused, myRoles unchanged', async () => {
    await refusedOnSelf(() => setPlatformRoles(adminOne.id, [ROLES_ADMIN, SUPPORT], adminOne.actor));
    await refusedOnSelf(() => setOneRole(adminOne.id, SUPPORT, true, adminOne.actor));
  });

  test('negative: a Roles Admin grants itself a Feature role — refused, myRoles unchanged', async () => {
    await refusedOnSelf(() => setPlatformRoles(adminOne.id, [ROLES_ADMIN, PlatformRole.FEATURE_BETA_TESTER], adminOne.actor));
    await refusedOnSelf(() => setOneRole(adminOne.id, PlatformRole.FEATURE_BETA_TESTER, true, adminOne.actor));
  });

  test('negative: a Roles Admin revokes its own role — refused, myRoles unchanged', async () => {
    await refusedOnSelf(() => setPlatformRoles(adminOne.id, [], adminOne.actor));
    await refusedOnSelf(() => setOneRole(adminOne.id, ROLES_ADMIN, false, adminOne.actor));
  });

  test('positive: the two-person path — a second Roles Admin grants the first the same role', async () => {
    try {
      expect((await setOneRole(adminOne.id, SUPPORT, true, adminTwo.actor)).error).toBeUndefined();
      expect(await rolesOf(adminOne.actor)).toEqual([ROLES_ADMIN, SUPPORT]);
    } finally {
      ok(await setPlatformRoles(adminOne.id, [ROLES_ADMIN], adminTwo.actor), 'take the second role back');
    }
  });

  // FR-018a: a refusal by an assignment rule is recorded against its subject (server-go#210).
  test('negative: a self-grant refusal is recorded against the acting admin itself', async () => {
    await expectRefusalRecorded(adminOne.id, () => setOneRole(adminOne.id, SUPPORT, true, adminOne.actor));
  });
});
