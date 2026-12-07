import { PhoenixErrorCode, TestUser } from '@alkemio/tests-lib';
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
  MISSING_ID,
  PLATFORM_ADMIN_PRIVILEGES,
  PRIVATE_ANONYMOUS_PRIVILEGES,
  PRIVATE_NON_MEMBER_PRIVILEGES,
  privilegesOn,
  readGuardHierarchy,
  readGuardSpace,
  tagSpace,
} from './graphql-guard.request.params';

/**
 * GraphQL Guard Authorization Tests (graphql-guard.md GQL-10, GQL-11, GQL-13, GQL-14, GQL-16)
 *
 * Legacy: the synchronous GraphqlGuard (PR #5848) enforcing access control across the space hierarchy. Phoenix
 * evaluates access per field from live grants; the same rules are asserted through `node(id)` and
 * `can.privileges` (see graphql-guard.request.params.ts for the legacy → Phoenix mapping).
 */

let baseScenario: OrganizationWithSpaceModel;
const scenarioConfig: TestScenarioConfig = {
  name: 'graphql-guard-auth',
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
      membership: { policy: CommunityMembershipPolicy.Applications },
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
      settings: {
        privacy: { mode: SpacePrivacyMode.Private },
        membership: { policy: CommunityMembershipPolicy.Applications },
      },
      subspace: {
        community: {
          admins: [TestUser.SUBSUBSPACE_ADMIN],
          members: [TestUser.SUBSUBSPACE_MEMBER, TestUser.SUBSUBSPACE_ADMIN],
        },
        settings: {
          privacy: { mode: SpacePrivacyMode.Private },
          membership: { policy: CommunityMembershipPolicy.Applications },
        },
      },
    },
  },
};

beforeAll(async () => {
  baseScenario = await TestScenarioFactory.createBaseScenario(scenarioConfig);
}, 300_000);

afterAll(async () => {
  await TestScenarioFactory.cleanUpBaseScenario(baseScenario);
});

const expectAdmin = (privileges: string[] | null, platformWide: boolean) => {
  expect(privileges).toEqual(expect.arrayContaining(ADMIN_PRIVILEGES));
  if (platformWide) expect(privileges).toEqual(expect.arrayContaining(PLATFORM_ADMIN_PRIVILEGES));
  else for (const p of PLATFORM_ADMIN_PRIVILEGES) expect(privileges).not.toContain(p);
};

describe('GraphQL Guard - Synchronous Authorization', () => {
  describe('Space-level authorization privileges', () => {
    // GLOBAL_SUPPORT_ADMIN: platform support acts as an admin of a space only when the space opts in
    // (`allow_platform_support_as_admin`, off here) — legacy's own rule (functional-changes.md FC1 evidence:
    // `space.service.platform.roles.access.ts:139–183`); without it support is an outsider of a private space.
    test.each`
      user                             | expected
      ${TestUser.GLOBAL_ADMIN}         | ${'platform-admin'}
      ${TestUser.GLOBAL_SUPPORT_ADMIN} | ${PRIVATE_NON_MEMBER_PRIVILEGES}
      ${TestUser.SPACE_ADMIN}          | ${'space-admin'}
      ${TestUser.SPACE_MEMBER}         | ${MEMBER_PRIVILEGES}
      ${TestUser.NON_SPACE_MEMBER}     | ${PRIVATE_NON_MEMBER_PRIVILEGES}
    `(
      'User: "$user" has correct space authorization privileges',
      async ({ user, expected }) => {
        const privileges = await privilegesOn(baseScenario.space.id, user);

        if (expected === 'platform-admin') expectAdmin(privileges, true);
        else if (expected === 'space-admin') expectAdmin(privileges, false);
        else expect(privileges).toEqual(expected);
      }
    );
  });

  describe('Space data integrity for authenticated users', () => {
    test('Global admin can read full space data with nested fields', async () => {
      // The nested levels come from `subtree` in the same request (Space.subspaces defect: see the request params).
      const response = await readGuardHierarchy(baseScenario.space.id, TestUser.GLOBAL_ADMIN);
      const space = response.space;

      expect(response.error).toBeUndefined();
      expect(space?.id).toBe(baseScenario.space.id);
      expect(space?.handle).toBe(baseScenario.space.nameId);
      expectAdmin(space?.can.privileges ?? null, true);
      expect(space?.about.displayName).toBe(baseScenario.space.about.profile.displayName);
      // community and collaboration are the space itself on Phoenix: its settings are readable.
      expect(space?.settings).not.toBeNull();

      const subspace = space?.subspaces?.find(s => s.id === baseScenario.subspace.id);
      expect(subspace).toBeDefined();
      expect(subspace?.subspaces?.map(s => s.id)).toContain(baseScenario.subsubspace.id);
    });

    test('Space admin has correct privileges', async () => {
      expectAdmin(await privilegesOn(baseScenario.space.id, TestUser.SPACE_ADMIN), false);
    });

    test('Space member has limited privileges', async () => {
      const privileges = await privilegesOn(baseScenario.space.id, TestUser.SPACE_MEMBER);
      expect(privileges).toEqual(MEMBER_PRIVILEGES);
      for (const p of ['UPDATE', 'DELETE', 'GRANT', 'CREATE_SUBSPACE']) expect(privileges).not.toContain(p);
    });
  });

  describe('Anonymous user access', () => {
    // GQL-16: a visitor reads a private space's About card and nothing else.
    test('Anonymous user cannot access private space data', async () => {
      const response = await readGuardSpace(baseScenario.space.id, 'anonymous');
      const space = response.data?.node;

      expect(response.error).toBeUndefined();
      expect(space?.about.displayName).toBe(baseScenario.space.about.profile.displayName);
      expect(space?.can.privileges).toEqual(PRIVATE_ANONYMOUS_PRIVILEGES);
      expect(space?.settings).toBeNull();
      expect(space?.subspaces).toBeNull();
    });
  });

  describe('Subspace-level authorization', () => {
    test('Subspace admin can read subspace with full nested data', async () => {
      const response = await readGuardHierarchy(baseScenario.subspace.id, TestUser.SUBSPACE_ADMIN);
      const subspace = response.space;

      expect(subspace?.id).toBe(baseScenario.subspace.id);
      expect(subspace?.handle).toBe(baseScenario.subspace.nameId);
      expect(subspace?.parent?.id).toBe(baseScenario.space.id);
      expectAdmin(subspace?.can.privileges ?? null, false);
      expect(subspace?.settings).not.toBeNull();
      expect(subspace?.subspaces?.map(s => s.id)).toContain(baseScenario.subsubspace.id);
    });

    // GQL-16: a member of the parent sees a private subspace's About card only.
    test('Space member without subspace membership has restricted access', async () => {
      const response = await readGuardSpace(baseScenario.subspace.id, TestUser.SPACE_MEMBER);
      const subspace = response.data?.node;

      expect(subspace?.about.displayName).toBe(baseScenario.subspace.about.profile.displayName);
      expect([...(subspace?.can.privileges ?? [])].sort()).toEqual(PRIVATE_NON_MEMBER_PRIVILEGES);
      expect(subspace?.settings).toBeNull();
      expect(subspace?.subspaces).toBeNull();
    });

    // GQL-16 + FC-D36: a private subspace is refused to non-members — it reads as not found.
    test('Non-space member cannot access private subspace', async () => {
      const response = await readGuardSpace(baseScenario.subspace.id, TestUser.NON_SPACE_MEMBER);
      expect(response.error).toBeUndefined();
      expect(response.data?.node).toBeNull();
    });
  });

  describe('Subsubspace-level authorization', () => {
    test('Subsubspace admin can read subsubspace data', async () => {
      const response = await readGuardSpace(baseScenario.subsubspace.id, TestUser.SUBSUBSPACE_ADMIN);
      const subsubspace = response.data?.node;

      expect(subsubspace?.id).toBe(baseScenario.subsubspace.id);
      expect(subsubspace?.parent?.id).toBe(baseScenario.subspace.id);
      expectAdmin(subsubspace?.can.privileges ?? null, false);
    });

    test('Subsubspace member has read access with limited privileges', async () => {
      const privileges = await privilegesOn(baseScenario.subsubspace.id, TestUser.SUBSUBSPACE_MEMBER);

      // A subspace member may create callouts/subspaces by the subspace's default settings
      // (allow_callouts/allow_subspaces true); it never gets the admin privileges.
      expect(privileges).toEqual(expect.arrayContaining(['READ', 'READ_META', 'CONTRIBUTE']));
      for (const p of ['UPDATE', 'DELETE', 'GRANT']) expect(privileges).not.toContain(p);
    });
  });

  describe('Cross-level authorization consistency', () => {
    test('Global admin has consistent elevated access across all levels', async () => {
      const [space, subspace, subsubspace] = await Promise.all(
        [baseScenario.space.id, baseScenario.subspace.id, baseScenario.subsubspace.id].map(id =>
          privilegesOn(id, TestUser.GLOBAL_ADMIN)
        )
      );
      for (const privileges of [space, subspace, subsubspace]) expectAdmin(privileges, true);
    });

    test('Non-space member has consistently no access to private hierarchy', async () => {
      const [space, subspace, subsubspace] = await Promise.all(
        [baseScenario.space.id, baseScenario.subspace.id, baseScenario.subsubspace.id].map(id =>
          readGuardSpace(id, TestUser.NON_SPACE_MEMBER)
        )
      );

      // The top-level private space shows its face only; everything below reads as not found.
      expect(space.data?.node?.can.privileges).toEqual(PRIVATE_NON_MEMBER_PRIVILEGES);
      expect(space.data?.node?.settings).toBeNull();
      expect(space.data?.node?.subspaces).toBeNull();
      expect(subspace.data?.node).toBeNull();
      expect(subsubspace.data?.node).toBeNull();
    });
  });

  describe('Guard handles error responses correctly', () => {
    // GQL-14 + FC-D36: a missing node reads as null (the same as a hidden one), and a write on it is NOT_FOUND.
    test('Requesting a non-existent space returns error, not crash', async () => {
      const read = await readGuardSpace(MISSING_ID, TestUser.GLOBAL_ADMIN);
      expect(read.error).toBeUndefined();
      expect(read.data?.node).toBeNull();

      const write = await tagSpace(MISSING_ID, TestUser.GLOBAL_ADMIN);
      expect(write.error?.errors).toHaveLength(1);
      expect(write.error?.errors[0]).toEqual(
        expect.objectContaining({ code: PhoenixErrorCode.NOT_FOUND, message: 'not found', path: ['updateSpace'] })
      );
    });

    // GQL-13: a refused field answers one structured error. Phoenix: code FORBIDDEN, generic message "forbidden"
    // (legacy FORBIDDEN_POLICY + policy text). An outsider of the space gets NOT_FOUND instead (FC-D36).
    test('Forbidden access returns structured error with FORBIDDEN_POLICY code', async () => {
      const member = await tagSpace(baseScenario.space.id, TestUser.SPACE_MEMBER);
      expect(member.data).toBeUndefined();
      expect(member.error?.errors).toHaveLength(1);
      expect(member.error?.errors[0]).toEqual(
        expect.objectContaining({ code: PhoenixErrorCode.FORBIDDEN, message: 'forbidden', path: ['updateSpace'] })
      );

      const outsider = await tagSpace(baseScenario.space.id, TestUser.NON_SPACE_MEMBER);
      expect(outsider.error?.errors[0].code).toBe(PhoenixErrorCode.NOT_FOUND);
    });
  });
});
