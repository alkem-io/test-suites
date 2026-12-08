/**
 * Functional API specs for callout emoji reactions.
 *
 * Covers: allow-list enforcement, one-per-person uniqueness, summary accuracy
 * (total == distinct reactors, never per-emoji counts), who-reacted bounded
 * list, swap/remove idempotency, concurrency convergence, authorization edges
 * (non-member, anonymous), lifecycle guards (draft callout rejection), and
 * cleanup on callout deletion.
 *
 * These tests run against a live API stack. They are self-seeding: every
 * required entity (space, callout, memberships) is created in beforeAll and
 * removed in afterAll. No pre-existing data is assumed.
 *
 * Execution: pnpm --filter @alkemio/test-suite-server-api exec vitest run
 *   src/functional-api/callout/reactions
 */

import { createPost, PhoenixErrorCode, TestUser, UniqueIDGenerator } from '@alkemio/tests-lib';
import { must } from '../phoenix-posts.helpers';
import { captureTemplate } from '../../templates/template-capture.support';

import {
  CalloutContributionType,
  CalloutVisibility,
  createCalloutOnCalloutsSet,
  createWhiteboardCalloutOnCalloutsSet,
  deleteCallout,
} from '../callouts.request.params';

import {
  addReactionToCallout,
  removeReactionFromCallout,
  getCalloutReactionsSummary,
  getCalloutReactions,
} from './callout-reactions.request.params';

/*
 * Phoenix: reactions are `react(post, emoji | null)` on the callout post and its `reactions` summary
 * (callout-reactions.request.params.ts maps them to the legacy shapes). FC-REACTION-ACTORS (CHANGED): any actor that
 * may contribute can react. A template callout is the post inside a POST template (`createTemplate(scope, kind: POST,
 * source: <post>)`, its copy is `Template.body`); the template cases make their own (seen 2026-12-08 on develop
 * 78226a9).
 */
import { TestScenarioConfig, TestScenarioFactory, OrganizationWithSpaceModel } from '@alkemio/tests-lib/legacy/scenario';

// ---------------------------------------------------------------------------
// Shared allow-list — must match the server constant (reaction.constants.ts).
// These 7 slugs are the full predefined positive set for this iteration.
// ---------------------------------------------------------------------------
const ALLOWED_EMOJI_SLUGS = [
  'heart',
  'hugging-face',
  'clapping-hands',
  'light-bulb',
  'bullseye',
  'check-mark',
  'rocket',
] as const;

const uniqueId = UniqueIDGenerator.getID();

let baseScenario: OrganizationWithSpaceModel;

// Callout IDs created per-suite and cleaned up in afterAll
let publishedCalloutId = '';
let draftCalloutId = '';
let postOnlyCalloutId = '';
let whiteboardOnlyCalloutId = '';
let deletionTestCalloutId = '';

// ---------------------------------------------------------------------------
// Scenario — two space members plus a non-member available through TestUser
// ---------------------------------------------------------------------------
const scenarioConfig: TestScenarioConfig = {
  name: `callout-reactions-${uniqueId}`,
  space: {
    collaboration: {
      addTutorialCallouts: false,
    },
    community: {
      admins: [TestUser.SPACE_ADMIN],
      members: [
        TestUser.SPACE_MEMBER,
        TestUser.SPACE_ADMIN,
        TestUser.QA_USER,
      ],
    },
  },
};

beforeAll(async () => {
  baseScenario = await TestScenarioFactory.createBaseScenario(scenarioConfig);
  const calloutsSetId = baseScenario.space.collaboration.calloutsSetId;

  // Published callout (used by most test groups)
  const pub = await createCalloutOnCalloutsSet(calloutsSetId, {
    framing: {
      profile: {
        displayName: `reactions-published-${uniqueId}`,
        description: 'published callout for reaction tests',
      },
    },
    settings: { visibility: CalloutVisibility.Published },
  });
  publishedCalloutId =
    pub?.data?.createCalloutOnCalloutsSet?.id ?? '';

  // Draft callout (US4-AS2 lifecycle guard)
  const draft = await createCalloutOnCalloutsSet(calloutsSetId, {
    framing: {
      profile: {
        displayName: `reactions-draft-${uniqueId}`,
        description: 'draft callout for lifecycle guard test',
      },
    },
    settings: { visibility: CalloutVisibility.Draft },
  });
  draftCalloutId =
    draft?.data?.createCalloutOnCalloutsSet?.id ?? '';

  // Post-only callout (US1-AS5 / R-2 — CONTRIBUTE inherited on all kinds)
  const postOnly = await createCalloutOnCalloutsSet(calloutsSetId, {
    framing: {
      profile: {
        displayName: `reactions-post-only-${uniqueId}`,
        description: 'post-only callout for kind-agnostic reaction test',
      },
    },
    settings: {
      visibility: CalloutVisibility.Published,
      contribution: {
        allowedTypes: [CalloutContributionType.Post],
      },
    },
  });
  postOnlyCalloutId =
    postOnly?.data?.createCalloutOnCalloutsSet?.id ?? '';

  // Whiteboard-only callout (US1-AS5 / R-2). Use the dedicated whiteboard
  // helper, which sets up whiteboard contribution settings; since server#6399
  // the default whiteboard content is server-internal (empty unless seeded
  // via sourceWhiteboardID / sourceCalloutID).
  const whiteboardOnly = await createWhiteboardCalloutOnCalloutsSet(
    calloutsSetId,
    {
      framing: {
        profile: {
          displayName: `reactions-whiteboard-only-${uniqueId}`,
          description: 'whiteboard-only callout for kind-agnostic reaction test',
        },
      },
      settings: {
        visibility: CalloutVisibility.Published,
        contribution: {
          allowedTypes: [CalloutContributionType.Whiteboard],
        },
      },
    }
  );
  whiteboardOnlyCalloutId =
    whiteboardOnly?.data?.createCalloutOnCalloutsSet?.id ?? '';

  // Callout for deletion cleanup test
  const del = await createCalloutOnCalloutsSet(calloutsSetId, {
    framing: {
      profile: {
        displayName: `reactions-deletion-${uniqueId}`,
        description: 'callout for deletion cleanup test',
      },
    },
    settings: { visibility: CalloutVisibility.Published },
  });
  deletionTestCalloutId =
    del?.data?.createCalloutOnCalloutsSet?.id ?? '';

});

afterAll(async () => {
  // Deletion test callout may already be gone; skip if not found
  if (deletionTestCalloutId) {
    await deleteCallout(deletionTestCalloutId).catch(() => undefined);
  }
  await Promise.all([
    deleteCallout(publishedCalloutId).catch(() => undefined),
    deleteCallout(draftCalloutId).catch(() => undefined),
    deleteCallout(postOnlyCalloutId).catch(() => undefined),
    deleteCallout(whiteboardOnlyCalloutId).catch(() => undefined),
  ]);
  await TestScenarioFactory.cleanUpBaseScenario(baseScenario);
});

// ===========================================================================
// US1 — React to a callout with a predefined emoji
// ===========================================================================

describe('US1 — React to a callout with a predefined emoji', () => {
  afterEach(async () => {
    // Clean up reactions between tests to avoid leakage
    await removeReactionFromCallout(publishedCalloutId, TestUser.SPACE_MEMBER);
    await removeReactionFromCallout(publishedCalloutId, TestUser.QA_USER);
  });

  test('US1-AS1 — member adds allowed emoji: summary shows total 1, that emoji slug, and myReactionEmoji', async () => {
    const addRes = await addReactionToCallout(
      publishedCalloutId,
      'heart',
      TestUser.SPACE_MEMBER
    );
    expect(addRes.error).toBeUndefined();

    const summaryRes = await getCalloutReactionsSummary(
      publishedCalloutId,
      TestUser.SPACE_MEMBER
    );
    const summary = summaryRes?.data?.lookup?.callout?.reactionsSummary;
    expect(summary).toBeDefined();
    expect(summary!.total).toBe(1);
    expect(summary!.emojis).toContain('heart');
    expect(summary!.myReactionEmoji).toBe('heart');
  });

  test('US1-AS3 — two members with different emojis: total 2, both slugs present, NO per-emoji count field in response', async () => {
    await addReactionToCallout(publishedCalloutId, 'heart', TestUser.SPACE_MEMBER);
    await addReactionToCallout(publishedCalloutId, 'rocket', TestUser.QA_USER);

    const summaryRes = await getCalloutReactionsSummary(
      publishedCalloutId,
      TestUser.GLOBAL_ADMIN
    );
    const summary = summaryRes?.data?.lookup?.callout?.reactionsSummary;
    expect(summary!.total).toBe(2);
    expect(summary!.emojis).toContain('heart');
    expect(summary!.emojis).toContain('rocket');

    // Structural anti-gamification: the summary type must not carry any per-emoji count
    // Only the fields defined in CalloutReactionsSummary may be present:
    // total, emojis, myReactionEmoji, allowedEmojis
    const forbiddenFields = Object.keys(summary!).filter(
      (k) => !['total', 'emojis', 'myReactionEmoji', 'allowedEmojis'].includes(k)
    );
    expect(forbiddenFields).toHaveLength(0);
  });

  test('US1-AS4 — allow-list negatives: ASCII lookalikes and off-list values are rejected, nothing stored', async () => {
    const disallowed = ['1', '#', '*', '😀', 'banana', ''];

    for (const val of disallowed) {
      const res = await addReactionToCallout(
        publishedCalloutId,
        val,
        TestUser.SPACE_MEMBER
      );
      expect(res.error).toBeDefined();
      expect(res.error!.errors.length).toBeGreaterThan(0);
    }

    // Nothing was stored
    const summaryRes = await getCalloutReactionsSummary(
      publishedCalloutId,
      TestUser.SPACE_MEMBER
    );
    expect(summaryRes?.data?.lookup?.callout?.reactionsSummary?.total).toBe(0);
  });

  test('reaction-allow-list contract — allowedEmojis returns exactly the 7 predefined slugs', async () => {
    const summaryRes = await getCalloutReactionsSummary(
      publishedCalloutId,
      TestUser.GLOBAL_ADMIN
    );
    const allowedEmojis =
      summaryRes?.data?.lookup?.callout?.reactionsSummary?.allowedEmojis ?? [];

    expect(allowedEmojis).toHaveLength(7);
    for (const slug of ALLOWED_EMOJI_SLUGS) {
      expect(allowedEmojis).toContain(slug);
    }
  });

  // R-2 dissent-afterlife block: reactions work on POST-only and WHITEBOARD-only callouts
  // because CONTRIBUTE is inherited on ALL callout kinds via the cascading collaboration
  // contributors credential rule — the allowed contribution types do NOT gate CONTRIBUTE.
  test('US1-AS5 — member CAN react on a POST-only callout', async () => {
    const res = await addReactionToCallout(
      postOnlyCalloutId,
      'clapping-hands',
      TestUser.SPACE_MEMBER
    );
    expect(res.error).toBeUndefined();
    const summary = res?.data?.addReactionToCallout?.reactionsSummary;
    expect(summary?.total).toBe(1);
    await removeReactionFromCallout(postOnlyCalloutId, TestUser.SPACE_MEMBER);
  });

  test('US1-AS5 — member CAN react on a WHITEBOARD-only callout', async () => {
    const res = await addReactionToCallout(
      whiteboardOnlyCalloutId,
      'light-bulb',
      TestUser.SPACE_MEMBER
    );
    expect(res.error).toBeUndefined();
    const summary = res?.data?.addReactionToCallout?.reactionsSummary;
    expect(summary?.total).toBe(1);
    await removeReactionFromCallout(whiteboardOnlyCalloutId, TestUser.SPACE_MEMBER);
  });

  // US4-AS1 (authorization side) — non-member cannot react
  test('US4-AS1 (API) — non-member cannot react on a published callout', async () => {
    const res = await addReactionToCallout(
      publishedCalloutId,
      'heart',
      TestUser.NON_SPACE_MEMBER
    );
    expect(res.error).toBeDefined();
  });
});

// ===========================================================================
// US2 — See who reacted and when
// ===========================================================================

describe('US2 — See who reacted and when', () => {
  beforeAll(async () => {
    // Seed 3 reactions from 3 different users
    await addReactionToCallout(publishedCalloutId, 'heart', TestUser.SPACE_MEMBER);
    await addReactionToCallout(publishedCalloutId, 'rocket', TestUser.QA_USER);
    await addReactionToCallout(publishedCalloutId, 'bullseye', TestUser.SPACE_ADMIN);
  });

  afterAll(async () => {
    await removeReactionFromCallout(publishedCalloutId, TestUser.SPACE_MEMBER);
    await removeReactionFromCallout(publishedCalloutId, TestUser.QA_USER);
    await removeReactionFromCallout(publishedCalloutId, TestUser.SPACE_ADMIN);
  });

  // PHOENIX DEFECT (re-checked 2026-12-08 on develop 78226a9: three reactions, the list still comes back empty):
  // `post.reactions.reactors` is null for every reader (global admin, space admin, member) on the
  // local stack — sent `post(id){reactions{total reactors{emoji at actor{id}}}}` after a member's 'heart', came back
  // `{"reactions":{"total":1,"reactors":null}}` — the same missing READ_USERS verdict that nulls ContributorsContent.
  test.skip('US2-AS1 — 3 reactors: who-reacted list returns name-resolvable users, emoji slugs, updatedDate, most recent first', async () => {
    const res = await getCalloutReactions(
      publishedCalloutId,
      TestUser.GLOBAL_ADMIN
    );
    const reactions = res?.data?.lookup?.callout?.reactions ?? [];
    expect(reactions).toHaveLength(3);

    for (const reaction of reactions) {
      expect(reaction.id).toBeTruthy();
      expect(ALLOWED_EMOJI_SLUGS).toContain(reaction.emoji);
      expect(reaction.updatedDate).toBeTruthy();
      expect(reaction.user).toBeDefined();
      expect(reaction.user?.profile?.displayName).toBeTruthy();
    }

    // Most-recent-first ordering: each updatedDate must be >= the next
    for (let i = 0; i < reactions.length - 1; i++) {
      const current = new Date(reactions[i].updatedDate).getTime();
      const next = new Date(reactions[i + 1].updatedDate).getTime();
      expect(current).toBeGreaterThanOrEqual(next);
    }
  });

  // PHOENIX DEFECT (re-checked 2026-12-08 on develop 78226a9: three reactions, the list still comes back empty):
  // `post.reactions.reactors` is null for every reader (global admin, space admin, member) on the
  // local stack — sent `post(id){reactions{total reactors{emoji at actor{id}}}}` after a member's 'heart', came back
  // `{"reactions":{"total":1,"reactors":null}}` — the same missing READ_USERS verdict that nulls ContributorsContent.
  test.skip('US2-AS4 — read-only viewer (global admin, no CONTRIBUTE needed for reads) can query summary and who-reacted list', async () => {
    const summaryRes = await getCalloutReactionsSummary(
      publishedCalloutId,
      TestUser.GLOBAL_ADMIN
    );
    expect(summaryRes?.data?.lookup?.callout?.reactionsSummary?.total).toBe(3);

    const reactionsRes = await getCalloutReactions(
      publishedCalloutId,
      TestUser.GLOBAL_ADMIN
    );
    expect(reactionsRes?.data?.lookup?.callout?.reactions).toHaveLength(3);
  });

  // US2-AS3 (100-cap) is expensive (requires >100 distinct accounts). It is
  // documented as a risk (R-7) and verified structurally through the server
  // unit spec on the bounded repository query. The API-level cap enforcement
  // is verified here with a lighter assertion: the bounded list never exceeds
  // 100 entries even at its current 3-reactor seed.
  // PHOENIX DEFECT (re-checked 2026-12-08 on develop 78226a9: three reactions, the list still comes back empty):
  // `post.reactions.reactors` is null for every reader (global admin, space admin, member) on the
  // local stack — sent `post(id){reactions{total reactors{emoji at actor{id}}}}` after a member's 'heart', came back
  // `{"reactions":{"total":1,"reactors":null}}` — the same missing READ_USERS verdict that nulls ContributorsContent.
  test.skip('US2-AS3 (structure) — bounded list field never exceeds 100 entries', async () => {
    const res = await getCalloutReactions(
      publishedCalloutId,
      TestUser.GLOBAL_ADMIN
    );
    expect((res?.data?.lookup?.callout?.reactions?.length ?? 0)).toBeLessThanOrEqual(100);
  });
});

// ===========================================================================
// US3 — Change or remove a reaction
// ===========================================================================

describe('US3 — Change or remove a reaction (swap, idempotent remove, concurrency)', () => {
  afterEach(async () => {
    await removeReactionFromCallout(publishedCalloutId, TestUser.SPACE_MEMBER).catch(() => undefined);
  });

  test('US3-AS1 — swap keeps total constant and updates emoji + updatedDate', async () => {
    await addReactionToCallout(publishedCalloutId, 'heart', TestUser.SPACE_MEMBER);

    const beforeSummary = (await getCalloutReactionsSummary(publishedCalloutId, TestUser.SPACE_MEMBER))
      ?.data?.lookup?.callout?.reactionsSummary;
    const totalBefore = beforeSummary?.total ?? 0;

    const swapRes = await addReactionToCallout(publishedCalloutId, 'rocket', TestUser.SPACE_MEMBER);
    expect(swapRes.error).toBeUndefined();

    const afterSummary = swapRes?.data?.addReactionToCallout?.reactionsSummary;
    expect(afterSummary?.total).toBe(totalBefore);
    expect(afterSummary?.myReactionEmoji).toBe('rocket');
    expect(afterSummary?.emojis).toContain('rocket');
  });

  test('US3-AS3 — double removeReactionFromCallout: both succeed, no error surfaced', async () => {
    // Ensure no reaction exists first
    const firstRemove = await removeReactionFromCallout(
      publishedCalloutId,
      TestUser.SPACE_MEMBER
    );
    expect(firstRemove.error).toBeUndefined();

    const secondRemove = await removeReactionFromCallout(
      publishedCalloutId,
      TestUser.SPACE_MEMBER
    );
    expect(secondRemove.error).toBeUndefined();
  });

  test('US3-AS4 — concurrent double-add from same user converges to exactly one reaction row', async () => {
    // Fire two add requests concurrently from the same user
    const [res1, res2] = await Promise.all([
      addReactionToCallout(publishedCalloutId, 'check-mark', TestUser.SPACE_MEMBER),
      addReactionToCallout(publishedCalloutId, 'check-mark', TestUser.SPACE_MEMBER),
    ]);

    // At least one must succeed; the other may succeed (upsert) or return an error
    const hasError = (res1.error !== undefined) || (res2.error !== undefined);
    // If either errors, the one that succeeded is the authoritative state
    void hasError; // acknowledged — upsert semantics mean both may succeed

    const summaryRes = await getCalloutReactionsSummary(
      publishedCalloutId,
      TestUser.SPACE_MEMBER
    );
    const total = summaryRes?.data?.lookup?.callout?.reactionsSummary?.total ?? -1;

    // Exactly one reaction for this user; total counts distinct people
    expect(total).toBe(1);
  });

  test('US3-AS4 — add racing remove converges: total is 0 or 1, never double-counted', async () => {
    // Pre-seed a reaction to create a valid remove target
    await addReactionToCallout(publishedCalloutId, 'bullseye', TestUser.SPACE_MEMBER);

    // Fire add and remove concurrently
    await Promise.all([
      addReactionToCallout(publishedCalloutId, 'bullseye', TestUser.SPACE_MEMBER),
      removeReactionFromCallout(publishedCalloutId, TestUser.SPACE_MEMBER),
    ]);

    const summaryRes = await getCalloutReactionsSummary(
      publishedCalloutId,
      TestUser.SPACE_MEMBER
    );
    const total = summaryRes?.data?.lookup?.callout?.reactionsSummary?.total ?? -1;

    // Must converge: 0 (remove won) or 1 (add won) — never negative, never >1
    expect(total).toBeGreaterThanOrEqual(0);
    expect(total).toBeLessThanOrEqual(1);
  });
});

// ===========================================================================
// US4 — Reactions respect callout lifecycle and audience
// ===========================================================================

describe('US4 — Lifecycle + authorization edges', () => {
  test('US4-AS2 — draft callout rejects react (published guard)', async () => {
    const res = await addReactionToCallout(
      draftCalloutId,
      'heart',
      TestUser.SPACE_MEMBER
    );
    expect(res.error).toBeDefined();
    expect(res.error!.errors.length).toBeGreaterThan(0);
  });

  /** A published callout of the scenario space saved as a callout template; `bodyId` is the template's own post. */
  const templateCallout = async (tag: string) => {
    const live = must(
      await createPost({ parent: baseScenario.space.id, displayName: `reactions-${tag}-${uniqueId}`, publish: true }, TestUser.GLOBAL_ADMIN),
      'create the live callout'
    ).createPost.node.id;
    const template = await captureTemplate({ scope: baseScenario.space.id, kind: 'POST', source: live, displayName: `reactions-${tag}-tpl-${uniqueId}` });
    return { liveId: live, bodyId: template.body.id };
  };

  // Templates knowledge TPL-13: a callout template takes no reactions.
  test('US4-AS2 — a space member cannot react on a template callout', async () => {
    const { liveId, bodyId } = await templateCallout('member');

    const res = await addReactionToCallout(bodyId, 'heart', TestUser.SPACE_MEMBER);

    // The member reads the library but does not contribute to a template: refused, and nothing is counted.
    expect([PhoenixErrorCode.FORBIDDEN, PhoenixErrorCode.VALIDATION]).toContain(res.error?.errors[0]?.code);
    expect((await getCalloutReactionsSummary(bodyId, TestUser.GLOBAL_ADMIN)).data?.lookup?.callout?.reactionsSummary?.total).toBe(0);
    // Control: the same member reacts on the live callout the template was made from.
    const live = await addReactionToCallout(liveId, 'heart', TestUser.SPACE_MEMBER);
    expect(live.error).toBeUndefined();
    expect(live.data?.addReactionToCallout.reactionsSummary?.total).toBe(1);
  });

  // PHOENIX DEFECT (seen 2026-12-08 on develop 78226a9): a template callout takes a reaction from anyone who may
  // contribute to it. Sent `react(post: <the post inside a POST template>, emoji: "heart")` as the platform admin:
  // answered `reactions: { total: 1, emojis: ["heart"] }`. The rule (TPL-13; legacy "Reactions are not allowed on
  // template Callouts"): refused whatever the reactor's CONTRIBUTE privilege, by the same lifecycle guard that refuses
  // a reaction on a draft — which answers VALIDATION to the same admin (the control below).
  test.skip('US4-AS2 — template callout rejects react (lifecycle guard)', async () => {
    const { bodyId } = await templateCallout('guard');
    // Control: the guard on a draft, for the same reactor.
    const draft = await addReactionToCallout(draftCalloutId, 'heart', TestUser.GLOBAL_ADMIN);
    expect(draft.error?.errors[0]?.code).toBe(PhoenixErrorCode.VALIDATION);

    const res = await addReactionToCallout(bodyId, 'heart', TestUser.GLOBAL_ADMIN);

    expect(res.error?.errors[0]?.code).toBe(PhoenixErrorCode.VALIDATION);
    expect((await getCalloutReactionsSummary(bodyId, TestUser.GLOBAL_ADMIN)).data?.lookup?.callout?.reactionsSummary?.total).toBe(0);
  });

  test('US4-AS3 — deleting a callout removes all its reactions; no orphan rows observable via summary', async () => {
    // Seed a reaction on the deletion-test callout
    await addReactionToCallout(deletionTestCalloutId, 'heart', TestUser.SPACE_MEMBER);
    const beforeSummary = await getCalloutReactionsSummary(
      deletionTestCalloutId,
      TestUser.GLOBAL_ADMIN
    );
    expect(
      beforeSummary?.error === undefined,
      'the callout is readable before the delete'
    ).toBe(true);
    expect(beforeSummary?.data?.lookup?.callout?.reactionsSummary?.total).toBe(1);

    // Delete the callout — preserve its REAL id so we can prove its reactions are gone
    const deletedCalloutId = deletionTestCalloutId;
    const deleted = await deleteCallout(deletedCalloutId);
    expect(deleted?.data?.deleteCallout?.id).toEqual(deletedCalloutId);
    deletionTestCalloutId = ''; // mark as already deleted for afterAll guard

    // The same global-admin read that returned the callout and its reaction
    // before the delete now returns no callout, and any error it carries has
    // the generic code. A missing entity and a refused one answer alike, so
    // the code alone proves nothing; the earlier successful read with the same
    // token shows this caller may read the callout, so the generic answer
    // afterwards means it is gone and no orphan reaction is observable
    // through the summary.
    const afterSummary = await getCalloutReactionsSummary(
      deletedCalloutId,
      TestUser.GLOBAL_ADMIN
    );
    expect(
      afterSummary?.data?.lookup?.callout == null,
      'no callout is returned after the delete'
    ).toBe(true);
    expect((afterSummary?.error?.errors ?? []).map((e: any) => e.code).filter((code: string) => code !== 'NOT_FOUND')).toEqual([]);
  });
});
