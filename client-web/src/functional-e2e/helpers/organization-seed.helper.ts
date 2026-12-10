import { readMembers, setRoles, SpaceRole, TestUser, TestUserManager, UniqueIDGenerator } from '@alkemio/tests-lib';
import { readOrganization } from '@alkemio/tests-lib/domain/organizations';
import { addOrganizationToSpace } from '../organization-space-invitations/organization-space-invitations.helpers';
import {
  addOrganizationAssociate,
  createTestOrganization,
  grantHarnessPlanTo,
  OrganizationRole,
} from './organization.helper';
import { must } from './lib-actor.helper';
import {
  TestScenarioFactory,
  type OrganizationModel,
  type OrganizationWithSpaceModel,
  type TestScenarioConfig,
} from './scenario.helper';

/**
 * The scenario organization on Phoenix, for the specs whose legacy scenario came with one.
 *
 * The lib's scenario adapter still returns an empty organization placeholder (it was written when Phoenix had no
 * `createOrganization`). A spec that needs the organization seeds it here and puts it on its scenario model.
 *
 * As in the legacy scenario: created by the platform admin, with the ORGANIZATION_ADMIN persona as associate and
 * admin (`organization.helper.ts` has the Phoenix rules: associate by invitation + accept, admin set afterwards).
 * Returned in the legacy shape; `roleSetId` is the organization id (roles are set on the organization itself).
 * Parked KEPT by the walk's teardown (`parkActor`; an organization that still hosts a Space is refused: ACCOUNT_DELETION_BLOCKED, CONFLICT before server-go Wave 5).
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

/**
 * The legacy "organization hosts the scenario Space" scenario, on server-go (test-suites#799, H-1).
 *
 * server-go has no host organization field: `createSpace` takes the account that hosts it. So the organization is seeded
 * first (`seedScenarioOrganization`: ORGANIZATION_ADMIN is associate + admin), its account gets the harness plan, and the
 * scenario's Space tree is created ON that account. As in the legacy scenario, an organization hosting a Space holds
 * it as Member and Lead from the moment it is created (probed 2026-12-10: inviting it answers ALREADY_MEMBER); the
 * options only narrow that: `lead: false` takes the Lead role away (`setRoles(space, org, ['member'])`, the old
 * `clearHostLead`). `member: false` is not offered: a host cannot be a stranger to its own Space. The returned model
 * carries the real organization (`accountId` filled in).
 *
 * An organization that hosts a Space cannot be parked (ACCOUNT_DELETION_BLOCKED), so a walk that uses this leaves the organization and
 * its Space behind; every name is run-unique.
 */
export async function seedOrganizationHostedScenario(
  config: TestScenarioConfig,
  options: { lead?: boolean } = {}
): Promise<OrganizationWithSpaceModel> {
  const organization = await seedScenarioOrganization(config.name);
  const accountId = must(await readOrganization(organization.id, TestUser.GLOBAL_ADMIN), 'organization account').node
    ?.account?.id;
  if (!accountId) throw new Error(`organization ${organization.id} has no account`);
  await grantHarnessPlanTo(accountId);
  const scenario = await TestScenarioFactory.createBaseScenario({ ...config, account: accountId });
  if (!scenario.scenarioSetupSucceeded) throw new Error(`scenario '${config.name}' set up failed`);
  const held = await rolesOfOrganizationOn(scenario.space.id, organization.id);
  if (!held.includes(SpaceRole.MEMBER)) {
    // Not expected (the host is a member at creation); an invitation brings it in if a future server stops doing so.
    await addOrganizationToSpace(scenario.space.id, organization.id, [SpaceRole.MEMBER, SpaceRole.LEAD], TestUser.GLOBAL_ADMIN, TestUser.ORGANIZATION_ADMIN);
  }
  if (options.lead === false) {
    must(
      await setRoles(scenario.space.id, organization.id, [SpaceRole.MEMBER], TestUser.GLOBAL_ADMIN),
      'take the host Lead away'
    );
  }
  return { ...scenario, organization: { ...organization, accountId } };
}

const rolesOfOrganizationOn = async (spaceId: string, organizationId: string): Promise<string[]> =>
  must(await readMembers(spaceId, TestUser.GLOBAL_ADMIN, { actorType: 'organization' }), `members of ${spaceId}`).members.edges.find(
    e => e.node.actor.id === organizationId
  )?.node.roles ?? [];
