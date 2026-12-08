/**
 * Moving a space in the tree — the structure (journey knowledge JRN-14, JRN-15, JRN-40, JRN-41).
 *
 * Phoenix: one `moveSpace(id, parent, …)` replaces the legacy move and convert operations (FC-SPACE-MOVE-ANY-DEPTH,
 * served since develop 78226a9). The space goes under `parent` with everything below it; `Space.parent` and
 * `Space.depth` read the result. Each case builds its own two trees on the platform admin's account.
 *
 * What a move does to members, invitations, rooms, URLs and access is in the other files of this directory:
 * move-L1-to-L0-*, move-L1-to-L2-*, move-L2-to-L1-* (across top-level spaces), convert-* (promotion to a top-level
 * space and the moves inside one top-level space) and move-vs-convert-comparison. Their cases live in move.suites.ts
 * and convert.suites.ts, the fixture in move.support.ts.
 */
import {
  createSpace,
  errorCode,
  moveSpace,
  PhoenixErrorCode,
  readAdminNode,
  registerTestUser,
  TestUser,
  TestUserManager,
  UniqueIDGenerator,
} from '@alkemio/tests-lib';

const uid = () => `mv${UniqueIDGenerator.getID()}`.toLowerCase();

let adminAccount: string;

const newSpace = async (parent?: string) => {
  const name = uid();
  const res = await createSpace(parent ? { parent, displayName: name } : { account: adminAccount, handle: name, displayName: name }, TestUser.GLOBAL_ADMIN);
  expect(res.error, JSON.stringify(res.error)).toBeUndefined();
  return res.data!.createSpace.node.id;
};

const read = async (id: string): Promise<{ depth: number; parent: { id: string } | null }> =>
  (await readAdminNode(id, TestUser.GLOBAL_ADMIN)).data!.node as any;

type Trees = { l0a: string; l0b: string; l1: string; l2: string; l1b: string };

/** Top-level A with a subspace and a sub-subspace; top-level B with one subspace. */
const buildTrees = async (): Promise<Trees> => {
  const l0a = await newSpace();
  const l0b = await newSpace();
  const l1 = await newSpace(l0a);
  const l2 = await newSpace(l1);
  const l1b = await newSpace(l0b);
  return { l0a, l0b, l1, l2, l1b };
};

describe('Move space - structure', () => {
  beforeAll(async () => {
    adminAccount = (await TestUserManager.user(TestUser.GLOBAL_ADMIN)).accountId;
  });

  // Legacy moveSpaceL1ToSpaceL0. JRN-15.
  test('a subspace moves to another top-level space; it stays a subspace and its sub-subspace moves with it', async () => {
    const t = await buildTrees();
    const before = await read(t.l1);

    const res = await moveSpace(t.l1, t.l0b, TestUser.GLOBAL_ADMIN);
    expect(res.error, JSON.stringify(res.error)).toBeUndefined();

    const moved = await read(t.l1);
    expect(moved.parent?.id).toBe(t.l0b);
    expect(moved.depth).toBe(before.depth);
    const child = await read(t.l2);
    expect(child.parent?.id).toBe(t.l1);
    expect(child.depth).toBe(before.depth + 1);
  });

  // Legacy moveSpaceL2ToSpaceL1 / convertSpaceL2ToSpaceL1. JRN-40.
  test('a sub-subspace moves up to be a subspace of its top-level space', async () => {
    const t = await buildTrees();
    const level1 = (await read(t.l1)).depth;

    const res = await moveSpace(t.l2, t.l0a, TestUser.GLOBAL_ADMIN);
    expect(res.error, JSON.stringify(res.error)).toBeUndefined();

    const moved = await read(t.l2);
    expect(moved.parent?.id).toBe(t.l0a);
    expect(moved.depth).toBe(level1);
  });

  // Legacy moveSpaceL1ToSpaceL2. JRN-41.
  test('a subspace without children moves under another subspace and becomes a sub-subspace', async () => {
    const t = await buildTrees();
    const sibling = await newSpace(t.l0b);
    const level1 = (await read(t.l1b)).depth;

    const res = await moveSpace(sibling, t.l1b, TestUser.GLOBAL_ADMIN);
    expect(res.error, JSON.stringify(res.error)).toBeUndefined();

    const moved = await read(sibling);
    expect(moved.parent?.id).toBe(t.l1b);
    expect(moved.depth).toBe(level1 + 1);
  });

  // JRN-14: a tree has at most three levels.
  test('a move that would make a fourth level is refused and nothing moves', async () => {
    const t = await buildTrees();
    // l1 has a child; under another subspace its child would be on a fourth level.
    expect(errorCode(await moveSpace(t.l1, t.l1b, TestUser.GLOBAL_ADMIN))).toBe(PhoenixErrorCode.VALIDATION);
    expect((await read(t.l1)).parent?.id).toBe(t.l0a);
    // A sub-subspace cannot take a child either.
    expect(errorCode(await moveSpace(t.l1b, t.l2, TestUser.GLOBAL_ADMIN))).toBe(PhoenixErrorCode.VALIDATION);
    expect((await read(t.l1b)).parent?.id).toBe(t.l0b);
  });

  test('a space cannot move under itself or under its own child', async () => {
    const t = await buildTrees();
    expect(errorCode(await moveSpace(t.l1, t.l1, TestUser.GLOBAL_ADMIN))).toBe(PhoenixErrorCode.VALIDATION);
    expect(errorCode(await moveSpace(t.l1, t.l2, TestUser.GLOBAL_ADMIN))).toBe(PhoenixErrorCode.VALIDATION);
    expect((await read(t.l1)).parent?.id).toBe(t.l0a);
  });

  test('a top-level space cannot be moved under another one', async () => {
    const t = await buildTrees();
    const res = await moveSpace(t.l0b, t.l0a, TestUser.GLOBAL_ADMIN);
    expect(res.error).toBeDefined();
    expect((await read(t.l0b)).parent ?? null).toBeNull();
  });

  test('a registered user without a platform role is refused and nothing moves', async () => {
    const t = await buildTrees();
    const user = await registerTestUser({ prefix: 'move-plain' });
    expect(errorCode(await moveSpace(t.l1, t.l0b, { session: user.session }))).toBe(PhoenixErrorCode.FORBIDDEN);
    expect((await read(t.l1)).parent?.id).toBe(t.l0a);
  });
});
