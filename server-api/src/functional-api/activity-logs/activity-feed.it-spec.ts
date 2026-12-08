/**
 * Platform-level activity feed (plan: ./activity-logs-test-plan.md).
 *
 * Phoenix serves ONE feed: `activity(space, mine, roles, types, excludeTypes, first, after)` (schema
 * notifications.graphql). It replaces legacy `activityFeed` (paginated) and `activityFeedGrouped`.
 * - server#6640 rule (ACT-50/51): a caller who can read no space gets nothing; a space filter naming only spaces the
 *   caller does not hold gives nothing. Ported onto `activity`.
 * - server#6561 rule (ACT-53..57): `mine` is ported (legacy `myActivity`). PHOENIX GAP (seen 2026-12-08 on develop
 *   78226a9): there is no `excludeMyActivity` argument and no grouped feed in Phoenix's schema — `activity` takes only
 *   space, mine, roles, types, excludeTypes, first, after (notifications.graphql:9), and a request that names
 *   `excludeMyActivity` or `activityFeedGrouped` is refused as an invalid document (HTTP 422, VALIDATION). Those four
 *   cases are skipped; their bodies send the argument as the rule names it and run once it is served.
 */
import { randomUUID } from 'node:crypto';
import {
  createPost,
  execute,
  PostKind,
  registerTestUser,
  TestScenarioFactory,
  TestUser,
  TestUserManager,
  unwrap,
  UniqueIDGenerator,
  Audience,
  type ScenarioSpace,
  type TestUserAccount,
} from '@alkemio/tests-lib';
import { vi } from 'vitest';
import { ActivityType, getActivityFeed, type ActivityEntry } from './activity-log-params';

/** Publishes a callout and adds a response as GLOBAL_ADMIN: visible callout-published and post-created entries. */
const seedCalloutActivity = async (space: ScenarioSpace, name: string, responders: TestUser[] = [TestUser.GLOBAL_ADMIN]) => {
  const callout = unwrap(
    await createPost(
      { parent: space.id, stage: space.stages[0]?.id, displayName: name, publish: true, responseKind: PostKind.TEXT },
      TestUser.GLOBAL_ADMIN
    ),
    `callout ${name}`
  ).createPost.node;
  const responses: string[] = [];
  for (const [i, who] of responders.entries()) {
    responses.push(
      unwrap(await createPost({ parent: callout.id, displayName: `${name} post ${i + 1}` }, who), `response ${i + 1}`).createPost
        .node.id
    );
  }
  return { calloutId: callout.id, responses };
};

const about = (id: string) => (e: ActivityEntry) => e.payload?.post_id === id;

// ---------------------------------------------------------------------------------------------
// server#6640 — empty authorization scope
// ---------------------------------------------------------------------------------------------
describe('activityFeedGrouped — empty authorization scope (server#6640)', () => {
  const seedName = `afg-seed-${UniqueIDGenerator.getID()}`;
  let space: ScenarioSpace;
  let outsider: TestUserAccount;
  let calloutId = '';

  const memberSeesSeed = async () =>
    (await getActivityFeed({ space: space.id }, TestUser.SPACE_MEMBER)).entries.some(about(calloutId));

  beforeAll(async () => {
    const scenario = await TestScenarioFactory.createBaseScenario({
      name: 'activity-feed-grouped',
      space: { audience: Audience.Restricted, community: { members: [TestUser.SPACE_MEMBER], admins: [] } },
    });
    space = scenario.space!;
    outsider = await registerTestUser({ prefix: 'afg' });
    calloutId = (await seedCalloutActivity(space, seedName)).calloutId;
    await vi.waitFor(async () => expect(await memberSeesSeed()).toBe(true), { timeout: 15_000, interval: 1_000 });
  });

  test('AF-01 — a user with no space memberships gets no grouped activity, even though private activity exists', async () => {
    expect(await memberSeesSeed(), 'control: the member sees the seeded activity').toBe(true);
    const negative = await getActivityFeed({}, { session: outsider.session });
    expect(negative.error).toBeUndefined();
    // A brand-new user's feed may only hold their own (sign-up) rows, never a space's.
    expect(negative.entries.filter(e => e.space !== null)).toEqual([]);
  });

  test('AF-02 — a member whose spaceIds filter excludes every space they hold gets no grouped activity', async () => {
    expect(await memberSeesSeed(), 'control').toBe(true);
    const negative = await getActivityFeed({ space: randomUUID() }, TestUser.SPACE_MEMBER);
    expect(negative.entries).toEqual([]);
  });

  test('AF-15 — the paginated feed is empty for a user who can read no collaboration', async () => {
    expect(await memberSeesSeed(), 'control').toBe(true);
    const negative = await getActivityFeed({ space: space.id, first: 25 }, { session: outsider.session });
    expect(negative.entries).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------
// server#6561 — excludeMyActivity
// ---------------------------------------------------------------------------------------------
describe('activityFeed — excludeMyActivity (server#6561)', () => {
  const tag = `afx-${UniqueIDGenerator.getID()}`;
  let space: ScenarioSpace;
  let callerId = '';
  let seeded: { calloutId: string; responses: string[] };
  const caller = TestUser.SPACE_ADMIN;
  const authoredByCaller = (e: ActivityEntry) => e.actor?.id === callerId;
  const ids = (entries: ActivityEntry[]) => entries.map(e => e.id);
  const ours = (entries: ActivityEntry[]) => entries.filter(e => seeded.responses.includes(e.payload?.post_id));

  /** The feed with the legacy `excludeMyActivity` switch, which Phoenix's `activity` does not have (PHOENIX GAP). */
  type FeedPage = { entries: ActivityEntry[]; total: number | null; hasNextPage: boolean; endCursor: string | null; error?: unknown };
  const feedExcluding = async (variables: { excludeMyActivity?: boolean; mine?: boolean; first?: number; after?: string | null }): Promise<FeedPage> => {
    const res = await execute<any, any>(
      `query ActivityExcludingMine($space: UUID, $mine: Boolean, $excludeMyActivity: Boolean, $first: Int, $after: String) {
        activity(space: $space, mine: $mine, excludeMyActivity: $excludeMyActivity, first: $first, after: $after) {
          totalCount
          pageInfo { hasNextPage endCursor }
          edges { node { id type payload createdAt actor { id } subject { id } space { id } } }
        }
      }` as any,
      { space: space.id, ...variables },
      caller
    );
    const page = res.data?.activity;
    return {
      error: res.error,
      entries: (page?.edges ?? []).map((e: { node: ActivityEntry }) => e.node),
      total: page?.totalCount ?? null,
      hasNextPage: page?.pageInfo.hasNextPage ?? false,
      endCursor: page?.pageInfo.endCursor ?? null,
    };
  };

  beforeAll(async () => {
    const scenario = await TestScenarioFactory.createBaseScenario({
      name: 'activity-feed-exclude-mine',
      space: { community: { admins: [TestUser.SPACE_ADMIN], members: [TestUser.SPACE_MEMBER, TestUser.SPACE_ADMIN] } },
    });
    space = scenario.space!;
    callerId = await TestUserManager.id(caller);
    // Others' posts O1..O6 (two people), then the caller's C1..C4.
    const others = [1, 2, 3, 4, 5, 6].map(i => (i % 2 === 1 ? TestUser.SPACE_MEMBER : TestUser.GLOBAL_ADMIN));
    seeded = await seedCalloutActivity(space, tag, [...others, caller, caller, caller, caller]);
    await vi.waitFor(
      async () => expect(ours((await getActivityFeed({ space: space.id }, caller)).entries)).toHaveLength(10),
      { timeout: 15_000, interval: 500 }
    );
  });

  // ACT-53: "'Exclude my activity' removes the caller's own entries: every page stays full, the total counts only
  // others, and paging returns each of the others' entries once and in order."
  // PHOENIX GAP: `activity` has no excludeMyActivity argument (file header).
  test.skip('AF-11 — excludeMyActivity: no caller rows, page 1 full at the limit, paging continues without them', async () => {
    const PAGE = 5;
    const all = (await getActivityFeed({ space: space.id, first: 100 }, caller)).entries;
    const others = all.filter(e => !authoredByCaller(e));
    // Control: without the switch the newest five hold the caller's four posts, so a filter applied after paging
    // could not fill the page.
    expect(all.slice(0, PAGE).filter(authoredByCaller)).toHaveLength(4);

    const page1 = await feedExcluding({ excludeMyActivity: true, first: PAGE });
    expect(page1.error).toBeUndefined();
    expect(page1.entries, 'page 1 is full').toHaveLength(PAGE);
    expect(page1.entries.filter(authoredByCaller)).toEqual([]);
    expect(ids(page1.entries)).toEqual(ids(others.slice(0, PAGE)));
    expect(page1.total).toBe(others.length);
    expect(page1.hasNextPage).toBe(true);

    const walked = [...ids(page1.entries)];
    let current = page1;
    for (let pages = 1; current.hasNextPage; pages++) {
      expect(pages, 'paging ends').toBeLessThanOrEqual(Math.ceil(others.length / PAGE) + 1);
      current = await feedExcluding({ excludeMyActivity: true, first: PAGE, after: current.endCursor });
      expect(current.error).toBeUndefined();
      walked.push(...ids(current.entries));
    }
    expect(walked).toEqual(ids(others));
  });

  describe('AF-12 — myActivity × excludeMyActivity decision table', () => {
    test("AF-12 D1 (control) — neither flag: the whole scope, caller rows and others' rows", async () => {
      const { entries, error } = await getActivityFeed({ space: space.id }, caller);
      expect(error).toBeUndefined();
      const rows = ours(entries);
      expect(rows.filter(authoredByCaller)).toHaveLength(4);
      expect(rows.filter(e => !authoredByCaller(e))).toHaveLength(6);
      // ACT-52: newest first.
      const times = entries.map(e => e.createdAt);
      expect([...times].sort().reverse()).toEqual(times);
    });

    // PHOENIX GAP: no excludeMyActivity argument (file header).
    test.skip('AF-12 D2 — excludeMyActivity: false behaves as unset', async () => {
      const unset = await getActivityFeed({ space: space.id, first: 100 }, caller);
      const off = await feedExcluding({ excludeMyActivity: false, first: 100 });
      expect(off.error).toBeUndefined();
      expect(ids(off.entries)).toEqual(ids(unset.entries));
    });

    test("AF-12 D4 — myActivity: true returns exactly the caller's rows", async () => {
      const all = (await getActivityFeed({ space: space.id }, caller)).entries;
      const mine = await getActivityFeed({ space: space.id, mine: true }, caller);
      expect(mine.error).toBeUndefined();
      expect(mine.entries.filter(e => !authoredByCaller(e))).toEqual([]);
      expect(ids(mine.entries)).toEqual(ids(all.filter(authoredByCaller)));
      expect(ours(mine.entries)).toHaveLength(4);
    });

    // ACT-56. PHOENIX GAP: no excludeMyActivity argument (file header).
    test.skip('AF-12 D5 — myActivity: true with excludeMyActivity: true composes to an empty result, not an error', async () => {
      const both = await feedExcluding({ mine: true, excludeMyActivity: true, first: 5 });
      expect(both.error).toBeUndefined();
      expect(both.entries).toEqual([]);
      expect(both.total).toBe(0);
      expect(both.hasNextPage).toBe(false);
    });
  });

  // ACT-57: the grouped feed (one entry per person, subject and type) has the same two switches.
  // PHOENIX GAP: Phoenix has no grouped feed (legacy activityFeedGrouped) and no excludeMyActivity (file header). No
  // row of functional-changes.md retires the grouped feed. Without a grouped query there is nothing to send, so the
  // body is not written.
  test.skip('AF-14 — the grouped feed honours excludeMyActivity', () => {
    expect.fail('not written: needs a grouped feed');
  });

  // Phoenix-only check of the type filters the dashboard uses (ACT-60): excludeTypes removes a type.
  test('AF-60 — excludeTypes removes the named type from the feed', async () => {
    const res = await getActivityFeed({ space: space.id, excludeTypes: [ActivityType.PostCreated] }, caller);
    expect(res.error).toBeUndefined();
    expect(res.entries.filter(e => e.type === ActivityType.PostCreated)).toEqual([]);
    expect(res.entries.some(e => e.type === ActivityType.CalloutPublished)).toBe(true);
  });
});
