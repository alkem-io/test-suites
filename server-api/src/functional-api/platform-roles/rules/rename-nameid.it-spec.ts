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
 * rename asked only UPDATE (the types' `handle_rename_requires`) until alkem-io/server-go#209 was fixed.
 *
 * Since server-go#378 (Release 90, alkem-io/server-go#260; migration 0038) one platform role does hold the protected
 * right on a space: the Platform Resource Admin holds UPDATE_NAMEID on live spaces. `updateSpace` still asks UPDATE
 * as well, so the role renames a space only together with a role that may edit it. The last block proves both halves.
 */
import { deleteSpace, errorCode, execute, PhoenixErrorCode, PlatformRole, readSpacePlacement, setPlatformRoles, TestUserManager, UniqueIDGenerator, updateActor, updateSpace, type GraphqlActor } from '@alkemio/tests-lib';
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

  // Was skipped for alkem-io/server-go#209 (a Content Full Access holder renamed another user); fixed in server-go
  // v1.5.0 (Release 89).
  test('negative: Content Full Access holds UPDATE on a user, is refused the user’s rename, and the nameID is unchanged', async () => {
    const editor = await holder('a17-cfa-user', PlatformRole.CONTENT_FULL_ACCESS);
    const target = await subject('a17-cfa-target');
    const before = await urlOf(target.id);

    expect(errorCode(await updateActor(target.id, { handle: handle('a17cfau') }, editor.actor))).toBe(PhoenixErrorCode.FORBIDDEN);

    expect(await urlOf(target.id)).toBe(before);
  });
});


describe('A17.resource-admin-alias (server-go#378)', () => {
  let space: SpaceRef;

  beforeAll(async () => {
    space = await newSpace({ account: (await TestUserManager.user(ADMIN)).accountId });
  }, 300_000);

  afterAll(async () => {
    if (space) ok(await deleteSpace(space.id, ADMIN), 'delete the fixture space');
  });

  test('negative: the Platform Resource Admin alone cannot edit the space, is refused its rename, and the handle is unchanged', async () => {
    const resourceAdmin = await holder('a17-ra', PlatformRole.RESOURCE_ADMIN);
    const before = await spaceHandle(space.id);
    // Control: it holds no UPDATE here, so the name is refused too. The rename right alone is not enough.
    expectNotAllowed(await updateSpace(space.id, { about: { displayName: `A17 ra ${handle('n')}` } }, resourceAdmin.actor));

    expectNotAllowed(await updateSpace(space.id, { handle: handle('a17ra') }, resourceAdmin.actor));

    expect(await spaceHandle(space.id)).toBe(before);
  });

  test('positive: the Platform Resource Admin who also holds Content Full Access renames the space and reads the new handle back', async () => {
    const both = await holder('a17-ra-cfa', PlatformRole.RESOURCE_ADMIN, PlatformRole.CONTENT_FULL_ACCESS);
    const next = handle('a17racfa');
    expect(await spaceHandle(space.id)).toBe(space.handle);

    expect((await updateSpace(space.id, { handle: next }, both.actor)).error).toBeUndefined();

    // Content Full Access alone is refused this rename (the case in the block above), so the Resource Admin role
    // is what allowed it.
    expect(await spaceHandle(space.id)).toBe(next);
    space = { ...space, handle: next };
  });

  test('negative: with the Resource Admin role taken back, the same holder is refused the rename again', async () => {
    const both = await holder('a17-ra-revoked', PlatformRole.RESOURCE_ADMIN, PlatformRole.CONTENT_FULL_ACCESS);
    const first = handle('a17rev1');
    expect((await updateSpace(space.id, { handle: first }, both.actor)).error).toBeUndefined();
    expect(await spaceHandle(space.id)).toBe(first);

    ok(await setPlatformRoles(both.id, [PlatformRole.CONTENT_FULL_ACCESS], ADMIN), 'take Resource Admin back');

    expect(errorCode(await updateSpace(space.id, { handle: handle('a17rev2') }, both.actor))).toBe(PhoenixErrorCode.FORBIDDEN);
    expect(await spaceHandle(space.id)).toBe(first);
  });
});

// The other role that lets the Resource Admin edit a space: Platform Support, on a space whose own setting lets
// Platform Support act as its admin (`allow_platform_support_as_admin`). The setting belongs to the space, so the
// same holder is allowed on one space and refused on the next.
describe('A17.resource-admin-alias with Platform Support (server-go#378)', () => {
  let open: SpaceRef;
  let closed: SpaceRef;
  const made: SpaceRef[] = [];
  const supportAsAdmin = async (space: SpaceRef, allowed: boolean) =>
    ok(await updateSpace(space.id, { settings: { allow_platform_support_as_admin: allowed } }, ADMIN), `support as admin ${allowed}`);

  beforeAll(async () => {
    const account = (await TestUserManager.user(ADMIN)).accountId;
    // One after the other, so a space made before a failed creation is still on record for the teardown.
    open = await newSpace({ account });
    made.push(open);
    closed = await newSpace({ account });
    made.push(closed);
    await supportAsAdmin(open, true);
    await supportAsAdmin(closed, false);
  }, 300_000);

  // Both deletions are tried, then a failed one fails the file.
  afterAll(async () => {
    const results = await Promise.all(made.map(space => deleteSpace(space.id, ADMIN)));
    results.forEach(res => ok(res, 'delete the fixture space'));
  });

  test('positive: Resource Admin and Platform Support together rename a space that lets Support act as its admin', async () => {
    const both = await holder('a17-ra-sup', PlatformRole.RESOURCE_ADMIN, PlatformRole.SUPPORT);
    const next = handle('a17rasup');

    expect((await updateSpace(open.id, { handle: next }, both.actor)).error).toBeUndefined();

    expect(await spaceHandle(open.id)).toBe(next);
    open = { ...open, handle: next };
  });

  test('negative: the same two roles are refused on a space that does not let Support act as its admin', async () => {
    const both = await holder('a17-ra-sup-off', PlatformRole.RESOURCE_ADMIN, PlatformRole.SUPPORT);
    const before = await spaceHandle(closed.id);

    expectNotAllowed(await updateSpace(closed.id, { handle: handle('a17rasupoff') }, both.actor));

    expect(await spaceHandle(closed.id)).toBe(before);
  });

  test('negative: Platform Support alone edits the space that allows it, is refused its rename, and the handle is unchanged', async () => {
    const support = await holder('a17-sup', PlatformRole.SUPPORT);
    const before = await spaceHandle(open.id);
    // Control: Support does hold UPDATE on this space — it changes the space's name.
    const renamed = `A17 support ${handle('n')}`;
    expect((await updateSpace(open.id, { about: { displayName: renamed } }, support.actor)).error).toBeUndefined();
    expect((ok(await readSpacePlacement(open.id, ADMIN), 'space').node as { about?: { displayName?: string } }).about?.displayName).toBe(renamed);

    expect(errorCode(await updateSpace(open.id, { handle: handle('a17sup') }, support.actor))).toBe(PhoenixErrorCode.FORBIDDEN);

    expect(await spaceHandle(open.id)).toBe(before);
  });

  test('negative: once the space stops letting Support act as its admin, the two roles are refused there too', async () => {
    const both = await holder('a17-ra-sup-switch', PlatformRole.RESOURCE_ADMIN, PlatformRole.SUPPORT);
    const first = handle('a17sw1');
    expect((await updateSpace(open.id, { handle: first }, both.actor)).error).toBeUndefined();
    expect(await spaceHandle(open.id)).toBe(first);

    await supportAsAdmin(open, false);

    expectNotAllowed(await updateSpace(open.id, { handle: handle('a17sw2') }, both.actor));
    expect(await spaceHandle(open.id)).toBe(first);
  });
});
