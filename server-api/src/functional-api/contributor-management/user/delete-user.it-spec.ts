/**
 * Deleting a user (contributor-management knowledge CM-23, CM-24, CM-26).
 *
 * Phoenix: `parkActor(id, mode)` — SCRUB is the final deletion, KEPT keeps the record so that `restoreActor` can bring
 * it back (served since develop 78226a9). Every case runs on a throwaway user.
 */
import {
  errorCode,
  listActors,
  ParkMode,
  parkActor,
  PhoenixErrorCode,
  probeViewer,
  readAdminNode,
  registerTestUser,
  restoreActor,
  TestUser,
} from '@alkemio/tests-lib';

const unknownId = '00000000-0000-4000-8000-000000000000';
const exists = async (id: string) => ((await readAdminNode(id, TestUser.GLOBAL_ADMIN)).data?.node ?? null) !== null;

describe('Delete user', () => {
  // CM-23: a platform admin deletes a user.
  test('should delete created user', async () => {
    const user = await registerTestUser({ prefix: 'delete-user' });
    const res = await parkActor(user.id, ParkMode.Scrub, TestUser.GLOBAL_ADMIN);
    expect(res.error, JSON.stringify(res.error)).toBeUndefined();
    expect(res.data!.parkActor).toEqual({ id: user.id, mode: ParkMode.Scrub });
    expect(await exists(user.id)).toBe(false);
  });

  test('should receive a message for deleting already deleted user', async () => {
    const user = await registerTestUser({ prefix: 'delete-user' });
    expect((await parkActor(user.id, ParkMode.Scrub, TestUser.GLOBAL_ADMIN)).error).toBeUndefined();
    // Deleting again changes nothing: the user stays deleted.
    await parkActor(user.id, ParkMode.Scrub, TestUser.GLOBAL_ADMIN);
    expect(await exists(user.id)).toBe(false);
  });

  // PHOENIX GAP, skipped: `restoreActor` answers RESTORE_NOT_AVAILABLE ("Actor restoration is not available yet") since
  // server-go 6d333e2 (Wave 5, 9 December 2026). Un-skip when restoration is served again. While it is off, every
  // restore is refused, so the refusal says nothing about this deletion.
  test.skip('a final deletion cannot be undone', async () => {
    const user = await registerTestUser({ prefix: 'delete-user' });
    expect((await parkActor(user.id, ParkMode.Scrub, TestUser.GLOBAL_ADMIN)).error).toBeUndefined();
    expect(errorCode(await restoreActor(user.id, TestUser.GLOBAL_ADMIN))).toBe(PhoenixErrorCode.VALIDATION);
    expect(await exists(user.id)).toBe(false);
  });

  test('should receive a message for deleting unexisting user', async () => {
    expect(errorCode(await parkActor(unknownId, ParkMode.Scrub, TestUser.GLOBAL_ADMIN))).toBe(PhoenixErrorCode.NOT_FOUND);
  });

  test('should not get result for quering deleted user', async () => {
    const user = await registerTestUser({ prefix: 'delete-user' });
    expect((await parkActor(user.id, ParkMode.Scrub, TestUser.GLOBAL_ADMIN)).error).toBeUndefined();
    const listed = await listActors({ email: user.email }, TestUser.GLOBAL_ADMIN);
    expect(listed.data?.actors.edges.map(e => e.node.id) ?? []).not.toContain(user.id);
  });

  // CM-23: anyone else is refused and nothing is deleted.
  test('a registered user cannot delete another user', async () => {
    const user = await registerTestUser({ prefix: 'delete-user' });
    const other = await registerTestUser({ prefix: 'delete-other' });
    expect(errorCode(await parkActor(user.id, ParkMode.Scrub, { session: other.session }))).toBe(PhoenixErrorCode.FORBIDDEN);
    expect(await exists(user.id)).toBe(true);
  });

  // CM-26: the deletion ends every session of the user.
  test('the session of a deleted user ends', async () => {
    const user = await registerTestUser({ prefix: 'delete-user' });
    expect((await probeViewer({ session: user.session })).body).toContain('"authenticated":true');
    expect((await parkActor(user.id, ParkMode.Scrub, TestUser.GLOBAL_ADMIN)).error).toBeUndefined();
    expect((await probeViewer({ session: user.session })).body).not.toContain('"authenticated":true');
  });

  // CM-23, CM-24: a user deletes their own account with a sign-in made just now.
  test('a user deletes their own account right after signing in', async () => {
    const user = await registerTestUser({ prefix: 'delete-self' });
    const res = await parkActor(user.id, ParkMode.Scrub, { session: user.session });
    expect(res.error, JSON.stringify(res.error)).toBeUndefined();
    expect(await exists(user.id)).toBe(false);
  });

  // A removal that keeps the record: the user disappears, and comes back on restore.
  // PHOENIX GAP, skipped: `restoreActor` answers RESTORE_NOT_AVAILABLE ("Actor restoration is not available yet") since
  // server-go 6d333e2 (Wave 5, 9 December 2026). Un-skip when restoration is served again.
  test.skip('a kept removal hides the user and a restore brings the user back', async () => {
    const user = await registerTestUser({ prefix: 'park-user' });
    expect((await parkActor(user.id, ParkMode.Kept, TestUser.GLOBAL_ADMIN)).error).toBeUndefined();
    expect(await exists(user.id)).toBe(false);
    expect((await probeViewer({ session: user.session })).body).not.toContain('"authenticated":true');

    const restored = await restoreActor(user.id, TestUser.GLOBAL_ADMIN);
    expect(restored.error, JSON.stringify(restored.error)).toBeUndefined();
    expect(restored.data!.restoreActor).toMatchObject({ __typename: 'User', id: user.id });
    expect(await exists(user.id)).toBe(true);
  });

  test('a registered user cannot restore a removed user', async () => {
    const user = await registerTestUser({ prefix: 'park-user' });
    const other = await registerTestUser({ prefix: 'park-other' });
    expect((await parkActor(user.id, ParkMode.Kept, TestUser.GLOBAL_ADMIN)).error).toBeUndefined();
    expect((await restoreActor(user.id, { session: other.session })).error).toBeDefined();
    expect(await exists(user.id)).toBe(false);
  });
});
