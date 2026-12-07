/**
 * Feature roles held by an organisation (027: O1, O2).
 *
 * The rules under test:
 *  - O1: an organisation may hold a Feature role; the people who act for it — its admins and owners — then have what
 *    the role gives, from their next request on. Its plain associates never do. Somebody who stops acting for the
 *    organisation, or an organisation that loses the role, loses it on the next request.
 *  - O2: no Platform role travels this way. Platform roles are for named people.
 *
 * Phoenix: the role is given to the organisation with `setPlatformRoles(<organisation>, roles)`. What somebody holds
 * is read from `viewer.platformPrivileges` (a read-only probe, so the check itself changes nothing) and, for the
 * Organisation Creator role, proven by really creating an organisation. Every case uses its own organisation and
 * its own people; no shared persona is touched.
 */
import { errorCode, createOrganization, execute, PlatformRole, setPlatformRoles, setRoles, TestUser, UniqueIDGenerator, type GraphqlActor } from '@alkemio/tests-lib';
import { plainUser } from '../../_support/platform-users';
import { newOrganization, personIn } from '../../roleset/_support/organizations';

const ADMIN = TestUser.GLOBAL_ADMIN;
const VIEWER = 'query InheritedPrivileges { viewer { platformRoles platformPrivileges } }';
const uid = () => `inh${UniqueIDGenerator.getID()}`.toLowerCase();

const privilegesOf = async (actor: GraphqlActor): Promise<string[]> => {
  const res = await execute<any, any>(VIEWER as any, {}, actor);
  expect(res.error, JSON.stringify(res.error)).toBeUndefined();
  return [...res.data.viewer.platformPrivileges].sort();
};
const canCreateOrganization = async (actor: GraphqlActor) => {
  const name = uid();
  return !(await createOrganization({ displayName: name, handle: name }, actor)).error;
};

describe('organization inheritance', () => {
  describe('O1.admin-inherits-feature-role', () => {
    test('positive: the organization is granted Feature Organization Creator → its admin and its owner hold CREATE_ORGANIZATION on the next request, and can use it', async () => {
      const org = await newOrganization();
      const admin = await personIn(org, 'inh-admin', ['associate', 'admin']);
      const owner = await personIn(org, 'inh-owner', ['associate', 'owner']);
      // Control: neither holds it before.
      for (const person of [admin, owner]) expect(await privilegesOf(person.actor)).not.toContain('CREATE_ORGANIZATION');
      expect(await canCreateOrganization(admin.actor)).toBe(false);

      expect((await setPlatformRoles(org.id, [PlatformRole.FEATURE_ORGANIZATION_CREATOR], ADMIN)).error).toBeUndefined();

      for (const person of [admin, owner]) expect(await privilegesOf(person.actor)).toContain('CREATE_ORGANIZATION');
      expect(await canCreateOrganization(admin.actor)).toBe(true);
      expect(await canCreateOrganization(owner.actor)).toBe(true);
    });

    test('negative: an associate never inherits it; a demoted admin loses it on the next request', async () => {
      const org = await newOrganization();
      const admin = await personIn(org, 'inh-demoted', ['associate', 'admin']);
      const associate = await personIn(org, 'inh-associate');
      const outsider = await plainUser('inh-outsider');
      expect((await setPlatformRoles(org.id, [PlatformRole.FEATURE_ORGANIZATION_CREATOR], ADMIN)).error).toBeUndefined();
      expect(await privilegesOf(admin.actor)).toContain('CREATE_ORGANIZATION');

      for (const person of [associate, outsider]) {
        expect(await privilegesOf(person.actor)).not.toContain('CREATE_ORGANIZATION');
        expect(await canCreateOrganization(person.actor)).toBe(false);
      }

      expect((await setRoles(org.id, admin.id, ['associate'], org.admin.actor)).error).toBeUndefined();
      expect(await privilegesOf(admin.actor)).not.toContain('CREATE_ORGANIZATION');
      expect(await canCreateOrganization(admin.actor)).toBe(false);
    });

    test('negative: when the organization loses the role, its admin loses it on the next request', async () => {
      const org = await newOrganization();
      const admin = await personIn(org, 'inh-revoked', ['associate', 'admin']);
      expect((await setPlatformRoles(org.id, [PlatformRole.FEATURE_ORGANIZATION_CREATOR], ADMIN)).error).toBeUndefined();
      expect(await privilegesOf(admin.actor)).toContain('CREATE_ORGANIZATION');

      expect((await setPlatformRoles(org.id, [], ADMIN)).error).toBeUndefined();
      expect(await privilegesOf(admin.actor)).not.toContain('CREATE_ORGANIZATION');
      expect(await canCreateOrganization(admin.actor)).toBe(false);
    });

    test('the inherited role is not listed as the person\'s own platform role', async () => {
      const org = await newOrganization();
      const admin = await personIn(org, 'inh-listed', ['associate', 'admin']);
      expect((await setPlatformRoles(org.id, [PlatformRole.FEATURE_ORGANIZATION_CREATOR], ADMIN)).error).toBeUndefined();

      const res = await execute<any, any>(VIEWER as any, {}, admin.actor);
      expect(res.data.viewer.platformRoles).toEqual([]);
    });

    test('only the platform may give an organization a role: its own admin cannot', async () => {
      const org = await newOrganization();
      expect(['FORBIDDEN', 'NOT_FOUND']).toContain(errorCode(await setPlatformRoles(org.id, [PlatformRole.FEATURE_BETA_TESTER], org.admin.actor)));
    });
  });

  describe('O2.no-platform-role-via-organization', () => {
    const PLATFORM_FAMILY = [
      PlatformRole.SUPPORT,
      PlatformRole.CONTENT_FULL_ACCESS,
      PlatformRole.USERS_ADMIN,
      PlatformRole.ROLES_ADMIN,
      PlatformRole.SETTINGS_ADMIN,
      PlatformRole.RESOURCE_ADMIN,
      PlatformRole.OPERATIONS_ADMIN,
      PlatformRole.LICENSE_MANAGER,
      PlatformRole.SPACES_READER,
      PlatformRole.AUDIT_READER,
    ];

    test.each(PLATFORM_FAMILY)('negative: giving %s to an organization gives its admin nothing', async role => {
      const org = await newOrganization();
      const admin = await personIn(org, 'inh-platform', ['associate', 'admin']);
      const before = await privilegesOf(admin.actor);

      // The write itself may be refused or accepted; either way nothing may reach the admin.
      await setPlatformRoles(org.id, [role], ADMIN);

      expect(await privilegesOf(admin.actor)).toEqual(before);
    });

    test('negative: the admin of an organization holding every Feature role holds no privilege a Platform role gives', async () => {
      const org = await newOrganization();
      const admin = await personIn(org, 'inh-allfeature', ['associate', 'admin']);
      const features = [PlatformRole.FEATURE_BETA_TESTER, PlatformRole.FEATURE_ORGANIZATION_CREATOR, PlatformRole.FEATURE_VC_CAMPAIGN, PlatformRole.FEATURE_VIRTUAL_ASSISTANT];
      expect((await setPlatformRoles(org.id, features, ADMIN)).error).toBeUndefined();

      const held = await privilegesOf(admin.actor);
      for (const privilege of ['PLATFORM_ADMIN', 'GRANT', 'PLATFORM_AUDIT_READ', 'READ_USER_PII', 'PLATFORM_USERS_ADMIN', 'PLATFORM_LICENSE_ADMIN', 'PLATFORM_SETTINGS_ADMIN']) {
        expect(held, privilege).not.toContain(privilege);
      }
      // And the admin cannot do what Platform Support or the Roles Admin can.
      const other = await newOrganization();
      const stranger = await plainUser('inh-stranger');
      expect(['FORBIDDEN', 'NOT_FOUND']).toContain(errorCode(await setPlatformRoles(stranger.id, [PlatformRole.FEATURE_BETA_TESTER], admin.actor)));
      expect(['FORBIDDEN', 'NOT_FOUND']).toContain(errorCode(await setRoles(other.id, stranger.id, ['associate'], admin.actor)));
    });
  });
});
