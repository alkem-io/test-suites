import { expect, type Page } from '@playwright/test';
import { PlatformRole, readMembers, readViewer, respondToRequest, RequestEvent, setPlatformRoles, TestUser, TestUserManager } from '@alkemio/tests-lib';
import { must } from '../helpers/lib-actor.helper';
import { seedScenarioOrganization } from '../helpers/organization-seed.helper';
import { createTestOrganization, OrganizationRole } from '../helpers/organization.helper';
import type { OrganizationModel } from '../helpers/scenario.helper';
import { removeCreatorFromOrganization } from '../organization-space-invitations/organization-space-invitations.helpers';

/**
 * Shared pieces of the Platform Support organisation Community-tab walks (workspace#090, server#6692 /
 * client-web#10468), ported to server-go (test-suites#799). Organisations, personas and teardown are the
 * organisation-user-associates helpers; this file adds what these walks need on top: the Support-only precondition, an
 * orphaned organisation, a raw accept, and the Community-tab locators. The pre-port helpers are in git history
 * (git show d0a79b7:client-web/src/functional-e2e/support-org-community-admin/support-org-community-admin.helpers.ts).
 */

export const baseUrl = process.env.ALKEMIO_BASE_URL || 'http://localhost:3400';

export const SUPPORT_EMAIL = 'global.support@alkem.io';
export const ORG_ADMIN_EMAIL = 'organization.admin@alkem.io';

/** `apollo.errors.userMessages.authorization.platformSupportSelfTarget` (crd/i18n/common/common.en.json). */
export const SELF_TARGET_TOAST =
  "You can't do this to your own account. Ask another Platform Support user or an organisation admin.";

/**
 * Loads the shared personas and requires that the Support persona holds Platform Support and NOTHING else: a walk where
 * the actor also held another role (or was the organisation's admin) would pass for the wrong reason.
 */
export const assertSupportIsSupportOnly = async (): Promise<void> => {
  await TestUserManager.ensure();
  const support = TestUserManager.users.globalSupportAdmin;
  const roles = async (): Promise<string[]> =>
    must(await readViewer(TestUser.GLOBAL_SUPPORT_ADMIN), 'read the Support persona platform roles').viewer.platformRoles;
  if (!(await roles()).includes(PlatformRole.SUPPORT)) {
    must(await setPlatformRoles(support.id, [PlatformRole.SUPPORT], TestUser.GLOBAL_ADMIN), 'grant Platform Support');
  }
  expect([...(await roles())].sort()).toEqual([PlatformRole.SUPPORT]);
};

/** role -> user ids, read as the platform admin (which may read the member list). */
export const rolesOn = async (organizationId: string): Promise<Record<string, string[]>> => {
  const members = must(await readMembers(organizationId, TestUser.GLOBAL_ADMIN, { actorType: 'user' }), 'read the member list').members
    .edges;
  const byRole: Record<string, string[]> = {
    [OrganizationRole.ASSOCIATE]: [],
    [OrganizationRole.ADMIN]: [],
    [OrganizationRole.OWNER]: [],
  };
  for (const { node } of members) for (const role of node.roles) (byRole[role] ??= []).push(node.actor.id);
  return byRole;
};

/** The creator (the harness admin) steps down: Admin first, then Associate. Afterwards nobody holds a role. */
export const createOrphanOrganization = async (label: string, runSuffix: string): Promise<{ id: string; nameID: string; displayName: string }> => {
  const org = await createTestOrganization({ displayName: `${label} ${runSuffix}` });
  await removeCreatorFromOrganization(org.id);
  const held = await rolesOn(org.id);
  expect(held[OrganizationRole.ASSOCIATE], 'the orphan has no associate').toEqual([]);
  expect(held[OrganizationRole.ADMIN], 'the orphan has no admin').toEqual([]);
  expect(held[OrganizationRole.OWNER], 'the orphan has no owner').toEqual([]);
  return { id: org.id, nameID: org.nameID, displayName: org.displayName };
};

/** An organisation whose admin is the harness organisation-admin persona (so it opens in full mode for it). */
export const createManagedOrganization = (label: string): Promise<OrganizationModel> => seedScenarioOrganization(label);

/** Accepts an organisation invitation as its invitee, through the API. */
export const acceptInvitationRaw = async (invitationId: string, invitee: Parameters<typeof respondToRequest>[2]): Promise<void> => {
  must(await respondToRequest(invitationId, RequestEvent.ACCEPT, invitee), 'accept the invitation');
};

export const settingsUrl = (org: { nameID?: string; nameId?: string }, tail = ''): string =>
  `${baseUrl}/organization/${org.nameID ?? org.nameId}/settings${tail}`;

/**
 * The org Community tab (server#6692), since client-web#10476 the Associates tab at `/settings/associates`
 * (`/settings/community` redirects there), once its heading has rendered (the guard shows a loader while privileges load).
 */
export const openCommunityTab = async (page: Page, org: { nameID?: string; nameId?: string }): Promise<void> => {
  await page.goto(settingsUrl(org, '/associates'));
  await expect(page.getByRole('heading', { name: 'Pending applications & invitations' })).toBeVisible({
    timeout: 20_000,
  });
};

export { TestUser };
