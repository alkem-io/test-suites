/**
 * EXP-1 (W2 journey 6, callout-placement-test-plan.md › Charters): does a
 * response moved into a DRAFT post keep the SOURCE post's authorization?
 *
 * Premise, read at server develop e120d25a1:
 * - A draft post's policy strips READ from its parent and grants it back only
 *   to admins, support and the post's creator
 *   (callout.service.authorization.ts › getParentAuthorizationPolicyForCalloutVisibility);
 *   its responses inherit that policy when it is computed.
 * - The move path re-parents the response and saves it, with no policy reset
 *   (callout.contribution.move.service.ts › moveContributionToCallout).
 * - `lookup.contribution` and `lookup.post` check READ on the response's and
 *   the post's OWN policy (lookup.resolver.fields.ts › contribution / post).
 *   The url resolver first checks READ on the post that holds the response
 *   (url.resolver.service.ts), so the url route is guarded by the new parent.
 *
 * Producer: a plain member who had the response's id (or post id) while it was
 * published — it is in every response list and activity entry they could read.
 *
 * Finding (2026-11-12, local stack, server develop e120d25a1): the premise
 * holds. After the move the member still holds READ + CONTRIBUTE on the
 * response and on its post and reads both by id (EXP1-3, EXP1-4: skipped on
 * test-suites#724 until the defect is fixed). The url routes are guarded
 * (EXP1-1, EXP1-2) and the visibility path does reset the policy (EXP1-C), so
 * those run live as regression guards.
 *
 * Phoenix: a response is a post under a post (one id for the legacy contribution and its post), the move is
 * `movePost(id, { parent })`, the url route is `resolve(url)` (state READABLE / FORBIDDEN / NOT_FOUND …), a
 * draft is the post's DRAFT status and a hidden post reads as null (FC-D36). EXP1-3/EXP1-4 are re-asserted on
 * Phoenix (the defect was legacy's).
 *
 * Data: one L0 Space. The global admin creates the posts (so the draft's
 * creator grant does not reach a persona), `space.admin` writes the responses
 * and moves them, and `space.member` is the plain-member reader who is not the
 * author.
 */

import { movePost, readPost, resolveUrl, TestUser, UniqueIDGenerator, PostKind } from '@alkemio/tests-lib';
import { TestScenarioConfig, TestScenarioFactory, OrganizationWithSpaceModel } from '@alkemio/tests-lib/legacy/scenario';
import { createCallout, createResponse, must, responsesOf, unpublish } from '../phoenix-posts.helpers';

const uniqueId = UniqueIDGenerator.getID();
let baseScenario: OrganizationWithSpaceModel | undefined;
let spaceId = '';

const scenarioConfig: TestScenarioConfig = {
  name: `moved-response-draft-${uniqueId}`,
  space: {
    collaboration: { addTutorialCallouts: false },
    community: {
      admins: [TestUser.SPACE_ADMIN],
      members: [TestUser.SPACE_ADMIN, TestUser.SPACE_MEMBER],
    },
  },
};

const seedPost = async (name: string, publish: boolean): Promise<string> =>
  (
    await createCallout(
      spaceId,
      { displayName: `${name} ${uniqueId}`, description: 'EXP-1', responseKind: PostKind.TEXT, publish },
      TestUser.GLOBAL_ADMIN
    )
  ).id;

/** A post response written by the Space admin (legacy contribution and post share one id in Phoenix). */
const seedResponse = async (calloutID: string, name: string): Promise<{ contributionId: string; postId: string }> => {
  const created = await createResponse(
    calloutID,
    { displayName: `${name} ${uniqueId}`, description: 'r', notify: false },
    TestUser.SPACE_ADMIN
  );
  return { contributionId: created.id, postId: created.id };
};

/** The response's url, read as the global admin. */
const urlOf = async (id: string): Promise<string> => {
  const url = must(await readPost(id, TestUser.GLOBAL_ADMIN), `url of ${id}`).post?.url;
  if (!url) throw new Error(`url of ${id}: none`);
  return url;
};

const readAs = async (id: string, actor: TestUser) => (await readPost(id, actor)).data?.post ?? null;

beforeAll(async () => {
  baseScenario = await TestScenarioFactory.createBaseScenario(scenarioConfig);
  spaceId = baseScenario.space.id;
});

afterAll(async () => {
  if (baseScenario) await TestScenarioFactory.cleanUpBaseScenario(baseScenario);
});

describe('EXP-1 a response moved into a draft post', () => {
  let source = '';
  let draft = '';
  let moved = { contributionId: '', postId: '' };
  let oldUrl = '';
  let newUrl = '';

  beforeAll(async () => {
    source = await seedPost('EXP1-source', true);
    draft = await seedPost('EXP1-draft', false);
    moved = await seedResponse(source, 'EXP1-moved');
    oldUrl = await urlOf(moved.contributionId);

    // Precondition: the member reads the response while its post is published.
    expect((await readAs(moved.contributionId, TestUser.SPACE_MEMBER))?.id).toBe(moved.contributionId);
    // Precondition: the member cannot read the draft post itself (null, FC-D36).
    expect(await readAs(draft, TestUser.SPACE_MEMBER)).toBeNull();

    must(await movePost(moved.contributionId, { parent: draft }, TestUser.SPACE_ADMIN), 'move');
    newUrl = await urlOf(moved.contributionId);
  });

  test('EXP1-0 the move happened: the response is in the draft post and not in the source', async () => {
    expect((await responsesOf(draft, TestUser.GLOBAL_ADMIN)).map(c => c.id)).toEqual([moved.contributionId]);
    expect((await responsesOf(source, TestUser.GLOBAL_ADMIN)).map(c => c.id)).not.toContain(moved.contributionId);
    expect(newUrl).not.toBe(oldUrl);
  });

  test('EXP1-1 the new url is refused to the member (the draft post guards the route)', async () => {
    const res = must(await resolveUrl(newUrl, TestUser.SPACE_MEMBER), 'resolve new url').resolve;
    expect(res.state).not.toBe('READABLE');
    expect(res.node?.id ?? null).not.toBe(moved.contributionId);
  });

  test('EXP1-2 the old url no longer reaches the response for the member', async () => {
    const res = must(await resolveUrl(oldUrl, TestUser.SPACE_MEMBER), 'resolve old url').resolve;
    expect(res.node?.id ?? null).not.toBe(moved.contributionId);
  });

  test('EXP1-3 the member cannot look the moved response up by its id (alkem-io/test-suites#724)', async () => {
    expect(await readAs(moved.contributionId, TestUser.SPACE_MEMBER)).toBeNull();
  });

  test("EXP1-4 the member cannot look the moved response's post up by its id (alkem-io/test-suites#724)", async () => {
    expect(await readAs(moved.postId, TestUser.SPACE_MEMBER)).toBeNull();
  });
});

describe('EXP-1 control: a published post set to draft hides its responses', () => {
  let post = '';
  let response = { contributionId: '', postId: '' };

  beforeAll(async () => {
    post = await seedPost('EXP1-control', true);
    response = await seedResponse(post, 'EXP1-control');
    expect((await readAs(response.contributionId, TestUser.SPACE_MEMBER))?.id).toBe(response.contributionId);
    must(await unpublish(post, TestUser.GLOBAL_ADMIN), 'unpublish');
  });

  test('EXP1-C the member is refused the response and its post by id once the post is a draft', async () => {
    expect(await readAs(response.contributionId, TestUser.SPACE_MEMBER)).toBeNull();
    expect(await readAs(post, TestUser.SPACE_MEMBER)).toBeNull();
  });
});
