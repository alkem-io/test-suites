/**
 * Renaming stays with whoever administers the entity (027: A17; FR-020).
 *
 * FR-020 took every rename (the legacy nameID, on Phoenix the handle that makes the URL) off the platform settings
 * mutations and put it on the entity: a user renames itself, a space admin renames its space, and no platform role
 * renames something it does not administer — not even one that may edit it. The 14 role refusals on a space are
 * cells of the role matrix (roles/*, capability A17.updateSpace.nameID); this file proves the surfaces WORK for their
 * owners, without which a missing rename right would look exactly like a correct refusal.
 *
 * Phoenix (seen 2026-12-08 on develop d455e66): `updateActor(id, handle)` and `updateSpace(id, handle)`; the handle is
 * read back from the entity's URL (`/user/<handle>`) or its `handle`. A space rename asks UPDATE_NAMEID; a user
 * rename asks only UPDATE (the types' `handle_rename_requires`), which is what the skipped case below is about.
 */
import { errorCode, execute, PhoenixErrorCode, PlatformRole, readSpacePlacement, TestUserManager, UniqueIDGenerator, updateActor, updateSpace, type GraphqlActor } from '@alkemio/tests-lib';
import { newSpace, seat, type SpaceRef } from '../../journey/conversion/move.support';
import { ADMIN, expectNotAllowed, holder, ok, subject, type Subject } from './rules.support';

const handle = (tag: string) => `${tag}${UniqueIDGenerator.getID()}`.toLowerCase().replace(/[^a-z0-9]/g, '');
const USER_URL = 'query RenamedUser($id: UUID!) { node(id: $id) { ... on User { url } } }';
const urlOf = async (id: string, reader: GraphqlActor = ADMIN): Promise<string | undefined> =>
  ok(await execute<any, any>(USER_URL as any, { id }, reader), 'user').node?.url;
const spaceHandle = async (id: string) => (ok(await readSpacePlacement(id, ADMIN), 'space').node as { handle?: string } | null)?.handle;

describe('A17.entity-admin-rename', () => {
  let user: Subject;
  let spaceAdmin: Subject;
  let space: SpaceRef;

  beforeAll(async () => {
    user = await subject('a17-self');
    spaceAdmin = await subject('a17-space-admin');
    space = await newSpace({ account: (await TestUserManager.user(ADMIN)).accountId });
    await seat(spaceAdmin, [space], ['admin']);
  }, 300_000);

  test('positive: a user renames itself through updateActorNameID and reads the new nameID back', async () => {
    const next = handle('a17self');
    expect(await urlOf(user.id, user.actor)).not.toBe(`/user/${next}`);

    expect((await updateActor(user.id, { handle: next }, user.actor)).error).toBeUndefined();

    expect(await urlOf(user.id, user.actor)).toBe(`/user/${next}`);
    expect(await urlOf(user.id)).toBe(`/user/${next}`);
  });

  test('positive: the space admin renames its space through updateSpace.nameID and reads it back', async () => {
    const next = handle('a17space');
    expect(await spaceHandle(space.id)).toBe(space.handle);

    expect((await updateSpace(space.id, { handle: next }, spaceAdmin.actor)).error).toBeUndefined();

    expect(await spaceHandle(space.id)).toBe(next);
    space = { ...space, handle: next };
  });

  test('negative: Content Full Access holds UPDATE on the space, is refused the protected nameID, and the nameID is unchanged', async () => {
    const editor = await holder('a17-cfa', PlatformRole.CONTENT_FULL_ACCESS);
    const before = await spaceHandle(space.id);
    // Control: it does hold UPDATE here — it changes the space's name.
    const renamed = `A17 edited ${handle('n')}`;
    expect((await updateSpace(space.id, { about: { displayName: renamed } }, editor.actor)).error).toBeUndefined();
    expect((ok(await readSpacePlacement(space.id, ADMIN), 'space').node as { about?: { displayName?: string } }).about?.displayName).toBe(renamed);

    expect(errorCode(await updateSpace(space.id, { handle: handle('a17cfa') }, editor.actor))).toBe(PhoenixErrorCode.FORBIDDEN);

    expect(await spaceHandle(space.id)).toBe(before);
  });

  test('negative: Platform Users Admin, who administers user records, is refused another user’s rename', async () => {
    const usersAdmin = await holder('a17-users-admin', PlatformRole.USERS_ADMIN);
    const target = await subject('a17-target');
    const before = await urlOf(target.id);

    expectNotAllowed(await updateActor(target.id, { handle: handle('a17ua') }, usersAdmin.actor));

    expect(await urlOf(target.id)).toBe(before);
    // Control: the same rename is the user's own to make.
    const own = handle('a17own');
    expect((await updateActor(target.id, { handle: own }, target.actor)).error).toBeUndefined();
    expect(await urlOf(target.id)).toBe(`/user/${own}`);
  });

  // UNSIGNED DEVIATION (seen 2026-12-08 on develop d455e66): a Platform Content Full Access holder renames another
  // user — `updateActor(<user>, handle)` answers no error and the user's URL changes (so does the admin persona's
  // call, which holds the same role). A user's rename asks only UPDATE (`handle_rename_requires: ["UPDATE"]` on the
  // user type; a space asks UPDATE_NAMEID) and Content Full Access holds UPDATE everywhere. A17 / FR-020: no platform
  // role renames an entity it does not administer, and holding UPDATE is not enough (the space case above). No row in
  // the server's ledger signs this. Not in the legacy file; added because the probe for the case above found it.
  // Issue: alkem-io/server-go#209 (filed 2026-12-15).
  test.skip('negative: Content Full Access holds UPDATE on a user, is refused the user’s rename, and the nameID is unchanged', async () => {
    const editor = await holder('a17-cfa-user', PlatformRole.CONTENT_FULL_ACCESS);
    const target = await subject('a17-cfa-target');
    const before = await urlOf(target.id);

    expect(errorCode(await updateActor(target.id, { handle: handle('a17cfau') }, editor.actor))).toBe(PhoenixErrorCode.FORBIDDEN);

    expect(await urlOf(target.id)).toBe(before);
  });
});
