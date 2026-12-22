import {
  apply,
  NotificationCategory,
  readMembers,
  readNotifications,
  readRequests,
  readRolesOf,
  registerTestUser,
  RequestState,
  setRoles,
  setSetting,
  TestUser,
  TestUserManager,
  UniqueIDGenerator,
  type GraphqlActor,
} from '@alkemio/tests-lib';
import { parkActor, ParkMode, readOrganization } from '@alkemio/tests-lib/domain/organizations';
import { must } from '../helpers/lib-actor.helper';
import { addOrganizationAssociate, setOrganizationRoles, type OrganizationRole } from '../helpers/organization.helper';

/**
 * Helpers for the organization-user-associates walks (workspace#062), ported to Phoenix.
 *
 * Phoenix sets roles on any resource (space, organization) through one `setRoles(resource, actor, roles)` and
 * reads them through `members(resource, role)`, so the two helpers other areas import
 * (authz-admin-guard/org-associates-authorization.spec.ts) are plain role calls on the organization id — the legacy
 * `roleSetId` is the organization id itself.
 *
 * Organizations can be created (`createTestOrganization` in ../helpers/organization.helper.ts), and invitations,
 * applications and role changes work through the API. The organization pages render again since server-go 802cf14
 * (DEFECT-1 is fixed), so the browser walks run too (test-suites#799). The pre-port helpers are in git history
 * (git show d0a79b7:client-web/src/functional-e2e/organization-user-associates/organization-user-associates.helpers.ts).
 */

/** One suffix per spec file (module load): keeps organization names and fixture users run-unique. */
export const runSuffix = UniqueIDGenerator.getID().slice(0, 8).toLowerCase();

/** A throwaway user of one walk: never a shared persona, so its pending lists and inbox hold this run's rows only. */
export type WalkUser = { id: string; email: string; displayName: string; actor: GraphqlActor };

/**
 * Registers and verifies a throwaway user named "<label> <runSuffix>" and signs it in. Sequential on purpose: each
 * registration waits for its own verification mail.
 */
export const registerWalkUser = async (label: string): Promise<WalkUser> => {
  const account = await registerTestUser({
    prefix: label.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
    name: { first: label, last: runSuffix },
  });
  return {
    id: account.id,
    email: account.email,
    displayName: `${label} ${runSuffix}`,
    actor: { session: account.session },
  };
};

/** Legacy role names map onto Phoenix's lower-case role strings (`RoleName.Associate` → `associate`). */
const roleOf = (role: string): string => role.toLowerCase();

/** Adds `role` to the roles `userId` holds on the organization (an idempotent merge), as `actor`. */
export const assignUserRoleOnOrganization = async (
  organizationId: string,
  userId: string,
  role: string,
  actor: GraphqlActor = TestUser.GLOBAL_ADMIN
): Promise<void> => {
  const held = await readRolesOf(organizationId, userId, actor);
  const wanted = [...new Set([...held, roleOf(role)])];
  if (wanted.length !== held.length) {
    must(await setRoles(organizationId, userId, wanted, actor), `setRoles(${roleOf(role)}) on ${organizationId}`);
  }
};

/** Ids of the users holding `role` on the organization, read as `actor`. */
export const getUserIdsInRole = async (
  organizationId: string,
  role: string,
  actor: GraphqlActor = TestUser.GLOBAL_ADMIN
): Promise<string[]> => {
  const data = must(
    await readMembers(organizationId, actor, { role: roleOf(role), actorType: 'user' }),
    `members(${organizationId}, ${roleOf(role)})`
  );
  return data.members.edges.map(e => e.node.actor.id);
};

/** The roles `userId` holds on the organization, sorted (`[]` when it holds none). */
export const organizationRolesOf = async (
  organizationId: string,
  userId: string,
  actor: GraphqlActor = TestUser.GLOBAL_ADMIN
): Promise<string[]> => [...(await readRolesOf(organizationId, userId, actor))].sort();

/**
 * The organization's membership requests about `userId` that are still open: invitations (`INVITED`, direction
 * OUTBOUND) and applications (`NEW`, direction INBOUND). Phoenix serves both through the one `requests(resource)`
 * read (the legacy `applications` / `invitations` / `platformInvitations` lists).
 */
export const openOrganizationRequestsFor = async (
  organizationId: string,
  userId: string,
  actor: GraphqlActor = TestUser.GLOBAL_ADMIN
): Promise<Array<{ id: string; state: string | null | undefined; direction: string }>> =>
  must(await readRequests({ resource: organizationId }, actor), `requests(${organizationId})`)
    .requests.edges.map(e => e.node)
    .filter(r => r.actor?.id === userId && (r.state === RequestState.Invited || r.state === RequestState.New))
    .map(r => ({ id: r.id, state: r.state, direction: r.direction }));

/**
 * The ids of the actors carried by `reader`'s in-app rows of `type` about `organizationId`
 * (`payload.refs.organizations` names the organization, `payload.refs.actors` the people the row is about).
 * Scoped on purpose: a row about another organization can neither satisfy a precondition nor be required to go.
 */
export const getInAppActorIdsForType = async (
  reader: GraphqlActor,
  type: string,
  organizationId: string
): Promise<string[]> => {
  const rows = must(
    await readNotifications(reader, [NotificationCategory.Organization]),
    'organization notifications'
  ).notifications.edges.map(e => e.node);
  return rows.flatMap(row => {
    const refs = (row.payload as { refs?: { organizations?: string[]; actors?: string[] } } | null)?.refs;
    return row.type === type && refs?.organizations?.includes(organizationId) ? [...new Set(refs.actors ?? [])] : [];
  });
};

/**
 * Removes what a walk created: the organizations first (their requests and roles go with them), then the throwaway
 * users. server-go deletes both through `parkActor`: an organisation with SCRUB, a user with KEPT. Everything is attempted before anything is reported, and
 * a leftover fails the calling `afterAll` — a teardown that only logs leaves fixtures behind a green run.
 */
export const tearDownWalk = async (fixtures: {
  organizations?: Array<{ id: string } | undefined>;
  users?: Array<{ id: string; email: string } | undefined>;
}): Promise<void> => {
  const targets = [
    ...(fixtures.organizations ?? []).map(o => ({ what: 'organization', id: o?.id })),
    ...(fixtures.users ?? []).map(u => ({ what: `user ${u?.email}`, id: u?.id })),
  ];
  const failures: string[] = [];
  for (const { what, id } of targets) {
    if (!id) continue; // beforeAll failed before creating it
    // An organisation is removed with SCRUB only since server-go v1.5.0 (KEPT answers VALIDATION); a user keeps KEPT.
    const res = await parkActor(id, TestUser.GLOBAL_ADMIN, what === 'organization' ? ParkMode.SCRUB : ParkMode.KEPT);
    if (res.error) failures.push(`${what} (${id}): ${JSON.stringify(res.error.errors)}`);
  }
  if (failures.length > 0) {
    throw new Error(`${failures.length} fixture(s) could not be removed:\n  ${failures.join('\n  ')}`);
  }
};

// ─── Restored from the pre-port helpers (test-suites#799, H-5) ─────────────

/** `apply` for `userId` to an organization as `actor` (the organization has no application form: empty answers). */
export const applyToOrganizationViaApi = (organizationId: string, userId: string, actor: GraphqlActor) =>
  apply(organizationId, userId, [], actor);

/**
 * What the organization tells `actor` about applying: its membership status (`NONE`, `MEMBER`, `INVITED`,
 * `APPLIED`) and whether it may apply now (`can.apply`). server-go has no stored per-organization rule: `can.apply`
 * is evaluated on each read (membership_request.sql:143).
 */
export const getAssociateEligibility = async (
  organizationId: string,
  actor: GraphqlActor
): Promise<{ status: string | undefined; canApply: boolean | undefined }> => {
  const node = must(await readOrganization(organizationId, actor), `organization ${organizationId}`).node;
  return { status: node?.membership?.status, canApply: node?.can?.apply };
};

/** The `type` of every organization in-app row `actor` holds that is about `organizationId`. */
export const getInAppNotificationTypes = async (organizationId: string, actor: GraphqlActor): Promise<string[]> =>
  must(await readNotifications(actor, [NotificationCategory.Organization]), 'organization notifications')
    .notifications.edges.map(e => e.node)
    .filter(row => {
      const refs = (row.payload as { refs?: { organizations?: string[] } } | null)?.refs;
      return refs?.organizations?.includes(organizationId);
    })
    .map(row => row.type);

/**
 * Writes part of the organization's `org_settings` document (server-go: `{ membership: { allow_space_invitations },
 * allow_domain_join, allow_applications }`; a missing key reads as the declared default).
 */
export const setOrganizationMembershipSettings = async (
  organizationId: string,
  value: { allow_applications?: boolean; allow_domain_join?: boolean; membership?: { allow_space_invitations?: boolean } },
  actor: GraphqlActor = TestUser.GLOBAL_ADMIN
): Promise<void> => {
  must(await setSetting(organizationId, 'core', 'org_settings', value, actor), `org_settings of ${organizationId}`);
};

/** Takes `role` away from `userId` on the organization (the user keeps the other roles they hold). */
export const removeUserRoleOnOrganization = async (
  organizationId: string,
  userId: string,
  role: OrganizationRole,
  actor: GraphqlActor = TestUser.GLOBAL_ADMIN
): Promise<void> => {
  const held = await readRolesOf(organizationId, userId, actor);
  await setOrganizationRoles(organizationId, userId, held.filter(r => r !== role) as OrganizationRole[], actor);
};

/**
 * Fills `role` ('admin' or 'owner') on an organization up to exactly `cap` holders with harness personas (each made an
 * associate first, then given the role). The holders already there count. A set-up that cannot reach the cap
 * exactly — fillers ran out, or the cap is lower than the holders there already — fails loudly: a cap case that
 * ran against a half-full cap would pass for the wrong reason.
 */
export const fillRoleToCap = async (
  organizationId: string,
  role: typeof OrganizationRole.ADMIN | typeof OrganizationRole.OWNER,
  cap: number,
  fillers: TestUser[]
): Promise<string[]> => {
  const holders = () => getUserIdsInRole(organizationId, role);
  for (const persona of fillers) {
    if ((await holders()).length >= cap) break;
    const user = await TestUserManager.user(persona);
    await addOrganizationAssociate(organizationId, { id: user.id, actor: persona }, [role]);
  }
  const held = await holders();
  if (held.length !== cap) {
    throw new Error(`fillRoleToCap(${role}, ${cap}): ${held.length} holders after ${fillers.length} fillers`);
  }
  return held;
};
