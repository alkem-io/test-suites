import { Audience, setSpaceAudience, TestUser, unwrap } from '@alkemio/tests-lib';
import {
  TestScenarioConfig,
  TestScenarioFactory,
  OrganizationWithSpaceModel,
  CommunityMembershipPolicy,
  SpacePrivacyMode,
} from '@alkemio/tests-lib/legacy/scenario';
import {
  ADMIN_PRIVILEGES,
  MEMBER_PRIVILEGES,
  PLATFORM_ADMIN_PRIVILEGES,
  PRIVATE_ANONYMOUS_PRIVILEGES,
  PRIVATE_NON_MEMBER_PRIVILEGES,
  PUBLIC_ANONYMOUS_PRIVILEGES,
  PUBLIC_NON_MEMBER_PRIVILEGES,
  privilegesOn,
  readGuardSpace,
} from './graphql-guard.request.params';

/**
 * GraphQL Guard - Public/Private Space Access Control (graphql-guard.md GQL-16, GQL-17)
 *
 * - Public space: broader read access for non-members and anonymous
 * - Private space: restricted access for non-members and anonymous
 * - Privacy toggle: authorization changes are reflected immediately
 *
 * Phoenix: legacy privacy mode PUBLIC/PRIVATE is the space's audience PUBLIC/RESTRICTED (`setSpaceAudience`).
 */

let baseScenario: OrganizationWithSpaceModel;
const scenarioConfig: TestScenarioConfig = {
  name: 'graphql-guard-pub-priv',
  space: {
    collaboration: {
      addTutorialCallouts: false,
    },
    community: {
      admins: [TestUser.SPACE_ADMIN],
      members: [TestUser.SPACE_MEMBER, TestUser.SPACE_ADMIN],
    },
    settings: {
      privacy: { mode: SpacePrivacyMode.Public },
      membership: { policy: CommunityMembershipPolicy.Applications },
    },
  },
};

const setPrivacy = async (mode: 'PUBLIC' | 'PRIVATE') =>
  unwrap(
    await setSpaceAudience(
      baseScenario.space.id,
      mode === 'PUBLIC' ? Audience.Public : Audience.Restricted,
      TestUser.GLOBAL_ADMIN
    ),
    `set privacy ${mode}`
  );

beforeAll(async () => {
  baseScenario = await TestScenarioFactory.createBaseScenario(scenarioConfig);
}, 300_000);

afterAll(async () => {
  await TestScenarioFactory.cleanUpBaseScenario(baseScenario);
});

const expectPrivileges = async (user: TestUser | 'anonymous', expected: string[] | 'platform-admin' | 'space-admin') => {
  const privileges = await privilegesOn(baseScenario.space.id, user);
  if (expected === 'platform-admin' || expected === 'space-admin') {
    expect(privileges).toEqual(expect.arrayContaining(ADMIN_PRIVILEGES));
    if (expected === 'platform-admin') expect(privileges).toEqual(expect.arrayContaining(PLATFORM_ADMIN_PRIVILEGES));
    else for (const p of PLATFORM_ADMIN_PRIVILEGES) expect(privileges).not.toContain(p);
  } else {
    expect(privileges).toEqual(expected);
  }
};

describe('GraphQL Guard - Public/Private Space Access', () => {
  describe('Public space access', () => {
    beforeAll(async () => {
      await setPrivacy('PUBLIC');
    });

    test.each`
      user                         | spaceMyPrivileges
      ${TestUser.GLOBAL_ADMIN}     | ${'platform-admin'}
      ${TestUser.SPACE_ADMIN}      | ${'space-admin'}
      ${TestUser.SPACE_MEMBER}     | ${MEMBER_PRIVILEGES}
      ${TestUser.NON_SPACE_MEMBER} | ${PUBLIC_NON_MEMBER_PRIVILEGES}
    `(
      'User: "$user" has correct privileges for public space',
      async ({ user, spaceMyPrivileges }) => {
        await expectPrivileges(user, spaceMyPrivileges);
      }
    );

    test('Non-member has read-only privileges for public space', async () => {
      const response = await readGuardSpace(baseScenario.space.id, TestUser.NON_SPACE_MEMBER);
      const space = response.data?.node;

      expect(space?.can.privileges).toEqual(expect.arrayContaining(['READ', 'READ_META']));
      for (const p of ['UPDATE', 'DELETE', 'GRANT', 'CONTRIBUTE']) expect(space?.can.privileges).not.toContain(p);
      expect(space?.settings).not.toBeNull();
    });

    test('Anonymous user can read public space basic data', async () => {
      const response = await readGuardSpace(baseScenario.space.id, 'anonymous');
      const space = response.data?.node;

      expect(response.error).toBeUndefined();
      expect(space?.id).toBe(baseScenario.space.id);
      expect(space?.about.displayName).toBe(baseScenario.space.about.profile.displayName);
      expect(space?.isContentPublic).toBe(true);
      expect([...(space?.can.privileges ?? [])].sort()).toEqual(PUBLIC_ANONYMOUS_PRIVILEGES);
    });
  });

  describe('Private space access', () => {
    beforeAll(async () => {
      await setPrivacy('PRIVATE');
    });

    afterAll(async () => {
      // Restore to public for any following tests
      await setPrivacy('PUBLIC');
    });

    test.each`
      user                         | spaceMyPrivileges
      ${TestUser.SPACE_ADMIN}      | ${'space-admin'}
      ${TestUser.SPACE_MEMBER}     | ${MEMBER_PRIVILEGES}
      ${TestUser.NON_SPACE_MEMBER} | ${PRIVATE_NON_MEMBER_PRIVILEGES}
    `(
      'User: "$user" has correct privileges for private space',
      async ({ user, spaceMyPrivileges }) => {
        await expectPrivileges(user, spaceMyPrivileges);
      }
    );

    // GQL-16: the About card (READ_META, legacy READ_ABOUT) and the application door, nothing else.
    test('Non-member has only READ_ABOUT for private space', async () => {
      const response = await readGuardSpace(baseScenario.space.id, TestUser.NON_SPACE_MEMBER);
      const space = response.data?.node;

      expect([...(space?.can.privileges ?? [])].sort()).toEqual(PRIVATE_NON_MEMBER_PRIVILEGES);
      expect(space?.about.displayName).toBe(baseScenario.space.about.profile.displayName);
      expect(space?.settings).toBeNull();
    });

    test('Anonymous user cannot access private space data', async () => {
      const response = await readGuardSpace(baseScenario.space.id, 'anonymous');
      const space = response.data?.node;

      expect(response.error).toBeUndefined();
      expect(space?.isContentPublic).toBe(false);
      expect(space?.can.privileges).toEqual(PRIVATE_ANONYMOUS_PRIVILEGES);
      expect(space?.settings).toBeNull();
      expect(space?.subspaces).toBeNull();
    });
  });

  describe('Privacy toggle - immediate authorization update', () => {
    // GQL-17: the switch takes effect on the very next request.
    test('Changing from public to private immediately restricts non-member access', async () => {
      await setPrivacy('PUBLIC');
      expect(await privilegesOn(baseScenario.space.id, TestUser.NON_SPACE_MEMBER)).toEqual(
        PUBLIC_NON_MEMBER_PRIVILEGES
      );

      await setPrivacy('PRIVATE');
      expect(await privilegesOn(baseScenario.space.id, TestUser.NON_SPACE_MEMBER)).toEqual(
        PRIVATE_NON_MEMBER_PRIVILEGES
      );

      await setPrivacy('PUBLIC');
      expect(await privilegesOn(baseScenario.space.id, TestUser.NON_SPACE_MEMBER)).toEqual(
        PUBLIC_NON_MEMBER_PRIVILEGES
      );
    });

    test('Member access remains consistent through privacy toggle', async () => {
      await setPrivacy('PUBLIC');
      const publicPrivs = await privilegesOn(baseScenario.space.id, TestUser.SPACE_MEMBER);

      await setPrivacy('PRIVATE');
      const privatePrivs = await privilegesOn(baseScenario.space.id, TestUser.SPACE_MEMBER);

      expect(publicPrivs).toEqual(MEMBER_PRIVILEGES);
      expect(privatePrivs).toEqual(MEMBER_PRIVILEGES);

      await setPrivacy('PUBLIC');
    });
  });
});
