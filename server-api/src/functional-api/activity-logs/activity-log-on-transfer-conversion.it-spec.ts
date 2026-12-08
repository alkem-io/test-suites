/**
 * Activity log follows the callout/space on transfer and conversion
 * (alkem-io/server#6023; verified against server#4971, client-web#7947; rules ACT-40/41/42).
 *
 * Phoenix: a callout is a post in a space; a transfer would be `movePost(id, parent: <other space>, stage)`, which
 * answers UNAVAILABLE for a cross-container move (PHOENIX GAP, see below). The log is
 * `spaceActivity(space)`; an entry is about the callout when its payload `post_id` (or refs) names it.
 * A subspace is promoted to a top-level space with `moveSpace(id, parent: <the platform>)` (FC-SPACE-MOVE-ANY-DEPTH).
 */
import {
  Audience,
  createPost,
  movePost,
  moveSpace,
  readSpace,
  TestUserManager,
  PostKind,
  TestScenarioFactory,
  TestUser,
  UniqueIDGenerator,
  unwrap,
  type ScenarioSpace,
} from '@alkemio/tests-lib';
import { vi } from 'vitest';
import { getSpaceActivity, refsOf } from './activity-log-params';
import { newSpace, platformId } from '../journey/conversion/move.support';

const uniqueId = UniqueIDGenerator.getID();

/** Publishes a callout and adds a response: callout-published + post-created entries about it. */
const generateCalloutActivity = async (space: { id: string; stages: { id: string }[] }, name: string) => {
  const callout = unwrap(
    await createPost(
      { parent: space.id, stage: space.stages[0]?.id, displayName: name, publish: true, responseKind: PostKind.TEXT },
      TestUser.GLOBAL_ADMIN
    ),
    `callout ${name}`
  ).createPost.node;
  unwrap(await createPost({ parent: callout.id, displayName: `post ${name}` }, TestUser.GLOBAL_ADMIN), 'response');
  return callout.id;
};

const readLog = async (space: string, role: TestUser = TestUser.GLOBAL_ADMIN) => {
  const { entries, error } = await getSpaceActivity(space, role);
  return { error, entries };
};
const hasActivityFor = (log: { entries: { payload: any }[] }, calloutId: string) =>
  log.entries.some(e => refsOf(e as any).includes(calloutId) || e.payload?.post_id === calloutId);

// PHOENIX GAP (seen 2026-12-03, again 2026-12-08 on develop 78226a9): a callout cannot be moved to another space or
// subspace — `movePost(id, parent: <other space>)` answers UNAVAILABLE (core log: "movePost transaction:
// cross-container transfer: unavailable"). The bodies are complete and run as soon as the move is served.
describe.skip('Activity log follows a transferred callout', () => {
  let source: ScenarioSpace;
  let target: ScenarioSpace;
  let calloutId = '';
  let before: Awaited<ReturnType<typeof readLog>>;
  let move: Awaited<ReturnType<typeof movePost>>;
  let afterSource: Awaited<ReturnType<typeof readLog>>;
  let afterTarget: Awaited<ReturnType<typeof readLog>>;

  beforeAll(async () => {
    source = (await TestScenarioFactory.createBaseScenario({ name: 'activity-transfer-src', space: {} })).space!;
    target = (await TestScenarioFactory.createBaseScenario({ name: 'activity-transfer-dst', space: {} })).space!;
    calloutId = await generateCalloutActivity(source, `transfer-${uniqueId}`);
    await vi.waitFor(async () => expect(hasActivityFor(await readLog(source.id), calloutId)).toBe(true), {
      timeout: 15_000,
      interval: 500,
    });
    before = await readLog(source.id);
    move = await movePost(calloutId, { parent: target.id, stage: target.stages[0]?.id }, TestUser.GLOBAL_ADMIN);
    afterSource = await readLog(source.id);
    afterTarget = await readLog(target.id);
  });

  test('the callout activity exists in the source space before transfer (precondition)', () => {
    expect(hasActivityFor(before, calloutId)).toBe(true);
  });

  test('activity log queries for source and destination do not error', () => {
    expect(move.error).toBeUndefined();
    expect(afterSource.error).toBeUndefined();
    expect(afterTarget.error).toBeUndefined();
  });

  test('the transferred callout activity appears in the destination space', () => {
    expect(hasActivityFor(afterTarget, calloutId)).toBe(true);
  });

  test('the transferred callout activity no longer appears in the source space', () => {
    expect(hasActivityFor(afterSource, calloutId)).toBe(false);
  });
});

// alkem-io/server#6023 (ACT-41) — when an L1 is promoted to L0 its activity log moves with it: the entries stay
// readable on the promoted space. The tree is this block's own.
describe('Activity log follows an L1 space promoted to L0', () => {
  let subspaceId = '';
  let calloutId = '';
  let before: Awaited<ReturnType<typeof readLog>>;
  let promotion: Awaited<ReturnType<typeof moveSpace>>;
  let after: Awaited<ReturnType<typeof readLog>>;

  beforeAll(async () => {
    const root = await newSpace({ account: (await TestUserManager.user(TestUser.GLOBAL_ADMIN)).accountId });
    subspaceId = (await newSpace({ parent: root.id })).id;
    calloutId = await generateCalloutActivity({ id: subspaceId, stages: [] }, `promo-activity-${uniqueId}`);
    await vi.waitFor(async () => expect(hasActivityFor(await readLog(subspaceId), calloutId)).toBe(true), {
      timeout: 15_000,
      interval: 500,
    });
    before = await readLog(subspaceId);
    promotion = await moveSpace(subspaceId, await platformId(), TestUser.GLOBAL_ADMIN);
    after = await readLog(subspaceId);
  });

  test('the callout activity exists before promotion (precondition)', () => {
    expect(hasActivityFor(before, calloutId)).toBe(true);
  });

  // alkem-io/client-web#7947 — the activity log query must not throw after promotion.
  test('activity log query does not error after promotion', async () => {
    expect(promotion.error, JSON.stringify(promotion.error)).toBeUndefined();
    expect((await readSpace(subspaceId, TestUser.GLOBAL_ADMIN)).data?.node).toMatchObject({ depth: 0 });
    expect(after.error).toBeUndefined();
  });

  test('the activity remains readable on the promoted L0 collaboration', () => {
    expect(hasActivityFor(after, calloutId)).toBe(true);
    // Nothing was lost on the way: every entry from before the promotion is still there.
    expect(after.entries.map(e => e.id)).toEqual(expect.arrayContaining(before.entries.map(e => e.id)));
  });
});

// PHOENIX GAP (seen 2026-12-03, again 2026-12-08 on develop 78226a9): a callout cannot be moved to another space or
// subspace — `movePost(id, parent: <other space>)` answers UNAVAILABLE (core log: "movePost transaction:
// cross-container transfer: unavailable"). The bodies are complete and run as soon as the move is served.
describe.skip('Activity log after a callout is transferred to a private subspace', () => {
  let space: ScenarioSpace;
  let calloutId = '';
  let before: Awaited<ReturnType<typeof readLog>>;
  let after: Awaited<ReturnType<typeof readLog>>;

  beforeAll(async () => {
    space = (
      await TestScenarioFactory.createBaseScenario({
        name: 'activity-private-subspace',
        space: {
          community: { admins: [TestUser.SPACE_ADMIN], members: [TestUser.SPACE_ADMIN, TestUser.SPACE_MEMBER] },
          subspace: { audience: Audience.Restricted, community: { admins: [TestUser.SUBSPACE_ADMIN], members: [] } },
        },
      })
    ).space!;
    calloutId = await generateCalloutActivity(space, `private-move-${uniqueId}`);
    await vi.waitFor(
      async () => expect(hasActivityFor(await readLog(space.id, TestUser.SPACE_MEMBER), calloutId)).toBe(true),
      { timeout: 15_000, interval: 500 }
    );
    before = await readLog(space.id, TestUser.SPACE_MEMBER);
    unwrap(
      await movePost(calloutId, { parent: space.subspace!.id, stage: space.subspace!.stages[0]?.id }, TestUser.GLOBAL_ADMIN),
      'move to private subspace'
    );
    after = await readLog(space.id, TestUser.SPACE_MEMBER);
  });

  test('the space member sees the callout activity before transfer (precondition)', () => {
    expect(hasActivityFor(before, calloutId)).toBe(true);
  });

  test('reading the activity log as the space member does not error after transfer', () => {
    expect(after.error).toBeUndefined();
  });

  test('the moved callout activity is no longer shown to the space member', () => {
    expect(hasActivityFor(after, calloutId)).toBe(false);
  });
});
