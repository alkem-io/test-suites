import { expect, type Locator, type Page } from '@playwright/test';
import {
  addToSpaceByInvitation,
  addToSubspace,
  leave,
  readMembers,
  setRoles,
  SpaceRole,
  TestUser,
  TestUserManager,
} from '@alkemio/tests-lib';
import { must } from '../helpers/lib-actor.helper';
import { addOrganizationToSpace } from '../organization-space-invitations/organization-space-invitations.helpers';

/**
 * Shared fixtures and locators for the organization Membership tab walks (Organization → Settings → Membership):
 * the organization's Space and Subspace membership rows, and leaving a Space on the organization's behalf.
 * Ported to server-go (test-suites#799); the pre-port helpers are in git history
 * (git show d0a79b7:client-web/src/functional-e2e/organization-space-membership/organization-space-membership.helpers.ts).
 *
 * What server-go does, which shapes the fixtures:
 * - an organization enters a Space by invitation only, at every level (no direct grant): the platform admin invites
 *   it and an admin of the organization accepts (`addOrganizationToSpace`), so "re-seeding" a membership is a new
 *   invitation;
 * - leaving cascades to the subtree (`leave(space, actor)` with the organization as the actor), and removing a Lead
 *   removes the Member role too (all-or-nothing), so a Lead-only removal is `setRoles(space, org, ['member'])`;
 * - the scenario Space is hosted on an account, not on an organization: there is no host Lead to clear.
 */

export const baseUrl = process.env.ALKEMIO_BASE_URL || 'http://localhost:3400';

/** English copy the walks assert on (`contributorSettings.en.json` › `org.membership.*`, `shell.tabs.org.*`). */
export const COPY = {
  tab: 'Membership',
  tabBefore: 'Associates',
  tabAfter: 'Invitations',
  searchPlaceholder: 'Search memberships...',
  summary: (shown: number, total: number) => `Showing ${shown} of ${total} memberships`,
  empty: 'This organisation is not a member of any Space yet.',
  filteredEmptyTitle: 'No memberships found',
  clearFilters: 'Clear Filters',
  filterAll: 'All',
  filterSpaces: 'Spaces',
  filterSubspaces: 'Subspaces',
  roleLead: 'Lead',
  roleMember: 'Member',
  leaveAria: (name: string) => `Leave ${name}`,
  dialogTitle: 'Leave this membership?',
  dialogConfirm: 'Leave',
  dialogCancel: 'Cancel',
  success: 'Membership left',
  /** The refusal toast is either of these, depending on whether the client reads the answer as forbidden. */
  error: "Couldn't leave — try again",
  forbidden: "Couldn't leave. The Space may no longer exist, or only this organisation's admins and owners can leave it.",
} as const;

export const membershipTabUrl = (base: string, orgNameId: string) => `${base}/organization/${orgNameId}/settings/membership`;

// ---------------------------------------------------------------------------
// API fixtures
// ---------------------------------------------------------------------------

type OrgSpaceRole = typeof SpaceRole.MEMBER | typeof SpaceRole.LEAD;

/** Organization ids holding `role` on a Space (the Space id is the role set), read by the platform admin. */
export const organizationsInRole = async (spaceId: string, role: OrgSpaceRole): Promise<string[]> =>
  must(
    await readMembers(spaceId, TestUser.GLOBAL_ADMIN, { role, actorType: 'organization' }),
    `${role} organizations of ${spaceId}`
  ).members.edges.map(e => e.node.actor.id);

export const orgIsMemberOf = async (spaceId: string, orgId: string) =>
  (await organizationsInRole(spaceId, SpaceRole.MEMBER)).includes(orgId);

export const orgIsLeadOf = async (spaceId: string, orgId: string) =>
  (await organizationsInRole(spaceId, SpaceRole.LEAD)).includes(orgId);

/**
 * Takes `role` away from the organization if it holds it, as the platform admin. Removing Member (or the whole
 * membership) is a `leave`, which cascades to the subtree; removing only Lead keeps Member.
 */
export const removeOrgRoleIfHeld = async (organizationId: string, spaceId: string, role: OrgSpaceRole) => {
  if (!(await organizationsInRole(spaceId, role)).includes(organizationId)) return;
  if (role === SpaceRole.LEAD) {
    must(await setRoles(spaceId, organizationId, [SpaceRole.MEMBER], TestUser.GLOBAL_ADMIN), `drop Lead of ${organizationId}`);
  } else {
    must(await leave(spaceId, TestUser.GLOBAL_ADMIN, organizationId), `remove ${organizationId} from ${spaceId}`);
  }
};

/**
 * Invites the organization to the Space (or Subspace) as the platform admin and accepts as an admin of the
 * organization (the platform admin is its creator, so it is one). Accepting a Subspace invitation also seats the
 * organization in the parent chain it is not in yet (`wouldJoin`).
 */
export const inviteAndAccept = async (organizationId: string, spaceId: string, extraRoles: typeof SpaceRole.LEAD[] = []) =>
  addOrganizationToSpace(spaceId, organizationId, [SpaceRole.MEMBER, ...extraRoles], TestUser.GLOBAL_ADMIN, TestUser.GLOBAL_ADMIN);

/** Makes the organization a MEMBER of each Space it is not already in, parent first (pass them in that order). */
export const ensureOrgMemberOf = async (organizationId: string, spaceIds: string[]) => {
  for (const spaceId of spaceIds) {
    if (!(await orgIsMemberOf(spaceId, organizationId))) await inviteAndAccept(organizationId, spaceId);
  }
};

/**
 * The hosting organization of a Space is Member and Lead of it from the start (`seedOrganizationHostedScenario`); a walk
 * that needs a plain Member takes the Lead away: `setRoles(space, org, ['member'])`.
 */
export const clearHostLead = async (organizationId: string, spaceId: string) =>
  removeOrgRoleIfHeld(organizationId, spaceId, SpaceRole.LEAD);

/** Strips every Space role the organization still holds: leaving the top-level Space ends its subtree. */
export const removeAllOrgSpaceRoles = async (organizationId: string, topLevelSpaceId: string) => {
  await removeOrgRoleIfHeld(organizationId, topLevelSpaceId, SpaceRole.MEMBER);
};

/**
 * The Membership tab lists only Spaces the VIEWER can read, and a Subspace is readable by its members only, so the
 * organization admin persona is made a user-Member of the Space (invite + accept: nobody may add a user to a
 * top-level Space directly) and of the given Subspaces (a direct grant, as a member of the parent).
 */
export const makePersonaUserMember = async (topLevelSpaceId: string, subspaceIds: string[]) => {
  await TestUserManager.ensure();
  const persona = TestUserManager.users.organizationAdmin;
  await addToSpaceByInvitation(
    topLevelSpaceId,
    { id: persona.id, actor: TestUser.ORGANIZATION_ADMIN },
    [SpaceRole.MEMBER],
    TestUser.GLOBAL_ADMIN
  );
  for (const subspaceId of subspaceIds) {
    await addToSubspace(subspaceId, persona.id, [], TestUser.GLOBAL_ADMIN);
  }
};

// ---------------------------------------------------------------------------
// Locators
// ---------------------------------------------------------------------------

/**
 * Every membership row on the tab (the list inside the "Space Memberships" section): one list item per membership
 * carrying its own "Leave {name}" button. The rows expose no role or test id, so that per-row Leave button is the
 * hook; the outer section is a Radix Collapsible that starts open.
 */
export const membershipRows = (page: Page): Locator =>
  page.getByRole('listitem').filter({ has: page.getByRole('button', { name: /^Leave / }) });

/** The row whose name is exactly `name` (the name is the row's link to the Space). */
export const membershipRow = (page: Page, name: string): Locator =>
  membershipRows(page).filter({ has: page.getByText(name, { exact: true }) });

/** The row's name link: the way to open the Space from the tab. */
export const viewRowLink = (page: Page, name: string): Locator =>
  membershipRow(page, name).getByRole('link', { name, exact: true });

/** The row's "Leave {name}" button: opens the destructive confirmation. */
export const leaveRowButton = (page: Page, name: string): Locator =>
  page.getByRole('button', { name: COPY.leaveAria(name), exact: true });

export const successToast = (page: Page): Locator => page.getByText(COPY.success, { exact: true });

/** Either refusal copy (see `COPY.error`): the case asserts on one of exactly these two strings. */
export const errorToast = (page: Page): Locator =>
  page.getByText(COPY.error, { exact: true }).or(page.getByText(COPY.forbidden, { exact: true }));

export const summaryLine = (page: Page, shown: number, total: number) =>
  page.getByText(COPY.summary(shown, total), { exact: true });

/**
 * Opens the organization's Membership tab and waits until the list has resolved. Retries the navigation because a
 * role granted moments earlier can still be invisible to the settings access guard.
 */
export const gotoMembershipTab = async (page: Page, orgNameId: string, ready: (page: Page) => Promise<void>) => {
  await expect(async () => {
    await page.goto(membershipTabUrl(baseUrl, orgNameId));
    await expect(page).toHaveURL(/\/settings\/membership/, { timeout: 5_000 });
    await ready(page);
  }).toPass({ timeout: 45_000 });
};
