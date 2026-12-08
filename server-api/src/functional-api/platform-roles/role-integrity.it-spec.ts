/**
 * Role integrity (workspace#027): the premises the rest of the suite stands on.
 *
 *  - X1 (test integrity): each of the run's 14 role users holds exactly its one role, and nothing of another family.
 *  - L2 (SC-005, FR-012): no legacy global role remains — none can be granted, none is offered, and the god-mode
 *    privilege is gone.
 *  - L3 (FR-020, FR-021, FR-022): the mutations the redesign deletes are not offered.
 *  - X2 (FR-004, SC-004): Platform Content Full Access holds create/read/update/delete over content it has no
 *    membership in, and still cannot escalate: no role assignment, no forum management, no space visibility.
 *
 * Phoenix: what somebody holds on the platform is `viewer.platformRoles` / `viewer.platformPrivileges`; on a space it
 * is the space's `can.privileges`. The platform's roles are `rolePolicies(resource: <platform>)`. Role names are
 * strings (`support`, `feature-beta-tester`), not an enum, and introspection is off outside dev mode, so "gone from
 * the schema" is asserted by asking for the thing and being told it does not exist.
 */
import { errorCode, execute, PlatformRole as Role, readPlatformConfig, readRolePolicies, setPlatformRoles, setRoles, setSpaceStatus, SpaceStatusEvent, TestUser, TestUserManager, type GraphqlActor } from '@alkemio/tests-lib';
import { PLATFORM_ROLES } from './capabilities.data';
import type { PlatformRole } from './capabilities.data';
import { plainUser, platformUser, type Person } from '../_support/platform-users';
import { newSpace, seat, type SpaceRef } from '../journey/conversion/move.support';
import { platformAccessOf, REFUSED, ROLE_SLUGS, roleUser, roleUserId, slug, unseeded } from './lists-audit.support';

const ADMIN = TestUser.GLOBAL_ADMIN;
const SEEDED = PLATFORM_ROLES.filter(role => !unseeded(role));

describe('X1.single-role-fixtures', () => {
  test('positive: every seeded role user holds exactly its one role', async () => {
    const held: Record<string, string[]> = {};
    const expected: Record<string, string[]> = {};
    for (const role of SEEDED) {
      held[role] = (await platformAccessOf(roleUser(role))).roles;
      expected[role] = [slug(role)];
    }
    expect(held).toEqual(expected);
  });

  // Skips itself, visibly, on a run that could not seed every role (global-setup.ts records the refusal in
  // `unseeded`); every case of an unseeded role is then skipped across the suite. On 2026-12-08 (develop d455e66) all
  // 14 are seeded — Platform Spaces Reader as the boot-seeded service account — and this runs.
  test.skipIf(SEEDED.length !== PLATFORM_ROLES.length)('positive: all 14 roles have a seeded user', () => {
    expect(SEEDED).toEqual([...PLATFORM_ROLES]);
  });

  /**
   * The privileges that mark a role family, each with the ONLY roles that may hold it on the platform — from
   * 027 contracts/privilege-map.md (target state) and FR-004 (the content CRUD cascade is Content Full Access's alone).
   * The per-role grant sets are asserted by rules/grantability.it-spec.ts; this is the tripwire: a role user that
   * shows a marker of another family is contaminated, and every "this role is refused" of the suite is void.
   */
  const MARKERS: Record<string, readonly PlatformRole[]> = {
    PLATFORM_ROLES_ASSIGN: ['PLATFORM_ROLES_ADMIN'],
    SET_SERVICE_PROFILE: ['PLATFORM_ROLES_ADMIN'],
    FEATURE_ROLE_ASSIGN: ['PLATFORM_ROLES_ADMIN', 'PLATFORM_USERS_ADMIN'],
    PLATFORM_ROLE_HOLDERS_READ: ['PLATFORM_ROLES_ADMIN', 'PLATFORM_AUDIT_READER'],
    FEATURE_ROLE_HOLDERS_READ: ['PLATFORM_ROLES_ADMIN', 'PLATFORM_AUDIT_READER', 'PLATFORM_USERS_ADMIN'],
    PLATFORM_AUDIT_READ: ['PLATFORM_AUDIT_READER'],
    PLATFORM_USERS_ADMIN: ['PLATFORM_USERS_ADMIN'],
    PLATFORM_SETTINGS_ADMIN: ['PLATFORM_SETTINGS_ADMIN'],
    PLATFORM_OPERATIONS_ADMIN: ['PLATFORM_OPERATIONS_ADMIN'],
    PLATFORM_CONTENT_FULL_ACCESS: ['PLATFORM_CONTENT_FULL_ACCESS'],
    CREATE: ['PLATFORM_CONTENT_FULL_ACCESS'],
    UPDATE: ['PLATFORM_CONTENT_FULL_ACCESS'],
    DELETE: ['PLATFORM_CONTENT_FULL_ACCESS'],
    PLATFORM_FORUM_MANAGE: ['PLATFORM_SUPPORT'],
    PLATFORM_SUPPORT_LISTS_READ: ['PLATFORM_SUPPORT'],
    CREATE_ORGANIZATION: ['PLATFORM_SUPPORT', 'FEATURE_ORGANIZATION_CREATOR'],
    TRANSFER_RESOURCE_OFFER: ['PLATFORM_RESOURCE_ADMIN'],
    ACCESS_VIRTUAL_ASSISTANT: ['FEATURE_VIRTUAL_ASSISTANT'],
  };

  test('negative: no role user holds a privilege of another family on the platform', async () => {
    const offenders: string[] = [];
    const seen = new Set<string>();
    for (const role of SEEDED) {
      const { privileges } = await platformAccessOf(roleUser(role));
      for (const privilege of privileges) seen.add(privilege);
      // The catch-all is retired for everybody (L2 proves it for the many-role admin persona as well).
      if (privileges.includes('PLATFORM_ADMIN')) offenders.push(`${role} holds PLATFORM_ADMIN`);
      for (const [marker, owners] of Object.entries(MARKERS)) {
        if (privileges.includes(marker) && !owners.includes(role)) offenders.push(`${role} holds ${marker}`);
      }
    }
    expect(offenders).toEqual([]);
    // Not vacuous: every marker is a privilege this server really hands to somebody among the role users, so "does
    // not hold it" cannot be the answer to a misspelt or renamed privilege.
    expect(Object.keys(MARKERS).filter(marker => !seen.has(marker))).toEqual([]);
  });
});

describe('L2.legacy-roles-gone', () => {
  /** The ten legacy role names (legacy RoleName enum) under the spelling Phoenix uses for roles, and as they were. */
  const LEGACY_ROLE_NAMES = [
    'GLOBAL_ADMIN',
    'GLOBAL_SUPPORT',
    'GLOBAL_LICENSE_MANAGER',
    'GLOBAL_COMMUNITY_READER',
    'GLOBAL_SPACES_READER',
    'GLOBAL_PLATFORM_MANAGER',
    'GLOBAL_SUPPORT_MANAGER',
    'PLATFORM_BETA_TESTER',
    'PLATFORM_VC_CAMPAIGN',
    'PLATFORM_ASSISTANT_ACCESS',
  ];
  const kebab = (name: string) => name.toLowerCase().replace(/_/g, '-');
  /** Plus the legacy credential spellings that differ from the role name. */
  const LEGACY_SPELLINGS = [...new Set([...LEGACY_ROLE_NAMES, ...LEGACY_ROLE_NAMES.map(kebab), 'global-community-read', 'global-spaces-read', 'beta-tester', 'vc-campaign', 'assistant-access'])];

  test('negative: none of the 10 legacy roles can be given to anybody, under any of its spellings', async () => {
    const subject = await plainUser('pr-l2');
    // Control: the same call with a target role is accepted.
    expect((await setPlatformRoles(subject.id, [Role.FEATURE_BETA_TESTER], ADMIN)).error).toBeUndefined();
    expect((await platformAccessOf(subject.actor)).roles).toEqual([Role.FEATURE_BETA_TESTER]);

    const answers: Record<string, string | undefined> = {};
    for (const name of LEGACY_SPELLINGS) answers[name] = errorCode(await setPlatformRoles(subject.id, [name], ADMIN));
    expect(answers).toEqual(Object.fromEntries(LEGACY_SPELLINGS.map(name => [name, 'VALIDATION'])));

    // Nothing moved: the subject holds what it held.
    expect((await platformAccessOf(subject.actor)).roles).toEqual([Role.FEATURE_BETA_TESTER]);
    expect((await setPlatformRoles(subject.id, [], ADMIN)).error).toBeUndefined();
  });

  test('negative: the platform offers exactly the 14 target roles', async () => {
    const config = await readPlatformConfig(ADMIN);
    const policies = await readRolePolicies(config.data!.config.platformId, roleUser('PLATFORM_ROLES_ADMIN'));
    expect(policies.error, JSON.stringify(policies.error)).toBeUndefined();
    expect([...new Set(policies.data!.rolePolicies.map(row => row.role))].sort()).toEqual([...ROLE_SLUGS].sort());
  });

  test('negative: the god-mode privileges are gone and the assigner privilege is PLATFORM_ROLES_ASSIGN', async () => {
    // The admin persona holds eight Platform roles at once — everything short of Audit Reader and Spaces Reader — and
    // still has no catch-all: what it may do is the sum of its roles.
    const admin = await platformAccessOf(ADMIN);
    expect(admin.roles.length).toBeGreaterThan(1);
    expect(admin.privileges).not.toContain('PLATFORM_ADMIN');
    expect(admin.privileges).not.toContain('GRANT_GLOBAL_ADMINS');
    expect(admin.privileges).not.toContain('GRANT');
    expect(admin.privileges).toContain('PLATFORM_ROLES_ASSIGN');
    expect((await platformAccessOf(roleUser('PLATFORM_ROLES_ADMIN'))).privileges).toContain('PLATFORM_ROLES_ASSIGN');
  });

  // NOT EXPRESSIBLE through the API (seen 2026-12-08 on develop d455e66): the legacy case read the enums
  // AuthorizationCredential and CredentialType by introspection. Phoenix has neither type (a role is a String, a
  // credential is not an API concept) and answers introspection INTERNAL outside dev mode. What the case guarded —
  // that a legacy value is still known to the server — is the first two cases above.
  test.skip('negative: AuthorizationCredential and CredentialType list none of the 10 legacy credentials', () => {});

  // NOT RUN from a spec (seen 2026-12-08 on develop d455e66): SC-005 is "verifiable by query: zero stored credential
  // rows of any retired legacy type". Specs have no database access on Phoenix (harnessPostgresConfigured() is false),
  // and the legacy tables `credential` / `role` are not Phoenix's. The by-hand read-only check on that date is in the
  // hand-back of this pass.
  test.skip('negative: zero stored credential rows of a retired type and zero retired role rows remain (SC-005 query)', () => {});
});

describe('L3.retired-surfaces-gone', () => {
  const RETIRED_MUTATIONS = [
    // FR-022 — generic credential writes past the rule engine
    'grantCredentialToUser',
    'revokeCredentialFromUser',
    'grantCredentialToOrganization',
    'revokeCredentialFromOrganization',
    // FR-021 — Wingback
    'createWingbackAccount',
    'adminWingbackCreateTestCustomer',
    'adminWingbackGetCustomerEntitlements',
    // FR-020 — the platform-settings mutations
    'updateUserPlatformSettings',
    'updateOrganizationPlatformSettings',
    'updateSpacePlatformSettings',
  ];
  /** What does those jobs on Phoenix: role assignment, rename (updateActor.handle), space visibility. */
  const SUCCESSORS = ['setPlatformRoles', 'setPlatformRole', 'updateActor', 'setSpaceStatus'];

  /**
   * Introspection is off, so each name is asked for bare: `mutation { <name> }`. GraphQL validation answers one error
   * per broken rule. A field the schema does not have breaks exactly one (it is not a field of Mutation). A field it
   * has, asked for without its required arguments and selection, breaks several. Both are HTTP 422 VALIDATION and
   * nothing is executed.
   */
  const askBare = async (name: string, actor: GraphqlActor) => {
    const res = await execute<unknown, Record<string, never>>(`mutation { ${name} }`, {}, actor);
    return { status: res.error?.status, codes: res.error?.errors.map(e => e.code) ?? [] };
  };

  test('negative: none of the ten deleted mutations is offered; their successors are', async () => {
    const actor = roleUser('PLATFORM_AUDIT_READER');
    // Control: the successors exist — more than the single "no such field" error.
    for (const name of SUCCESSORS) {
      const asked = await askBare(name, actor);
      expect(asked.status, name).toBe(422);
      expect(asked.codes.length, name).toBeGreaterThan(1);
    }
    for (const name of RETIRED_MUTATIONS) {
      expect(await askBare(name, actor), name).toEqual({ status: 422, codes: ['VALIDATION'] });
    }
  });
});

describe('X2.root-cascade-limits', () => {
  const CONTENT = 'PLATFORM_CONTENT_FULL_ACCESS';
  const CAN = 'query SpacePrivileges($id: UUID!) { node(id: $id) { ... on Space { status can { privileges } } } }';
  const MEMBERS = 'query SpaceMembers($id: UUID!) { members(resource: $id) { edges { node { actor { id } roles } } } }';
  type SpaceView = { node: { status: string; can: { privileges: string[] } } | null };
  type MembersView = { members: { edges: { node: { actor: { id: string }; roles: string[] } }[] } };

  let space: SpaceRef;
  let member: Person;

  const spaceAsSeenBy = async (actor: GraphqlActor) => {
    const res = await execute<SpaceView, { id: string }>(CAN, { id: space.id }, actor);
    if (res.error || !res.data.node) throw new Error(`space as seen: ${JSON.stringify(res.error ?? res.data)}`);
    return res.data.node;
  };
  const rolesIn = async (): Promise<Record<string, string[]>> => {
    const res = await execute<MembersView, { id: string }>(MEMBERS, { id: space.id }, ADMIN);
    if (res.error) throw new Error(`members: ${JSON.stringify(res.error)}`);
    return Object.fromEntries(res.data.members.edges.map(edge => [edge.node.actor.id, [...edge.node.roles].sort()]));
  };

  beforeAll(async () => {
    // A restricted space of the admin persona with one ordinary member; Content Full Access is a stranger to it.
    space = await newSpace({ account: (await TestUserManager.user(ADMIN)).accountId }, 'RESTRICTED');
    member = await plainUser('pr-x2-member');
    await seat(member, [space]);
  }, 300_000);

  test.skipIf(!!unseeded(CONTENT))('positive: holds create, read, update and delete on a space it has no membership in', async () => {
    expect(Object.keys(await rolesIn())).not.toContain(roleUserId(CONTENT));
    expect((await spaceAsSeenBy(roleUser(CONTENT))).can.privileges).toEqual(expect.arrayContaining(['CREATE', 'READ', 'UPDATE', 'DELETE']));
    // Control: it comes from the role — an ordinary member of the very space holds none of the write privileges.
    const asMember = (await spaceAsSeenBy(member.actor)).can.privileges;
    for (const privilege of ['CREATE', 'UPDATE', 'DELETE']) expect(asMember, privilege).not.toContain(privilege);
  });

  test.skipIf(!!unseeded(CONTENT))('negative: cannot assign a role — neither a platform role nor a role in that space', async () => {
    const content = roleUser(CONTENT);
    const target = await plainUser('pr-x2-target');

    // A platform (Feature) role. Control afterwards: a Users Admin makes the very same grant.
    expect(REFUSED).toContain(errorCode(await setPlatformRoles(target.id, [Role.FEATURE_VC_CAMPAIGN], content)));
    expect((await platformAccessOf(target.actor)).roles).toEqual([]);
    const usersAdmin = await platformUser('pr-x2-ua', Role.USERS_ADMIN);
    expect((await setPlatformRoles(target.id, [Role.FEATURE_VC_CAMPAIGN], usersAdmin.actor)).error).toBeUndefined();
    expect((await setPlatformRoles(target.id, [], ADMIN)).error).toBeUndefined();

    // A role in the space: making the member an admin, and making itself one.
    expect(REFUSED).toContain(errorCode(await setRoles(space.id, member.id, ['member', 'admin'], content)));
    expect(REFUSED).toContain(errorCode(await setRoles(space.id, roleUserId(CONTENT), ['member', 'admin'], content)));
    const roles = await rolesIn();
    expect(roles[member.id]).toEqual(['member']);
    expect(Object.keys(roles)).not.toContain(roleUserId(CONTENT));
    // Control: the space's admin makes the same change.
    expect((await setRoles(space.id, member.id, ['member', 'admin'], ADMIN)).error).toBeUndefined();
    expect((await rolesIn())[member.id]).toEqual(['admin', 'member']);
    expect((await setRoles(space.id, member.id, ['member'], ADMIN)).error).toBeUndefined();
  });

  // The legacy case proved DELETE on a discussion, then the refused deleteDiscussion. On Phoenix a discussion's
  // privileges cannot be read (node(<discussion>) { can } answers UNAVAILABLE; a forum category's `can` is the same
  // [CREATE, READ, READ_META] for everybody — seen 2026-12-08 on develop d455e66), and a new discussion mails every
  // user. So this case pins the gate privilege; the refused delete of somebody else's discussion is the cell
  // A15.deleteDiscussion × PLATFORM_CONTENT_FULL_ACCESS in roles/platform-content-full-access.it-spec.ts.
  test.skipIf(!!unseeded(CONTENT) || !!unseeded('PLATFORM_SUPPORT'))('negative: cannot manage the forum — holds the platform-wide DELETE and not PLATFORM_FORUM_MANAGE', async () => {
    const content = (await platformAccessOf(roleUser(CONTENT))).privileges;
    expect(content).toContain('DELETE');
    expect(content).not.toContain('PLATFORM_FORUM_MANAGE');
    // Control: the privilege exists here and its owner, Platform Support, holds it.
    expect((await platformAccessOf(roleUser('PLATFORM_SUPPORT'))).privileges).toContain('PLATFORM_FORUM_MANAGE');
  });

  test.skipIf(!!unseeded(CONTENT))('negative: cannot change visibility — holds UPDATE on the space, the status change is refused, the space stays ACTIVE', async () => {
    const content = roleUser(CONTENT);
    expect((await spaceAsSeenBy(content)).can.privileges).toContain('UPDATE');

    for (const event of [SpaceStatusEvent.Demo, SpaceStatusEvent.Archive]) {
      expect(REFUSED, event).toContain(errorCode(await setSpaceStatus(space.id, event, content)));
    }
    expect((await spaceAsSeenBy(ADMIN)).status).toBe('ACTIVE');

    // Control: the role that owns space visibility (License Manager, A14) makes the same change.
    const licenseManager = await platformUser('pr-x2-lm', Role.LICENSE_MANAGER);
    expect((await setSpaceStatus(space.id, SpaceStatusEvent.Demo, licenseManager.actor)).error).toBeUndefined();
    expect((await spaceAsSeenBy(ADMIN)).status).toBe('DEMO');
  });
});
