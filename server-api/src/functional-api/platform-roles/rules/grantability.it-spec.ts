/**
 * Every role can be given and taken back, and the holder really gets what the role is for (027: G1, G2; SC-009,
 * FR-026).
 *
 *  - G1: for each of the 14 roles, on a throwaway user: before → grant → the user holds exactly that role, has the
 *    privileges the role is for and no other role's, is on the role's holder list, and one action the role owns
 *    succeeds → revoke → everything is as before, the holder list no longer shows the user and the same action is
 *    refused.
 *  - G2: each Feature role can be given to and taken back from an organisation, and the grant is in the audit trail
 *    with the organisation as its subject.
 *
 * Phoenix (seen 2026-12-08 on develop d455e66): see rules.support.ts for the surface. The owned action of a role is
 * that capability's entry in the role matrix (`_support/phoenix-invocations.ts`), called here as the throwaway user —
 * so "the role works" means the same call in both suites. A role makes ONE round trip (`tripOf`) that its three cases
 * read: every Platform-role change mails every Roles Admin, and three trips a role would triple that mail.
 *
 * What a role must add (`GRANTS`) comes from the 027 privilege map (legacy `GRANT_ADDS`), in the privileges that
 * exist on Phoenix. Compared exactly, within the privileges 027 names: a role that added another role's privilege
 * fails. Left out, with the reason:
 *  - RECEIVE_NOTIFICATIONS_ADMIN and AUTHORIZATION_RESET do not exist on Phoenix (admin mail is routed by purpose —
 *    notifications/platform/platform-admin-notification-routing.it-spec.ts; there is no authorization reset);
 *  - FEATURE_ROLE_HOLDERS_READ comes with PLATFORM_ROLE_HOLDERS_READ (027 H1: whoever reads the Platform lists reads
 *    the Feature lists);
 *  - NEEDS A RULING: Phoenix also gives console privileges 027 has no row for — PLATFORM_SECTION_*, PLATFORM_LIST_*,
 *    READ / READ_META on the platform node for Roles Admin, Users Admin and Audit Reader, TRANSFER_RESOURCE_* for
 *    Resource Admin, FILE_DELETE for Content Full Access — and SELF_LEAVE for any holder (signed
 *    FC-LEAVE-ANY-DECLARED-ROLE). They are not asserted, because nothing but the server's own answer says which role
 *    should have which. Create / update / delete on the platform are asserted: Content Full Access alone.
 */
import { errorCode, PlatformRole, setPlatformRoles, setSetting } from '@alkemio/tests-lib';
import { PLATFORM_ROLES } from '../capabilities.data';
import { phoenixPlatformRole } from '../../platform/authorization-platform-mutation';
import { cleanupCreated, isDenied, PHOENIX_INVOCATIONS, type PhoenixCall, type PhoenixInvocation } from '../_support/phoenix-invocations';
import { newOrganization, type Org } from '../../roleset/_support/organizations';
import { ADMIN, accessOf, auditOf, FEATURE_ROLES, holder, isListed, NO_SERVICE_PROFILE, ok, subject, type Access, type Subject } from './rules.support';

const R = PlatformRole;

/** What each role adds, among the privileges 027 names. */
const GRANTS: Record<string, string[]> = {
  [R.ROLES_ADMIN]: ['FEATURE_ROLE_ASSIGN', 'FEATURE_ROLE_HOLDERS_READ', 'PLATFORM_ROLES_ASSIGN', 'PLATFORM_ROLE_HOLDERS_READ', 'SET_SERVICE_PROFILE'],
  [R.CONTENT_FULL_ACCESS]: ['PLATFORM_CONTENT_FULL_ACCESS', 'PLATFORM_PROMOTE_MANAGE'],
  [R.RESOURCE_ADMIN]: [],
  [R.SETTINGS_ADMIN]: ['PLATFORM_SETTINGS_ADMIN'],
  [R.OPERATIONS_ADMIN]: ['PLATFORM_OPERATIONS_ADMIN'],
  [R.USERS_ADMIN]: ['FEATURE_ROLE_ASSIGN', 'FEATURE_ROLE_HOLDERS_READ', 'PLATFORM_SECOND_FACTOR_RESET', 'PLATFORM_USERS_ADMIN'],
  [R.SUPPORT]: ['CREATE_ORGANIZATION', 'PLATFORM_FORUM_MANAGE', 'PLATFORM_SECOND_FACTOR_RESET', 'PLATFORM_SUPPORT_LISTS_READ'],
  [R.LICENSE_MANAGER]: ['PLATFORM_LICENSING_LISTS_READ', 'PLATFORM_PROMOTE_MANAGE'],
  [R.SPACES_READER]: [],
  [R.AUDIT_READER]: ['FEATURE_ROLE_HOLDERS_READ', 'PLATFORM_AUDIT_READ', 'PLATFORM_ROLE_HOLDERS_READ'],
  [R.FEATURE_BETA_TESTER]: [],
  [R.FEATURE_VIRTUAL_ASSISTANT]: ['ACCESS_VIRTUAL_ASSISTANT'],
  [R.FEATURE_ORGANIZATION_CREATOR]: ['CREATE_ORGANIZATION'],
  [R.FEATURE_VC_CAMPAIGN]: [],
};
/** The privileges 027 names: every role's, minus the console vocabulary Phoenix added (file header). */
const NAMED_BY_027 = (privilege: string) =>
  /^(PLATFORM_(?!SECTION_|LIST_)|FEATURE_)/.test(privilege) || ['SET_SERVICE_PROFILE', 'CREATE_ORGANIZATION', 'ACCESS_VIRTUAL_ASSISTANT'].includes(privilege);
const WRITES = ['CREATE', 'UPDATE', 'DELETE'];

/**
 * One action the role owns (a capability id of the role matrix), run as the throwaway user while it holds the role
 * and again after the revoke. The three Feature roles without an administrative action are F1–F3
 * (feature-roles.it-spec.ts). Each call makes its own target, so nothing here uses up a target of the role files.
 */
const OWNED_ACTION: Record<string, string | undefined> = {
  [R.ROLES_ADMIN]: 'A2.assignPlatformRoleToUser',
  [R.USERS_ADMIN]: 'A20b.usersInRole',
  [R.AUDIT_READER]: 'A19.audit-log-analyze',
  [R.SETTINGS_ADMIN]: 'A10.updatePlatformSettings',
  [R.SUPPORT]: 'A6.createOrganization',
  [R.FEATURE_ORGANIZATION_CREATOR]: 'A6.createOrganization',
  [R.CONTENT_FULL_ACCESS]: 'A8.deleteCallout',
  [R.LICENSE_MANAGER]: 'A14.adminUpdateSpaceVisibility',
  [R.RESOURCE_ADMIN]: 'A9.transferInnovationPackToAccount',
  // PHOENIX GAP (seen 2026-12-08 on develop d455e66): the one operational mutation, `ops(command, args)`, has two
  // commands under PLATFORM_OPERATIONS_ADMIN and neither can run beside other tests — "outbox-replay" re-sends real
  // outbox events (it validates its arguments before it checks the caller, so a harmless invalid call proves
  // nothing), and the search reindex is platform-wide. The role matrix has no A11 entry for the same reason.
  [R.OPERATIONS_ADMIN]: undefined,
  [R.SPACES_READER]: undefined,
};
const PROVEN_BY_FEATURE_SCENARIOS: string[] = [R.FEATURE_BETA_TESTER, R.FEATURE_VIRTUAL_ASSISTANT, R.FEATURE_VC_CAMPAIGN];

type Attempt = { call?: PhoenixCall; verified?: unknown; threw?: unknown };
type Trip = { baseline: Access; held: Access; listedWhileHeld: boolean; allowed: Attempt; after: Access; listedAfter: boolean; refused: Attempt };

const attempt = async (invocation: PhoenixInvocation | undefined, person: Subject, positive: boolean): Promise<Attempt> => {
  if (!invocation) return {};
  try {
    const call = await invocation.call(person.actor, positive);
    if (!positive || call.result.error || !invocation.verify) return { call };
    return { call, verified: await invocation.verify(call).then(() => true, (e: unknown) => e) };
  } catch (threw) {
    return { threw };
  }
};

const roundTrip = async (role: string, invocation: PhoenixInvocation | undefined): Promise<Trip> => {
  const person = await subject(`g1-${role}`);
  const baseline = await accessOf(person.actor);
  if (role === R.SPACES_READER) ok(await setSetting(person.id, 'core', 'service_profile', true, ADMIN), 'mark as a service account');
  ok(await setPlatformRoles(person.id, [role], ADMIN), `grant ${role}`);
  const held = await accessOf(person.actor);
  const listedWhileHeld = await isListed(role, person);
  const allowed = await attempt(invocation, person, true);
  ok(await setPlatformRoles(person.id, [], ADMIN), `revoke ${role}`);
  const after = await accessOf(person.actor);
  const listedAfter = await isListed(role, person);
  const refused = await attempt(invocation, person, false);
  return { baseline, held, listedWhileHeld, allowed, after, listedAfter, refused };
};

const added = (before: string[], after: string[]) => after.filter(privilege => !before.includes(privilege));
const sorted = (list: string[]) => [...list].sort();

// The posts the Content Full Access action deletes are made by the admin persona; whatever is left goes with the file.
afterAll(cleanupCreated, 120_000);

describe('G1.every-role-round-trip', () => {
  describe.each(PLATFORM_ROLES)('%s', legacy => {
    const role = phoenixPlatformRole(legacy);
    const actionId = OWNED_ACTION[role];
    const invocation = actionId ? PHOENIX_INVOCATIONS[actionId] : undefined;
    let made: Promise<Trip> | undefined;
    /** The role's one round trip, made by whichever case runs first. */
    const tripOf = () => (made ??= roundTrip(role, invocation));

    // PHOENIX DEFECT: NO_SERVICE_PROFILE (rules.support.ts) — Platform Spaces Reader cannot be given to anybody.
    const roleTest = role === R.SPACES_READER ? test.skip : test;
    const unavailable = role === R.SPACES_READER ? ` (${NO_SERVICE_PROFILE})` : '';

    roleTest(`positive: grant adds exactly its privileges; revoke removes them and the holder entry${unavailable}`, async () => {
      const trip = await tripOf();
      expect(trip.baseline.roles).toEqual([]);

      expect(trip.held.roles).toEqual([role]);
      const gained = added(trip.baseline.privileges, trip.held.privileges);
      expect(sorted(gained.filter(NAMED_BY_027))).toEqual(sorted(GRANTS[role]));
      expect(sorted(gained.filter(privilege => WRITES.includes(privilege)))).toEqual(role === R.CONTENT_FULL_ACCESS ? sorted(WRITES) : []);
      expect(trip.listedWhileHeld).toBe(true);

      expect(trip.after).toEqual(trip.baseline);
      expect(trip.listedAfter).toBe(false);
    }, 180_000);

    if (PROVEN_BY_FEATURE_SCENARIOS.includes(role)) return;

    if (!invocation) {
      // Spaces Reader: PHOENIX DEFECT, NO_SERVICE_PROFILE. Operations Admin: PHOENIX GAP, see OWNED_ACTION. Legacy ran
      // A16.createPlatformRolesAccess and A11.adminCommunicationEnsureAccessToCommunications; neither exists here.
      const why = role === R.SPACES_READER ? NO_SERVICE_PROFILE : 'no operational action that is safe on a shared stack';
      test.skip(`positive: one owned action succeeds while the role is held (${why})`, () => {});
      test.skip(`negative: the owned action is denied after the revoke (${why})`, () => {});
      return;
    }

    // A reproduced Phoenix defect on this cell of the role matrix (its note is in _support/phoenix-invocations*.ts):
    // the positive cannot pass, and without it the refusal after the revoke has no control, so both stay skipped.
    const defect = invocation.defects?.[legacy]?.half === 'positive';
    const actionTest = defect ? test.skip : test;
    const flagged = defect ? ' (PHOENIX DEFECT on this cell of the role matrix)' : '';

    actionTest(`positive: ${actionId} succeeds while the role is held${flagged}`, async () => {
      const { allowed } = await tripOf();
      expect(allowed.threw, String(allowed.threw)).toBeUndefined();
      expect(allowed.call!.result.error, JSON.stringify(allowed.call!.result.error)).toBeUndefined();
      // What the action must visibly change was read back (the matrix's own check for this capability).
      if (invocation.verify) expect(allowed.verified, String(allowed.verified)).toBe(true);
    }, 180_000);

    actionTest(`negative: ${actionId} is denied at the root field after the revoke${flagged}`, async () => {
      const { allowed, refused } = await tripOf();
      // Control: the same person's same call went through a moment earlier, while the role was held.
      expect(allowed.call?.result.error, JSON.stringify(allowed.call?.result.error ?? allowed.threw)).toBeUndefined();
      expect(allowed.call).toBeDefined();

      expect(refused.threw, String(refused.threw)).toBeUndefined();
      const call = refused.call!;
      const denied = invocation.refused ? invocation.refused(call) : isDenied(call.result, invocation.gate);
      expect(denied, `${errorCode(call.result) ?? 'allowed'}: ${JSON.stringify(call.result.error ?? call.result.data)}`).toBe(true);
    }, 180_000);
  });
});

describe('G2.organization-holder', () => {
  let org: Org;
  let usersAdmin: Subject;

  beforeAll(async () => {
    org = await newOrganization();
    usersAdmin = await holder('g2-users-admin', R.USERS_ADMIN);
  }, 120_000);

  afterAll(async () => {
    await setPlatformRoles(org.id, [], ADMIN);
  });

  test.each(FEATURE_ROLES)('positive: %s — grant lists the organization, revoke removes it', async role => {
    expect(await isListed(role, org, 'organization')).toBe(false);

    expect((await setPlatformRoles(org.id, [role], usersAdmin.actor)).error).toBeUndefined();
    expect(await isListed(role, org, 'organization')).toBe(true);

    expect((await setPlatformRoles(org.id, [], usersAdmin.actor)).error).toBeUndefined();
    expect(await isListed(role, org, 'organization')).toBe(false);
  });

  // Legacy left this as a todo: its audit tool could only be asked about a user. `auditEntries(subject)` takes any id.
  test('positive: organization-subject audit record', async () => {
    const auditor = await holder('g2-auditor', R.AUDIT_READER);
    const role = R.FEATURE_VIRTUAL_ASSISTANT;
    const before = await auditOf(org.id, auditor.actor);

    ok(await setPlatformRoles(org.id, [role], usersAdmin.actor), 'grant');
    const afterGrant = await auditOf(org.id, auditor.actor);
    expect(afterGrant).toHaveLength(before.length + 1);
    expect(afterGrant[0]).toMatchObject({
      category: 'platform_role_assignment',
      subjectId: org.id,
      initiator: { id: usersAdmin.id },
      payload: { granted: [role], removed: [] },
    });

    ok(await setPlatformRoles(org.id, [], usersAdmin.actor), 'revoke');
    const afterRevoke = await auditOf(org.id, auditor.actor);
    expect(afterRevoke).toHaveLength(before.length + 2);
    expect(afterRevoke[0]).toMatchObject({
      category: 'platform_role_assignment',
      subjectId: org.id,
      initiator: { id: usersAdmin.id },
      payload: { granted: [], removed: [role] },
    });
  });
});
