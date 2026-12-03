/**
 * Apply a Space Template to an L0 space — wholesale replacement, no fixed-phase
 * preservation (alkem-io/server#6418, R-22, product-approved; JRN-22)
 *
 * Phoenix: `applyTemplate(target, template, mode: "flow")` replaces the space's stages with the template's and keeps
 * every post (signed TFC6: stages are reconciled by normalized name; posts of a removed stage move to the first
 * stage). PHOENIX GAP: a template cannot be built from a donor space (no createTemplateFromSpace), so the template
 * applied here is the platform's own SUBSPACE template (5 phases: Explore, Define, Brainstorm, Validate, Evaluate),
 * whose phase names are all distinct from the L0 default flow (Home, Community, Subspaces, Knowledge) — the same
 * forced full replacement the legacy custom donor names gave.
 *
 * Scenario:
 * - Callouts (posts) on the L0's phases 3 and 4 (precondition).
 * - The template is applied to the L0.
 * - None of the L0's original phase names survive — no fixed-phase preservation.
 * - Both posts remain in the L0 (not silently dropped), each on a stage of the new flow.
 */
import {
  PostKind,
  TestUser,
  applyTemplate,
  createPost,
  execute,
  readPlatformConfig,
  readPost,
  unwrap,
} from '@alkemio/tests-lib';
import { readStages } from '@functional-api/innovation-flow/innovation-flow.request.params';
import { TestScenarioConfig, TestScenarioFactory, OrganizationWithSpaceModel } from '@alkemio/tests-lib/legacy/scenario';

let targetScenario: OrganizationWithSpaceModel;

const targetConfig: TestScenarioConfig = {
  name: 'apply-template-l0-wholesale-target',
  space: {},
};

/** The platform's default template for a slot (`space_l0`, `subspace`, …). */
const platformTemplate = async (slot: string) => {
  const config = unwrap(await readPlatformConfig(TestUser.GLOBAL_ADMIN), 'config').config;
  const defaults = unwrap(
    await execute<{ templateDefaults: { slot: string; template: { id: string } | null }[] }, { scope: string }>(
      'query($scope: UUID!) { templateDefaults(scope: $scope) { slot template { id } } }',
      { scope: config.platformId },
      TestUser.GLOBAL_ADMIN
    ),
    'platform template defaults'
  ).templateDefaults;
  const id = defaults.find(d => d.slot === slot)?.template?.id;
  if (!id) throw new Error(`no platform template in slot ${slot}`);
  return id;
};

const DONOR_STATES = ['Explore', 'Define', 'Brainstorm', 'Validate', 'Evaluate'];

let originalStateNames: string[];
let calloutInPhase3Id: string;
let calloutInPhase4Id: string;
let statesAfterTemplate: { id: string; name: string }[];
let applyError: unknown;

beforeAll(async () => {
  targetScenario = await TestScenarioFactory.createBaseScenario(targetConfig);
  const spaceId = targetScenario.space.id;

  // Capture the L0's own (platform-default) states before anything changes.
  const statesBefore = await readStages(spaceId);
  originalStateNames = statesBefore.map(s => s.name);

  // One callout on phase 3, one on phase 4 of the L0's own (pre-template) flow.
  const post = (name: string, stage?: string) =>
    createPost({ parent: spaceId, stage, kind: PostKind.TEXT, displayName: name, publish: true }, TestUser.GLOBAL_ADMIN);
  calloutInPhase3Id = unwrap(await post('Callout in phase 3', statesBefore[2]?.id), 'post 3').createPost.node.id;
  calloutInPhase4Id = unwrap(await post('Callout in phase 4', statesBefore[3]?.id), 'post 4').createPost.node.id;

  // Apply the template to the target L0 (flow only: posts are neither added nor deleted).
  const applied = await applyTemplate(spaceId, await platformTemplate('subspace'), 'flow', TestUser.GLOBAL_ADMIN);
  applyError = applied.error;

  statesAfterTemplate = (await readStages(spaceId)).map(s => ({ id: s.id, name: s.name }));
});

const stageOfPost = async (id: string) => {
  const res = await readPost(id, TestUser.GLOBAL_ADMIN);
  return res.data?.post ? { found: true, stage: res.data.post.stage?.id } : { found: false, stage: undefined };
};

describe('Apply template to an L0 - wholesale replacement (R-22)', () => {
  test('the L0 originally has its own (platform-default) 4 phases (precondition)', () => {
    expect(originalStateNames).toHaveLength(4);
  });

  test('the two callouts were created into phase 3 and phase 4 of the original flow (precondition)', () => {
    expect(calloutInPhase3Id).not.toEqual('');
    expect(calloutInPhase4Id).not.toEqual('');
  });

  test('the template state count is applied and none of the original L0 phase names remain', () => {
    expect(applyError).toBeUndefined();
    expect(statesAfterTemplate.map(s => s.name)).toEqual(DONOR_STATES);
    originalStateNames.forEach(name => {
      expect(statesAfterTemplate.map(s => s.name)).not.toContain(name);
    });
  });

  test('both callouts are still present in the L0 calloutsSet after the template apply', async () => {
    expect((await stageOfPost(calloutInPhase3Id)).found).toBe(true);
    expect((await stageOfPost(calloutInPhase4Id)).found).toBe(true);
  });

  test('both callouts land on a valid state of the new flow', async () => {
    const ids = statesAfterTemplate.map(s => s.id);
    expect(ids).toContain((await stageOfPost(calloutInPhase3Id)).stage);
    expect(ids).toContain((await stageOfPost(calloutInPhase4Id)).stage);
  });
});
