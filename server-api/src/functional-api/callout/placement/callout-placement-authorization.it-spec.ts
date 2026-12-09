/**
 * Callout placement — the API gates behind W2 journey 6
 * (client-web/src/functional-e2e/callout-placement/callout-placement-test-plan.md,
 * "Not covered — known gaps"; test-suites#713 deferred them here).
 *
 * The journey's browser walks prove an admin can reorder posts, change a
 * post's phase and move a response, and that a member is not OFFERED those
 * actions. These cases prove the server REFUSES them when a plain member calls
 * the mutation directly, and that nothing changed. Every negative has a
 * positive control: the Space admin makes the same call, it succeeds, and the
 * read-back shows the change, so a refusal can never come from a broken call.
 *
 * Guards (server develop e120d25a1):
 * - updateCalloutsSortOrder: UPDATE on the callouts set
 *   (callouts.set.resolver.mutations.ts › updateCalloutsSortOrder).
 * - updateCallout: UPDATE on the callout (callout.resolver.mutations.ts ›
 *   updateCallout; the Platform Support branch applies to templates only).
 * - moveContributionToCallout: MOVE_CONTRIBUTION on the response
 *   (callout.contribution.move.resolver.mutations.ts).
 * - updateContributionsSortOrder: UPDATE on the callout, MOVE_TASK on a Tasks
 *   board (callout.resolver.mutations.ts › updateContributionsSortOrder).
 * Each refusal is grantAccessOrFail → ForbiddenAuthorizationPolicyException →
 * extensions.code FORBIDDEN_POLICY.
 *
 * The platform resource admin's move (platform-roles A9) is not repeated here.
 *
 * Phoenix: post order is `reorderPosts(parent: space, ids)`, a post's phase is its stage (`movePost(id, { stage })`),
 * moving a response is `movePost(id, { parent })`, response order is `reorderPosts(parent: post, ids)`. A refusal is
 * FORBIDDEN (generic message) — the legacy FORBIDDEN_POLICY + sentence assertions become the Phoenix code.
 *
 * Data: one L0 Space per file; `space.admin` is admin + member,
 * `space.member` a plain member and the author of every response, so the
 * member negatives also cover the author (who holds UPDATE on the response).
 * Each case reads its starting state and assumes no other case ran.
 */

import { movePost, PostKind, readSpace, reorderPosts, TestUser, UniqueIDGenerator, upsertStage } from '@alkemio/tests-lib';
import { TestScenarioConfig, TestScenarioFactory, OrganizationWithSpaceModel } from '@alkemio/tests-lib/legacy/scenario';
import { codeOf, createCallout, createResponse, must, responsesOf as responsesRead, spacePostsOf } from '../phoenix-posts.helpers';

const uniqueId = UniqueIDGenerator.getID();
let baseScenario: OrganizationWithSpaceModel | undefined;
let spaceId = '';
let firstPhase = { id: '', name: '' };
let lastPhase = { id: '', name: '' };

const scenarioConfig: TestScenarioConfig = {
  name: `callout-placement-authz-${uniqueId}`,
  space: {
    collaboration: { addTutorialCallouts: false },
    community: {
      admins: [TestUser.SPACE_ADMIN],
      members: [TestUser.SPACE_ADMIN, TestUser.SPACE_MEMBER],
    },
  },
};

/** A published post that takes post responses from members, in the named phase (stage). */
const seedPost = async (name: string, stage: string): Promise<string> =>
  (
    await createCallout(
      spaceId,
      { displayName: `${name} ${uniqueId}`, description: 'J6 API', responseKind: PostKind.TEXT, stage },
      TestUser.GLOBAL_ADMIN
    )
  ).id;

/** A post response written by the plain member. */
const seedResponse = async (calloutID: string, name: string): Promise<string> =>
  (await createResponse(calloutID, { displayName: `${name} ${uniqueId}`, description: 'r', notify: false }, TestUser.SPACE_MEMBER)).id;

type Placement = { sortOrder: number; phase?: string };

/** Each post's sortOrder and phase, read as the given actor (default the global admin). */
const placement = async (actor: TestUser = TestUser.GLOBAL_ADMIN): Promise<Map<string, Placement>> =>
  new Map((await spacePostsOf(spaceId, actor)).map(p => [p.id, { sortOrder: p.sortOrder, phase: p.stage?.name }]));

const placementOf = (map: Map<string, Placement>, id: string): Placement => {
  const found = map.get(id);
  if (!found) throw new Error(`post ${id} missing from the placement read`);
  return found;
};

/** The given posts, top first, by stored sortOrder. */
const orderOf = (map: Map<string, Placement>, ids: string[]): string[] =>
  [...ids].sort((a, b) => placementOf(map, a).sortOrder - placementOf(map, b).sortOrder);

/** The response ids a post holds, read as the global admin. */
const responsesOf = async (calloutId: string): Promise<string[]> =>
  (await responsesRead(calloutId, TestUser.GLOBAL_ADMIN)).map(c => c.id).sort();

/** A post's response ids in stored (manual) order, read as the given actor. */
const responseOrder = async (calloutId: string, actor: TestUser = TestUser.GLOBAL_ADMIN): Promise<string[]> =>
  (await responsesRead(calloutId, actor)).sort((a, b) => a.sortOrder - b.sortOrder).map(c => c.id);

const expectRefused = (res: any) => {
  expect(codeOf(res)).toBe('FORBIDDEN');
};

beforeAll(async () => {
  baseScenario = await TestScenarioFactory.createBaseScenario(scenarioConfig);
  spaceId = baseScenario.space.id;
  const readStages = async () =>
    ((must(await readSpace(spaceId, TestUser.GLOBAL_ADMIN), 'space').node as any).stages ?? []) as { id: string; name: string; sortOrder: number }[];
  let stages = await readStages();
  if (stages.length < 2) {
    must(await upsertStage(spaceId, { name: `Second ${uniqueId}` }, TestUser.GLOBAL_ADMIN), 'add a second phase');
    stages = await readStages();
  }
  stages.sort((a, b) => a.sortOrder - b.sortOrder);
  firstPhase = stages[0];
  lastPhase = stages[stages.length - 1];
});

afterAll(async () => {
  if (baseScenario) await TestScenarioFactory.cleanUpBaseScenario(baseScenario);
});

describe('Post order: updateCalloutsSortOrder', () => {
  const posts: string[] = [];

  beforeAll(async () => {
    for (const name of ['PO-a', 'PO-b', 'PO-c']) {
      posts.push(await seedPost(name, firstPhase.id));
    }
  });

  test('PO-1 a plain member is refused with FORBIDDEN_POLICY, and no post moves', async () => {
    const before = await placement();
    const reversed = orderOf(before, posts).reverse();
    // The member reads the posts it is refused to reorder.
    expect([...(await placement(TestUser.SPACE_MEMBER)).keys()]).toEqual(expect.arrayContaining(posts));

    const res = await reorderPosts(spaceId, reversed, TestUser.SPACE_MEMBER);

    expectRefused(res);
    const after = await placement();
    for (const id of posts) {
      expect(placementOf(after, id).sortOrder).toBe(placementOf(before, id).sortOrder);
    }
  });

  test('PO-1c control: the Space admin makes the same call and the stored order follows it', async () => {
    const before = await placement();
    const reversed = orderOf(before, posts).reverse();

    const res = await reorderPosts(spaceId, reversed, TestUser.SPACE_ADMIN);

    expect(res.error).toBeUndefined();
    expect(orderOf(await placement(), posts)).toEqual(reversed);
  });
});

describe("A post's phase: updateCallout with a FLOW_STATE classification", () => {
  let memberTarget = '';
  let adminTarget = '';

  beforeAll(async () => {
    memberTarget = await seedPost('PH-member', firstPhase.id);
    adminTarget = await seedPost('PH-admin', firstPhase.id);
  });

  test('PH-1 a plain member is refused with FORBIDDEN_POLICY, and the post stays in its phase', async () => {
    const before = placementOf(await placement(), memberTarget);
    expect(before.phase).toBe(firstPhase.name);
    expect((await placement(TestUser.SPACE_MEMBER)).has(memberTarget)).toBe(true);

    const res = await movePost(memberTarget, { stage: lastPhase.id }, TestUser.SPACE_MEMBER);

    expectRefused(res);
    const after = placementOf(await placement(), memberTarget);
    expect(after.phase).toBe(firstPhase.name);
    expect(after.sortOrder).toBe(before.sortOrder);
  });

  test('PH-1c control: the Space admin makes the same call and the post is stored in the last phase', async () => {
    expect(placementOf(await placement(), adminTarget).phase).toBe(firstPhase.name);

    const res = await movePost(adminTarget, { stage: lastPhase.id }, TestUser.SPACE_ADMIN);

    expect(res.error).toBeUndefined();
    expect(placementOf(await placement(), adminTarget).phase).toBe(lastPhase.name);
  });
});

describe('Moving a response: moveContributionToCallout', () => {
  let source = '';
  let target = '';
  let memberResponse = '';
  let adminResponse = '';
  let sibling = '';

  beforeAll(async () => {
    source = await seedPost('MV-source', firstPhase.id);
    target = await seedPost('MV-target', lastPhase.id);
    memberResponse = await seedResponse(source, 'MV-member');
    adminResponse = await seedResponse(source, 'MV-admin');
    sibling = await seedResponse(source, 'MV-sibling');
  });

  test("MV-1 a plain member, the response's author, is refused with FORBIDDEN_POLICY, and the response stays in its post", async () => {
    expect(await responseOrder(source, TestUser.SPACE_MEMBER)).toContain(memberResponse);
    await responseOrder(target, TestUser.SPACE_MEMBER);

    const res = await movePost(memberResponse, { parent: target }, TestUser.SPACE_MEMBER);

    expectRefused(res);
    expect(await responsesOf(source)).toContain(memberResponse);
    expect(await responsesOf(target)).not.toContain(memberResponse);
  });

  test('MV-1c control: the Space admin moves a response; it leaves the source, keeps its id, and the sibling stays', async () => {
    const res = await movePost(adminResponse, { parent: target }, TestUser.SPACE_ADMIN);

    expect(res.error).toBeUndefined();
    expect(res.data?.movePost.post?.id).toBe(adminResponse);
    const sourceNow = await responsesOf(source);
    expect(sourceNow).not.toContain(adminResponse);
    expect(sourceNow).toContain(sibling);
    expect(await responsesOf(target)).toContain(adminResponse);
  });
});

describe('Response order inside a post: updateContributionsSortOrder', () => {
  let post = '';
  let otherPost = '';
  let foreignResponse = '';
  const responses: string[] = [];

  beforeAll(async () => {
    post = await seedPost('CS-post', firstPhase.id);
    otherPost = await seedPost('CS-other', firstPhase.id);
    for (const name of ['CS-1', 'CS-2', 'CS-3']) {
      responses.push(await seedResponse(post, name));
    }
    foreignResponse = await seedResponse(otherPost, 'CS-foreign');
  });

  test('CS-1 the Space admin reverses the responses and the stored order follows', async () => {
    const before = await responseOrder(post);
    expect([...before].sort()).toEqual([...responses].sort());
    const reversed = [...before].reverse();

    const res = await reorderPosts(post, reversed, TestUser.SPACE_ADMIN);

    expect(res.error).toBeUndefined();
    expect(await responseOrder(post)).toEqual(reversed);
  });

  test("CS-2 a plain member, the responses' author, is refused with FORBIDDEN_POLICY, and the order is unchanged", async () => {
    const before = await responseOrder(post);
    expect(await responseOrder(post, TestUser.SPACE_MEMBER)).toEqual(before);

    const res = await reorderPosts(post, [...before].reverse(), TestUser.SPACE_MEMBER);

    expectRefused(res);
    expect(await responseOrder(post)).toEqual(before);
  });

  test("CS-3 a response id from another post is refused, and neither post's order changes", async () => {
    const before = await responseOrder(post);
    const otherBefore = await responseOrder(otherPost);

    // The foreign id comes last, so a server that renumbered the valid ids before refusing would show as a changed order.
    const res = await reorderPosts(post, [...[...before].reverse(), foreignResponse], TestUser.SPACE_ADMIN);

    expect(res.error, 'the foreign id is refused').toBeDefined();
    expect(await responseOrder(post)).toEqual(before);
    expect(await responseOrder(otherPost)).toEqual(otherBefore);
  });
});
