/**
 * Organisations: create, update, delete (contributor-management knowledge CM-32, CM-33, CM-35, CM-36).
 *
 * Phoenix: `createOrganization(blueprint, handle)` (served since develop 78226a9), `updateActor` for the profile and
 * `parkActor` for the removal (KEPT can be restored, SCRUB is final). Every case works on an organisation it creates.
 */
import {
  createOrganization,
  errorCode,
  ParkMode,
  parkActor,
  PhoenixErrorCode,
  readAdminNode,
  registerTestUser,
  restoreActor,
  TestUser,
  UniqueIDGenerator,
  updateActor,
  type TestUserAccount,
} from '@alkemio/tests-lib';

const uid = () => `org${UniqueIDGenerator.getID()}`.toLowerCase();
const unknownId = '00000000-0000-4000-8000-000000000000';

const newOrganization = async (name = uid()) => {
  const res = await createOrganization({ displayName: name, handle: name }, TestUser.GLOBAL_ADMIN);
  expect(res.error, JSON.stringify(res.error)).toBeUndefined();
  return { id: res.data!.createOrganization.node.id, name };
};

let plainUser: TestUserAccount;

describe('Organization', () => {
  beforeAll(async () => {
    plainUser = await registerTestUser({ prefix: 'org-plain' });
  });

  describe('create', () => {
    // CM-32, CM-33: created by a platform admin, it starts "not verified" and reads back with its name.
    test('should create', async () => {
      const org = await newOrganization();
      const read = await readAdminNode(org.id, TestUser.GLOBAL_ADMIN);
      expect(read.error, JSON.stringify(read.error)).toBeUndefined();
      expect(read.data!.node).toMatchObject({
        __typename: 'Organization',
        id: org.id,
        handle: org.name,
        about: { displayName: org.name },
        verification: 'NOT_VERIFIED',
      });
    });

    // CM-32: the URL name is unique among organisations.
    test('should FAIL on breaking unique nameID', async () => {
      const org = await newOrganization();
      const second = await createOrganization({ displayName: uid(), handle: org.name }, TestUser.GLOBAL_ADMIN);
      expect(errorCode(second)).toBe(PhoenixErrorCode.CONFLICT);
    });

    // CM-32: the display name is unique among organisations.
    test('should FAIL on breaking unique displayName', async () => {
      const org = await newOrganization();
      const second = await createOrganization({ displayName: org.name, handle: uid() }, TestUser.GLOBAL_ADMIN);
      expect(errorCode(second)).toBe(PhoenixErrorCode.CONFLICT);
    });

    // CM-32: a registered user with no platform role cannot create an organisation.
    test('a registered user without a platform role is refused', async () => {
      const res = await createOrganization({ displayName: uid(), handle: uid() }, { session: plainUser.session });
      expect(errorCode(res)).toBe(PhoenixErrorCode.FORBIDDEN);
    });

    test('an anonymous request is refused', async () => {
      const res = await createOrganization({ displayName: uid(), handle: uid() }, 'anonymous');
      expect(res.error).toBeDefined();
    });
  });

  describe('update', () => {
    // CM-35: the profile can be changed and reads back.
    test('should update', async () => {
      const org = await newOrganization();
      const renamed = `${org.name}-renamed`;
      const res = await updateActor(org.id, { about: { displayName: renamed, description: 'updated' } } as any, TestUser.GLOBAL_ADMIN);
      expect(res.error, JSON.stringify(res.error)).toBeUndefined();
      const read = await readAdminNode(org.id, TestUser.GLOBAL_ADMIN);
      expect((read.data!.node as any).about.displayName).toBe(renamed);
    });

    // CM-35: the display name must stay unique.
    test('should FAIL on breaking unique displayName', async () => {
      const first = await newOrganization();
      const second = await newOrganization();
      const res = await updateActor(second.id, { about: { displayName: first.name } } as any, TestUser.GLOBAL_ADMIN);
      expect(errorCode(res)).toBe(PhoenixErrorCode.CONFLICT);
    });

    test('a registered user without a role on the organisation is refused', async () => {
      const org = await newOrganization();
      const res = await updateActor(org.id, { about: { description: 'nope' } } as any, { session: plainUser.session });
      expect(res.error).toBeDefined();
      const read = await readAdminNode(org.id, TestUser.GLOBAL_ADMIN);
      expect((read.data!.node as any).about.displayName).toBe(org.name);
    });
  });

  describe('delete', () => {
    // CM-36: after the removal the organisation no longer reads.
    test('should delete', async () => {
      const org = await newOrganization();
      const res = await parkActor(org.id, ParkMode.Scrub, TestUser.GLOBAL_ADMIN);
      expect(res.error, JSON.stringify(res.error)).toBeUndefined();
      expect(res.data!.parkActor).toEqual({ id: org.id, mode: ParkMode.Scrub });
      const read = await readAdminNode(org.id, TestUser.GLOBAL_ADMIN);
      expect(read.data?.node ?? null).toBeNull();
    });

    test('should FAIL on unknown id', async () => {
      const res = await parkActor(unknownId, ParkMode.Scrub, TestUser.GLOBAL_ADMIN);
      expect(errorCode(res)).toBe(PhoenixErrorCode.NOT_FOUND);
    });

    // CM-36: only the organisation's own admins or the platform may remove it.
    test('a registered user without a role on the organisation is refused, and the organisation stays', async () => {
      const org = await newOrganization();
      const res = await parkActor(org.id, ParkMode.Scrub, { session: plainUser.session });
      expect(res.error).toBeDefined();
      const read = await readAdminNode(org.id, TestUser.GLOBAL_ADMIN);
      expect(read.data!.node?.id).toBe(org.id);
    });

    // A removal that keeps the record can be undone; the organisation reads again afterwards.
    // PHOENIX GAP, skipped: `restoreActor` answers RESTORE_NOT_AVAILABLE ("Actor restoration is not available yet") since
    // server-go 6d333e2 (Wave 5, 9 December 2026). Un-skip when restoration is served again.
    test.skip('a kept removal hides the organisation and a restore brings it back', async () => {
      const org = await newOrganization();
      expect((await parkActor(org.id, ParkMode.Kept, TestUser.GLOBAL_ADMIN)).error).toBeUndefined();
      expect((await readAdminNode(org.id, TestUser.GLOBAL_ADMIN)).data?.node ?? null).toBeNull();
      const restored = await restoreActor(org.id, TestUser.GLOBAL_ADMIN);
      expect(restored.error, JSON.stringify(restored.error)).toBeUndefined();
      expect((await readAdminNode(org.id, TestUser.GLOBAL_ADMIN)).data!.node?.id).toBe(org.id);
    });

    // A final removal cannot be undone.
    // PHOENIX GAP, skipped: `restoreActor` answers RESTORE_NOT_AVAILABLE ("Actor restoration is not available yet") since
    // server-go 6d333e2 (Wave 5, 9 December 2026). Un-skip when restoration is served again. While it is off, every
    // restore is refused, so the refusal says nothing about this removal.
    test.skip('a final removal cannot be restored', async () => {
      const org = await newOrganization();
      expect((await parkActor(org.id, ParkMode.Scrub, TestUser.GLOBAL_ADMIN)).error).toBeUndefined();
      expect(errorCode(await restoreActor(org.id, TestUser.GLOBAL_ADMIN))).toBe(PhoenixErrorCode.VALIDATION);
    });
  });
});
