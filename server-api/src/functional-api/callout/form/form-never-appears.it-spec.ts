import { createPost, delay, PostKind, readSpaceActivity, TestUser, TestUserManager, UniqueIDGenerator } from '@alkemio/tests-lib';
import { plainUser } from '../../_support/platform-users';
import { newSpace, seat } from '../../journey/conversion/move.support';
import { createCallout, must } from '../phoenix-posts.helpers';
import { openLive, RESPONSE_CREATED } from './live-updates.support';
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

const ADMIN = TestUser.GLOBAL_ADMIN;
const uid = (prefix: string) => `${prefix}${UniqueIDGenerator.getID()}`.toLowerCase();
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
  // PHOENIX GAP (model), seen 2026-12-08 on develop 78226a9: a Form response is a child post of the Form post,
  // listed by Post.responses and counted by Post.responseCount exactly like a contribution (responseCount 1 after
  // one submission); there is no separate contribution list/count to keep it out of.
  // Re-checked 2026-12-14 on develop 3f4861a: still so — Post.responseCount of a Form went 0 -> 1 on one submission.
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
  // Legacy: `calloutPostCreated` fired for a POST contribution and the subscription was refused for a Form callout.
  // Phoenix (re-checked 2026-12-08 on develop 78226a9) serves live updates: `responseCreated(post)` pushes each new
  // response of a post to a subscriber who may read it ("a denied or empty read pushes nothing", WP-LIVE1). The rule
  // kept is the one that matters: a response to an admins-only Form never travels to another member's subscription.
  // Subscribing to a Form is not refused — its author and the admins receive their own read of the response.
  test('a live subscription delivers the POST contribution and never carries a Form response to another member (legacy: calloutPostCreated)', async () => {
    const space = await newSpace({ account: (await TestUserManager.user(ADMIN)).accountId }, 'PUBLIC');
    const [submitter, bystander] = await Promise.all([plainUser('form-live-submitter'), plainUser('form-live-bystander')]);
    await seat(submitter, [space]);
    await seat(bystander, [space]);
    const liveForm = await createFormCallout(space.id, {
      displayName: uniqueFormName('live'),
      settings: { visibility: CalloutFormResponseVisibility.Admins },
    });
    const collection = await createCallout(space.id, { displayName: uid('live-posts-'), kind: PostKind.TEXT, responseKind: PostKind.TEXT }, ADMIN);
    const contribute = async (name: string) =>
      must(await createPost({ parent: collection.id, displayName: name, publish: true }, submitter.actor), name).createPost.node.id;

    // The Form subscription is registered before the POST one on each socket, so once the POST one delivers, the
    // Form one is listening too.
    const subscriptions = [
      { name: 'form', query: RESPONSE_CREATED, variables: { post: liveForm.formId } },
      { name: 'posts', query: RESPONSE_CREATED, variables: { post: collection.id } },
    ];
    const bystanderLive = await openLive(bystander.actor, subscriptions);
    const adminLive = await openLive(ADMIN, subscriptions);
    try {
      // Both sockets are listening: a warm-up contribution reaches each of them.
      await expect
        .poll(
          async () => {
            if (bystanderLive.received('posts').length && adminLive.received('posts').length) return true;
            await contribute(uid('live-warm-up-'));
            return false;
          },
          { timeout: 30_000, interval: 1_000 }
        )
        .toBe(true);

      const submitted = await submitFormResponse(
        liveForm.formId,
        answersFor(liveForm.questions, { 0: { text: MARKER } }),
        CalloutFormResponseVisibility.Admins,
        submitter.actor
      );
      const liveResponseId = submitted.data?.submitCalloutFormResponse.id;
      expect(liveResponseId, JSON.stringify(submitted.error)).toBeDefined();
      const contributionId = await contribute(MARKER);

      // Positive controls: the contribution (created after the response) reaches the bystander, and the response
      // reaches an admin on the Form's own channel.
      const ids = (pushes: any[]) => pushes.map(push => push.responseCreated.id);
      await expect.poll(() => ids(bystanderLive.received('posts')), { timeout: 20_000 }).toContain(contributionId);
      await expect.poll(() => ids(adminLive.received('form')), { timeout: 20_000 }).toEqual([liveResponseId]);
      // The bystander's Form subscription received nothing, and was not told why.
      expect(bystanderLive.received('form')).toEqual([]);
      expect(bystanderLive.refusals('form')).toEqual([]);
      expect(JSON.stringify(bystanderLive.received('posts'))).not.toContain(liveResponseId);
    } finally {
      bystanderLive.close();
      adminLive.close();
    }
  });
});

describe('Form response — unreachable from the schema', () => {
  // PHOENIX GAP (model), seen 2026-12-08 on develop 78226a9: the legacy types (LookupQueryResults
  // .calloutFormResponses, Callout, CalloutFraming, CalloutForm, CalloutPostCreated, …) do not exist; a response is a
  // Post reached through Post.responses, and Post.responseCount counts it
  // (phoenix/internal/adapter/graphql/schema/posts.graphql). Who may read a response is proven in
  // form-visibility-matrix.it-spec.ts, and what is pushed live in the subscriptions case above.
  // Re-checked 2026-12-14 on develop 3f4861a: still so — the schema has no Callout* type and no lookup root
  // (posts.graphql: Post.responseCount, FormContent.responseCount).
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
