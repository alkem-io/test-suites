import { TestUser } from '@alkemio/tests-lib';
import { getSpaceData, spaceNodeOf, updateSpaceSettings } from './space.request.params';
import { TestScenarioConfig, TestScenarioFactory, OrganizationWithSpaceModel, SpacePrivacyMode, CommunityMembershipPolicy } from '@alkemio/tests-lib/legacy/scenario';

/**
 * Phoenix privilege names (`Space.can.privileges`), observed on the local stack and checked against the rules
 * (journey.md JRN-24, JRN-27, JRN-30, JRN-32, JRN-33). Legacy names differ (READ_ABOUT → READ_META, …); the rule
 * each row proves is in its comment. The harness admin holds content-full-access, resource-admin, licence-manager
 * and support on top of its seeded roles (client-web/docs/phoenix-porting.md).
 */
const sorted = (...p: string[]) => [...p].sort();
const ADMIN_CORE = ['ASSIGN_VC_FROM_ACCOUNT', 'CONTRIBUTE', 'CREATE', 'CREATE_CALLOUT', 'CREATE_SUBSPACE', 'DELETE', 'FILE_DELETE', 'FILE_UPLOAD', 'GRANT', 'INVITE', 'READ', 'READ_LICENSE', 'READ_META', 'UPDATE', 'UPDATE_INNOVATION_FLOW'];
// The space's own admin: everything an admin does, plus renaming the handle (JRN-03) and moving posts.
const SPACE_ADMIN = [...ADMIN_CORE, 'MOVE', 'MOVE_POST', 'SELF_LEAVE', 'UPDATE_NAMEID'];
// The harness admin (platform roles): the space admin's set plus licence management, content-full-access, transfers.
const HARNESS_ADMIN = [...SPACE_ADMIN, 'ACCOUNT_LICENSE_MANAGE', 'PLATFORM_CONTENT_FULL_ACCESS', 'TRANSFER_RESOURCE_ACCEPT', 'TRANSFER_RESOURCE_OFFER'];
// Platform Support with "allow platform support as admin" on: admin rights, but not the handle (JRN-03, JRN-27).
const SUPPORT_FLAG_ON = ADMIN_CORE;
const MEMBER = ['CONTRIBUTE', 'FILE_UPLOAD', 'READ', 'READ_LICENSE', 'READ_META', 'SELF_LEAVE'];

let baseScenario: OrganizationWithSpaceModel;
const scenarioConfig: TestScenarioConfig = {
  name: 'space-platform-settings',
  space: {
    collaboration: {
      addTutorialCallouts: false,
    },
    community: {
      admins: [TestUser.SPACE_ADMIN],
      members: [
        TestUser.SPACE_MEMBER,
        TestUser.SPACE_ADMIN,
        TestUser.SUBSPACE_MEMBER,
        TestUser.SUBSPACE_ADMIN,
        TestUser.SUBSUBSPACE_MEMBER,
        TestUser.SUBSUBSPACE_ADMIN,
      ],
    },
    settings: {
      privacy: { mode: SpacePrivacyMode.Private },
    },
    subspace: {
      community: {
        admins: [TestUser.SUBSPACE_ADMIN],
        members: [
          TestUser.SUBSPACE_MEMBER,
          TestUser.SUBSPACE_ADMIN,
          TestUser.SUBSUBSPACE_MEMBER,
          TestUser.SUBSUBSPACE_ADMIN,
        ],
      },
      subspace: {
        community: {
          admins: [TestUser.SUBSPACE_ADMIN],
          members: [
            TestUser.SUBSPACE_MEMBER,
            TestUser.SUBSPACE_ADMIN,
            TestUser.SUBSUBSPACE_MEMBER,
            TestUser.SUBSUBSPACE_ADMIN,
          ],
        },
      },
    },
  },
};

describe('Update space platform settings', () => {
  beforeAll(async () => {
    baseScenario = await TestScenarioFactory.createBaseScenario(scenarioConfig);
  });

  // Previously this was testing different host (account) for the space, to be updated after we have such mutation
  describe('Update space settings - functional', () => {
    // PHOENIX GAP: no mutation changes a space's status (legacy adminUpdateSpaceVisibility → DEMO); the schema's
    // SpaceStatus (ACTIVE / DEMO / INACTIVE / ARCHIVED) is read-only. Organizations (the legacy host) cannot be
    // created either.
    test.skip('Update space settings', async () => {
      // Legacy: set visibility DEMO, read it back, host is the organization.
    });
  });

  describe('Authorization - Update space platform settings', () => {
    describe('DDT role access to private Space', () => {
      beforeAll(async () => {
        // "Allow platform support as admin" on, as the legacy row `platformSupport_flagOn` assumed.
        const res = await updateSpaceSettings(baseScenario.space.id, {
          privacy: { mode: SpacePrivacyMode.Private, allowPlatformSupportAsAdmin: true },
          membership: { policy: CommunityMembershipPolicy.Applications },
        });
        expect(res.error).toBeUndefined();
      });

      // Arrange
      test.each`
        user                             | spaceMyPrivileges
        ${TestUser.GLOBAL_ADMIN}         | ${sorted(...HARNESS_ADMIN, 'APPLY')}
        ${TestUser.GLOBAL_SUPPORT_ADMIN} | ${sorted(...SUPPORT_FLAG_ON, 'APPLY')}
        ${TestUser.GLOBAL_LICENSE_ADMIN} | ${sorted('ACCOUNT_LICENSE_MANAGE', 'APPLY', 'READ_LICENSE', 'READ_META')}
        ${TestUser.SPACE_ADMIN}          | ${sorted(...SPACE_ADMIN, 'APPLY')}
        ${TestUser.SPACE_MEMBER}         | ${sorted(...MEMBER, 'APPLY')}
        ${TestUser.NON_SPACE_MEMBER}     | ${sorted('APPLY', 'READ_META')}
      `(
        'User: "$user", should have private Space privileges: "$spaceMyPrivileges"',
        async ({ user, spaceMyPrivileges }) => {
          const space = spaceNodeOf(await getSpaceData(baseScenario.space.id, user));

          // Assert: a private space's content is for members (and admin roles) only; others read its About (META).
          expect([...(space?.can.privileges ?? [])].sort()).toEqual(spaceMyPrivileges);
        }
      );
    });

    describe('DDT role access to public Space', () => {
      // Arrange
      beforeAll(async () => {
        const res = await updateSpaceSettings(baseScenario.space.id, {
          privacy: { mode: SpacePrivacyMode.Public },
        });
        expect(res.error).toBeUndefined();
      });

      // An open public space offers JOIN instead of APPLY; content READ goes to everyone (JRN-24, JRN-30).
      test.each`
        user                             | spaceMyPrivileges
        ${TestUser.GLOBAL_ADMIN}         | ${sorted(...HARNESS_ADMIN, 'JOIN')}
        ${TestUser.GLOBAL_SUPPORT_ADMIN} | ${sorted(...SUPPORT_FLAG_ON, 'JOIN')}
        ${TestUser.GLOBAL_LICENSE_ADMIN} | ${sorted('ACCOUNT_LICENSE_MANAGE', 'JOIN', 'READ', 'READ_LICENSE', 'READ_META')}
        ${TestUser.SPACE_ADMIN}          | ${sorted(...SPACE_ADMIN, 'JOIN')}
        ${TestUser.SPACE_MEMBER}         | ${sorted(...MEMBER, 'JOIN')}
        ${TestUser.NON_SPACE_MEMBER}     | ${sorted('JOIN', 'READ', 'READ_LICENSE', 'READ_META')}
      `(
        'User: "$user", should have private Space privileges: "$spaceMyPrivileges"',
        async ({ user, spaceMyPrivileges }) => {
          const space = spaceNodeOf(await getSpaceData(baseScenario.space.id, user));

          // Assert
          expect([...(space?.can.privileges ?? [])].sort()).toEqual(spaceMyPrivileges);
        }
      );
    });
  });

  // PHOENIX GAP: archiving needs a status change, which no Phoenix mutation offers (see 'Update space settings').
  // (Legacy: already skipped as "ToDo remove skipped tests".)
  describe.skip('DDT role WITH access to public archived Space', () => {
    test.each`
      user
      ${TestUser.GLOBAL_ADMIN}
      ${TestUser.GLOBAL_LICENSE_ADMIN}
      ${TestUser.GLOBAL_SUPPORT_ADMIN}
    `('User role: "$user", have access to public archived Space', async () => {});
  });

  // PHOENIX GAP: as above — a space cannot be archived through the API.
  describe.skip('DDT role WITHOUT access to public archived Space', () => {
    test.each`
      user
      ${TestUser.SPACE_ADMIN}
      ${TestUser.SPACE_MEMBER}
      ${TestUser.NON_SPACE_MEMBER}
    `('User role: "$user", have NO access to public archived Space', async () => {});
  });
});
