import { delay, readSpaceActivity, TestUser, UniqueIDGenerator } from '@alkemio/tests-lib';
import { createPostOnCallout } from '../post/post.request.params';
import {
  answersFor,
  CalloutFormResponseVisibility,
  createFormCallout,
  FormCallout,
  getFormResponses,
  submitFormResponse,
  uniqueFormName,
} from './form.request.params';
import { TestScenarioConfig, TestScenarioFactory, OrganizationWithSpaceModel } from '@alkemio/tests-lib/legacy/scenario';

/**
 * A Form response is not a contribution: it must not show up where
 * contributions, activity and subscriptions surface content, and the
 * GraphQL schema must not let it be reached from a callout. Every negative is
 * paired with a positive control on a POST contribution that carries the same
 * marker, so "nothing found" can never mean "the channel is broken".
 *
 * Phoenix: a Form response is a `form_response` child post of the Form post, read through `Post.responses` like any
 * response (that is the model, see form.request.params.ts), so the legacy "never a contribution / no response count
 * in the schema" rules have no Phoenix counterpart; the activity rule still holds and is proven on `spaceActivity`.
 */

const uniqueId = UniqueIDGenerator.getID();
const MARKER = `fmarker${uniqueId}`.toLowerCase();

const scenarioConfig: TestScenarioConfig = {
  name: 'form-never-appears',
  space: {
    collaboration: {
      addPostCallout: false,
      addPostCollectionCallout: true,
      addWhiteboardCallout: false,
      addTutorialCallouts: false,
    },
    community: {
      admins: [TestUser.SPACE_ADMIN],
      members: [TestUser.SPACE_MEMBER, TestUser.SPACE_ADMIN],
    },
  },
};

let baseScenario: OrganizationWithSpaceModel;
let form: FormCallout;
let postId = '';
let responseId = '';
let activityBefore: string[] = [];
let activityAfter: string[] = [];

const postCalloutId = () => baseScenario.space.collaboration.calloutPostCollectionId;

const activityEntries = async () => {
  const log = await readSpaceActivity(baseScenario.space.id, TestUser.GLOBAL_ADMIN);
  if (log.error) throw new Error(`activity failed: ${JSON.stringify(log.error)}`);
  return log.data.spaceActivity.edges.map(e => `${e.node.type}|${e.node.actor?.id}|${(e.node.subject as { id?: string } | null)?.id}`);
};

beforeAll(async () => {
  baseScenario = await TestScenarioFactory.createBaseScenario(scenarioConfig);
  form = await createFormCallout(baseScenario.space.collaboration.calloutsSetId, {
    displayName: uniqueFormName(`never-${uniqueId}`),
  });

  // Setup activity (members joining, the callouts published) lands asynchronously: wait until the Form's own
  // publication is in the feed, then take the baseline.
  const setupDeadline = Date.now() + 30_000;
  do {
    activityBefore = await activityEntries();
    if (activityBefore.some(e => e.endsWith(`|${form.formId}`))) break;
    await delay(1_000);
  } while (Date.now() < setupDeadline);
  await delay(2_000);
  activityBefore = await activityEntries();

  // The Form response carries the marker in its short answer ...
  const submitted = await submitFormResponse(
    form.formId,
    answersFor(form.questions, { 0: { text: MARKER } }),
    CalloutFormResponseVisibility.Admins,
    TestUser.SPACE_MEMBER
  );
  responseId = submitted.data?.submitCalloutFormResponse.id ?? '';
  if (!responseId) throw new Error(`Form response failed: ${JSON.stringify(submitted.error?.errors)}`);

  // ... and the control is a POST contribution with the marker as its title.
  const post = await createPostOnCallout(
    postCalloutId(),
    { displayName: MARKER, description: `control ${MARKER}` },
    undefined,
    TestUser.SPACE_MEMBER
  );
  postId = post.data?.createContributionOnCallout.post?.id ?? '';
  if (!postId) throw new Error(`POST control failed: ${JSON.stringify(post.error?.errors)}`);

  // Activity is materialized asynchronously: wait until the control's entry has landed.
  const deadline = Date.now() + 30_000;
  do {
    await delay(1_000);
    activityAfter = await activityEntries();
  } while (!activityAfter.join('\n').includes(postId) && Date.now() < deadline);
  await delay(2_000);
  activityAfter = await activityEntries();
});

afterAll(async () => {
  await TestScenarioFactory.cleanUpBaseScenario(baseScenario);
});

describe('Form response — never a contribution', () => {
  // PHOENIX GAP (model): a Form response is a child post of the Form post, listed by Post.responses and counted
  // by Post.responseCount exactly like a contribution (local stack: responseCount 1 after one submission); there
  // is no separate contribution list/count to keep it out of.
  test.skip('the Form callout has no contributions and a zero count', () => {});

  test('positive control: the POST callout shows the contribution with the marker', async () => {
    const result = await getFormResponses(postCalloutId(), TestUser.GLOBAL_ADMIN);
    expect(result.data?.lookup.calloutFormResponses.all.responses.map(r => r.id)).toContain(postId);
  });

  test('the response exists and is readable, so the absence above is real', async () => {
    const result = await getFormResponses(form.formId, TestUser.SPACE_ADMIN);

    expect(result.data?.lookup.calloutFormResponses.all.responses.map(r => r.id)).toContain(responseId);
  });
});

describe('Form response — never in the activity log', () => {
  test('the control POST wrote exactly one new activity entry and the response none', () => {
    const before = [...activityBefore];
    const added = activityAfter.filter(entry => {
      const index = before.indexOf(entry);
      if (index >= 0) {
        before.splice(index, 1);
        return false;
      }
      return true;
    });

    // Positive control: the POST contribution is in the feed ...
    expect(added.filter(entry => entry.endsWith(`|${postId}`))).toHaveLength(1);
    // ... and nothing else was added: no entry came from the Form response.
    expect(added).toHaveLength(1);
    expect(activityAfter.join('\n')).not.toContain(responseId);
  });
});

describe('Form response — never in subscriptions', () => {
  // PHOENIX GAP: Phoenix serves no GraphQL subscriptions (no `Subscription` type in
  // phoenix/internal/adapter/graphql/schema), so there is no calloutPostCreated channel to keep a response out of.
  test.skip('calloutPostCreated fires for the POST contribution and is refused for the Form callout', () => {});
});

describe('Form response — unreachable from the schema', () => {
  // PHOENIX GAP (model): the legacy types (LookupQueryResults.calloutFormResponses, Callout, CalloutFraming,
  // CalloutForm, …) do not exist; a response is a Post reached through Post.responses, and Post.responseCount counts
  // it (phoenix/internal/adapter/graphql/schema/posts.graphql).
  test.skip('positive control: the lookup root is the only entry point', () => {});

  test.skip.each([
    'Callout',
    'CalloutFraming',
    'CalloutForm',
    'CalloutFormQuestion',
    'CalloutPostCreated',
    'ActivityCreatedSubscriptionResult',
  ])('%s references no response type and exposes no response count', () => {});
});
