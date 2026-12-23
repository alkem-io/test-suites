import { addToSpaceByInvitation, ensureVerifiedIdentity, errorCode, PlatformRole, readViewer, setSpaceStatus, SpaceStatusEvent, TestUser, TestUserManager, unwrap, type GraphqlActor } from '@alkemio/tests-lib';
import { getSpaceData, spaceNodeOf, SpaceVisibility, updateSpaceSettings, updateSpaceVisibility } from './space.request.params';
import { newSpace, type SpaceRef } from '../conversion/move.support';
import { plainUser, platformUser, type Person } from '../../_support/platform-users';
import { assignPlanByHarness, getLicensePlanByName } from '../../license/license.params.request';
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

/** The service account Phoenix seeds at boot with the spaces-reader role (server-go internal/bootstrap/catalog.gen.go). */
const SEEDED_SPACES_READER = 'spaces-reader@alkem.io';

let baseScenario: OrganizationWithSpaceModel;
const statusOf = async (id: string) => spaceNodeOf(await getSpaceData(id))?.status;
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

  // JRN-28: "Visibility (active, demo, inactive, archived) belongs to the top-level Space and applies to its whole
  // tree. Only the Platform License Manager changes it … and setting it on a Subspace is refused."
  // Phoenix: `setSpaceStatus(id, event)` with the events demo / deactivate / activate / archive / restore. Each case
  // works on its own tree, so the shared scenario space keeps its status.
  describe('Update space settings - functional', () => {
    let root: SpaceRef;
    let sub: SpaceRef;
    let licenseManager: Person;
    let hostId: string;

    beforeAll(async () => {
      const host = await TestUserManager.user(TestUser.GLOBAL_ADMIN);
      hostId = host.id;
      root = await newSpace({ account: host.accountId }, 'PUBLIC');
      sub = await newSpace({ parent: root.id });
      licenseManager = await platformUser('status-lm', PlatformRole.LICENSE_MANAGER);
    });
    afterEach(async () => {
      if ((await statusOf(root.id)) !== 'ACTIVE') await setSpaceStatus(root.id, SpaceStatusEvent.Activate, licenseManager.actor);
    });

    // Legacy: set visibility DEMO, read it back, the host is unchanged.
    test('Update space settings', async () => {
      const res = await setSpaceStatus(root.id, SpaceStatusEvent.Demo, licenseManager.actor);

      expect(res.error, JSON.stringify(res.error)).toBeUndefined();
      const space = spaceNodeOf(await getSpaceData(root.id));
      expect(space?.status).toEqual('DEMO');
      expect(space?.host?.id).toEqual(hostId);
    });

    test('the status of the top-level space is the status of its whole tree', async () => {
      expect(await statusOf(sub.id)).toBe('ACTIVE');

      expect((await setSpaceStatus(root.id, SpaceStatusEvent.Deactivate, licenseManager.actor)).error).toBeUndefined();

      expect(await statusOf(root.id)).toBe('INACTIVE');
      expect(await statusOf(sub.id)).toBe('INACTIVE');
    });

    test('setting the status on a subspace is refused; the tree keeps its status', async () => {
      const res = await setSpaceStatus(sub.id, SpaceStatusEvent.Demo, licenseManager.actor);

      expect(errorCode(res)).toBe('VALIDATION');
      expect(await statusOf(sub.id)).toBe('ACTIVE');
      expect(await statusOf(root.id)).toBe('ACTIVE');
      // Control: the same actor, the same event, on the top-level space.
      expect((await setSpaceStatus(root.id, SpaceStatusEvent.Demo, licenseManager.actor)).error).toBeUndefined();
    });

    // JRN-28 / JRN-33 (W8 in the rights table): the licence manager alone; not the space's own admin, not the
    // other platform roles.
    test('only the Platform License Manager changes the status', async () => {
      const spaceAdmin = await plainUser('status-admin');
      await addToSpaceByInvitation(root.id, spaceAdmin, ['member', 'admin'], TestUser.GLOBAL_ADMIN);
      const refused: [string, GraphqlActor][] = [
        ['the space admin', spaceAdmin.actor],
        ['a registered user', (await plainUser('status-plain')).actor],
        ['anonymous', 'anonymous'],
        ['Platform Support', (await platformUser('status-su', PlatformRole.SUPPORT)).actor],
        ['Platform Content Full Access', (await platformUser('status-cfa', PlatformRole.CONTENT_FULL_ACCESS)).actor],
        ['Platform Resource Admin', (await platformUser('status-ra', PlatformRole.RESOURCE_ADMIN)).actor],
        ['Platform Users Admin', (await platformUser('status-ua', PlatformRole.USERS_ADMIN)).actor],
      ];

      for (const [who, actor] of refused) {
        expect(errorCode(await setSpaceStatus(root.id, SpaceStatusEvent.Demo, actor)), who).toBe('FORBIDDEN');
      }
      expect(await statusOf(root.id)).toBe('ACTIVE');
      // Control: the licence manager's same request goes through.
      expect((await setSpaceStatus(root.id, SpaceStatusEvent.Demo, licenseManager.actor)).error).toBeUndefined();
      expect(await statusOf(root.id)).toBe('DEMO');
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

  // JRN-34: "An archived Space is frozen: its members and admins lose every right on it and the public cannot see
  // it. It stays readable for Platform Content Full Access, the spaces reader and the Platform Resource Admin. The
  // Platform License Manager and the account admin still read its licence and About." The six legacy rows were
  // skipped ("ToDo remove skipped tests") and expected admins to keep their rights; F9 (Product, 2026-11-20) rules
  // that today's behaviour stays and the rows are rebaselined — which is what the two blocks below do.
  // A space nobody may read answers `node: null` without an error (FC-D36).
  describe('a public archived Space (JRN-34)', () => {
    let root: SpaceRef;
    let sub: SpaceRef;
    let licenseManager: Person;
    let host: Person;
    const people = {} as Record<'spaceAdmin' | 'member' | 'outsider' | 'support' | 'contentFullAccess' | 'resourceAdmin', Person>;
    const privilegesOf = async (id: string, actor: GraphqlActor) => {
      const res = await getSpaceData(id, actor);
      expect(res.error, JSON.stringify(res.error)).toBeUndefined();
      const space = spaceNodeOf(res);
      return space ? [...space.can.privileges].sort() : null;
    };

    beforeAll(async () => {
      // The host is a user of their own: the "account admin" of the rule, with no platform role.
      host = await plainUser('archived-host');
      // A user's account takes a space only with the plus plan (ENT-03); the harness assigns it (assignPlan is not mounted).
      const [plus] = await getLicensePlanByName('ACCOUNT_LICENSE_PLUS');
      await assignPlanByHarness(host.accountId, plus.id);
      root = await newSpace({ account: host.accountId }, 'PUBLIC');
      sub = await newSpace({ parent: root.id });
      licenseManager = await platformUser('archived-lm', PlatformRole.LICENSE_MANAGER);
      people.spaceAdmin = await plainUser('archived-admin');
      people.member = await plainUser('archived-member');
      people.outsider = await plainUser('archived-outsider');
      people.support = await platformUser('archived-su', PlatformRole.SUPPORT);
      people.contentFullAccess = await platformUser('archived-cfa', PlatformRole.CONTENT_FULL_ACCESS);
      people.resourceAdmin = await platformUser('archived-ra', PlatformRole.RESOURCE_ADMIN);
      await addToSpaceByInvitation(root.id, people.spaceAdmin, ['member', 'admin'], TestUser.GLOBAL_ADMIN);
      await addToSpaceByInvitation(root.id, people.member, ['member'], TestUser.GLOBAL_ADMIN);

      // Control for every "no access" row below: before archiving, each of them reads the space.
      for (const who of ['spaceAdmin', 'member', 'outsider', 'support'] as const) {
        expect(await privilegesOf(root.id, people[who].actor), who).toContain('READ');
      }
      expect(await privilegesOf(root.id, 'anonymous')).toContain('READ');

      const archived = await setSpaceStatus(root.id, SpaceStatusEvent.Archive, licenseManager.actor);
      expect(archived.error, JSON.stringify(archived.error)).toBeUndefined();
      expect(await statusOf(root.id)).toBe('ARCHIVED');
    });
    // The last case restores the space; this puts it back when that case did not get there (a space left archived
    // is unreadable to its own host, #173, and to every later reader of the stack's lists).
    afterAll(async () => {
      if (root && (await statusOf(root.id)) !== 'ACTIVE') await updateSpaceVisibility(root.id, SpaceVisibility.Active);
    });

    describe('DDT role WITH access to public archived Space', () => {
      test.each`
        user                              | who
        ${'Platform Content Full Access'} | ${'contentFullAccess'}
        ${'Platform Resource Admin'}      | ${'resourceAdmin'}
      `('User role: "$user", have access to public archived Space', async ({ who }) => {
        expect(await privilegesOf(root.id, people[who as 'contentFullAccess'].actor)).toEqual(expect.arrayContaining(['READ', 'READ_META']));
      });

      test('User role: "Platform Content Full Access", reads the subspace of the archived Space too', async () => {
        expect(await privilegesOf(sub.id, people.contentFullAccess.actor)).toEqual(expect.arrayContaining(['READ', 'READ_META']));
      });

      // The harness admin holds content-full-access among its roles (file header), so it keeps reading.
      test(`User role: "${TestUser.GLOBAL_ADMIN}", have access to public archived Space`, async () => {
        expect(await privilegesOf(root.id, TestUser.GLOBAL_ADMIN)).toEqual(expect.arrayContaining(['READ', 'READ_META']));
      });

      test('User role: "Platform License Manager", reads the licence and the About only, and may still change the status', async () => {
        expect(await privilegesOf(root.id, licenseManager.actor)).toEqual(sorted('ACCOUNT_LICENSE_MANAGE', 'READ_LICENSE', 'READ_META'));
      });

      // PRODUCT RULING P27 (provisional, 2026-12-09): the host reads "only its About and its licence".
      // FIXED DEFECT against the ruling (seen 2026-12-08 on develop 78226a9): the host of the account reads nothing of their
      // archived space — `node` is null, as for any member. JRN-34 keeps the licence and the About for the account
      // admin (legacy `space.service.authorization.ts:884-992`); no row in functional-changes.md changes that.
      // Issue: alkem-io/server-go#173 (filed 2026-12-14). Re-checked 2026-12-14 on develop 3f4861a: still `node: null` for the host.
      // Fixed on server-go (issue closed); the case was switched on 2026-12-23 and passes on v1.6.0.
      test('User role: "account admin" (the host), reads the licence and the About only', async () => {
        expect(await privilegesOf(root.id, host.actor)).toEqual(sorted('READ_LICENSE', 'READ_META'));
      });

      // JRN-34: "It stays readable for … the spaces reader". The role cannot be given to a user made through the API
      // (PHOENIX GAP, re-checked 2026-12-14 on develop 3f4861a: `setPlatformRoles(user, ['spaces-reader'])` answers
      // VALIDATION, the service-profile marker cannot be written; platform-roles/_support/global-setup.ts), so the
      // reader is the one holder a stack has: the service account the server seeds at boot. It is only signed in and
      // read with — nothing of it is written — and the case fails on the spot if it holds anything but this role.
      test('User role: "Platform Spaces Reader", have access to public archived Space', async () => {
        await ensureVerifiedIdentity(SEEDED_SPACES_READER, { first: 'spaces', last: 'reader' });
        const reader: GraphqlActor = { email: SEEDED_SPACES_READER };
        expect(unwrap(await readViewer(reader), 'the seeded spaces reader').viewer.platformRoles).toEqual([PlatformRole.SPACES_READER]);

        expect(await privilegesOf(root.id, reader)).toEqual(expect.arrayContaining(['READ', 'READ_META']));
        expect(await privilegesOf(sub.id, reader)).toEqual(expect.arrayContaining(['READ', 'READ_META']));
      });
    });

    describe('DDT role WITHOUT access to public archived Space', () => {
      test.each`
        user                  | who
        ${'space admin'}      | ${'spaceAdmin'}
        ${'space member'}     | ${'member'}
        ${'non-member'}       | ${'outsider'}
        ${'Platform Support'} | ${'support'}
      `('User role: "$user", have NO access to public archived Space', async ({ who }) => {
        expect(await privilegesOf(root.id, people[who as 'member'].actor)).toBeNull();
        expect(await privilegesOf(sub.id, people[who as 'member'].actor)).toBeNull();
      });

      test('User role: "anonymous", have NO access to public archived Space', async () => {
        expect(await privilegesOf(root.id, 'anonymous')).toBeNull();
      });
    });

    // "Archiving freezes a space without deleting it" (JRN-34, business why). Runs last: it restores the space.
    test('restoring the Space gives its members and admins their rights back', async () => {
      expect((await setSpaceStatus(root.id, SpaceStatusEvent.Restore, licenseManager.actor)).error).toBeUndefined();

      expect(await statusOf(root.id)).toBe('ACTIVE');
      expect(await privilegesOf(root.id, people.member.actor)).toEqual(expect.arrayContaining(['READ', 'CONTRIBUTE']));
      expect(await privilegesOf(root.id, people.spaceAdmin.actor)).toEqual(expect.arrayContaining(['READ', 'UPDATE', 'GRANT']));
    });
  });
});
