import { TestUser, TestUserManager, UniqueIDGenerator } from '@alkemio/tests-lib';
import { addOrganizationAssociate, createTestOrganization, OrganizationRole } from './organization.helper';
import type { OrganizationModel } from './scenario.helper';

/**
 * The scenario organization on Phoenix, for the specs whose legacy scenario came with one.
 *
 * The lib's scenario adapter still returns an empty organization placeholder (it was written when Phoenix had no
 * `createOrganization`). A spec that needs the organization seeds it here and puts it on its scenario model.
 *
 * As in the legacy scenario: created by the platform admin, with the ORGANIZATION_ADMIN persona as associate and
 * admin (`organization.helper.ts` has the Phoenix rules: associate by invitation + accept, admin set afterwards).
 * Returned in the legacy shape; `roleSetId` is the organization id (roles are set on the organization itself).
 * Organizations cannot be deleted on Phoenix yet.
 */
export async function seedScenarioOrganization(
  name: string,
  options: { admin?: boolean; associates?: TestUser[] } = {}
): Promise<OrganizationModel> {
  const organization = await createTestOrganization({
    displayName: `${name.slice(0, 18)}-${UniqueIDGenerator.getID()}`,
  });
  if (options.admin ?? true) {
    await addScenarioAssociate(organization.id, TestUser.ORGANIZATION_ADMIN, [OrganizationRole.ADMIN]);
  }
  for (const persona of options.associates ?? []) {
    await addScenarioAssociate(organization.id, persona);
  }
  return {
    id: organization.id,
    nameId: organization.handle,
    agentId: organization.id,
    accountId: '',
    roleSetId: organization.id,
    profile: { id: organization.id, displayName: organization.displayName },
    verificationId: '',
  };
}

/** Makes a harness persona an associate of the organization (invited, accepted), with any further roles. */
export async function addScenarioAssociate(
  organizationId: string,
  persona: TestUser,
  roles: OrganizationRole[] = []
): Promise<void> {
  const user = await TestUserManager.user(persona);
  await addOrganizationAssociate(organizationId, { id: user.id, actor: persona }, roles);
}
