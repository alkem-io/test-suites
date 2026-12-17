/**
 * Who sees what of a poll's results, and who is told who voted (callout knowledge CAL-54; alkem-io/alkemio#2268).
 *
 * CAL-54: "Results are shown as configured: always visible; hidden (no counts, no total) until the viewer has voted;
 * or total-only (participation shown, per-option detail only after voting) — and at the detail level full, counts
 * only, or percentages only."
 *
 * Voters are named only under the full detail level, only to a reader the visibility setting lets see the results,
 * and only to a signed-in reader (the platform right to read users): a signed-out visitor of a public Space gets the
 * tally and no names. Before server-go#165 (release 87) nobody was told who voted, whatever the poll's settings.
 *
 * Decision table: results visibility (visible | hidden | total-only) x detail (full | count | percentage) x reader
 * (voter | member who has not voted | signed-in non-member | signed-out visitor). Every "not shown" has the same
 * poll read by a reader who is shown it as its control. Two members vote, one option each; the third option stays
 * empty, so "nobody voted here" (an empty list) and "you are not told" (null) are told apart.
 */
import { ANONYMOUS, execute, TestUser, TestUserManager, vote, type GraphqlActor } from '@alkemio/tests-lib';
import { plainUser, type Person } from '../../_support/platform-users';
import { newSpace, seat, uid, type SpaceRef } from '../../journey/conversion/move.support';
import { createPollPost, pollOptionIds } from '../../templates/poll-form-template.support';
import { postAs } from '../../templates/template-capture.support';

const ADMIN = TestUser.GLOBAL_ADMIN;

const RESULTS = `query PollResults($id: UUID!) { node(id: $id) { ... on Post { content { ... on PollContent {
  totalVotes options { value sortOrder votes percentage voters { id } }
} } } } }`;

type Option = { value: string; votes: number | null; percentage: number | null; voters: string[] | null };
type Results = { total: number | null; options: Option[] };

const resultsAs = async (poll: string, reader: GraphqlActor): Promise<Results> => {
  const res = await execute<any, any>(RESULTS as any, { id: poll }, reader);
  expect(res.error, 'reading the poll').toBeUndefined();
  const content = res.data.node.content;
  return {
    total: content.totalVotes,
    options: [...content.options]
      .sort((a: any, b: any) => a.sortOrder - b.sortOrder)
      .map((o: any) => ({ value: o.value, votes: o.votes, percentage: o.percentage, voters: o.voters?.map((v: any) => v.id) ?? null })),
  };
};

let space: SpaceRef;
let voterA: Person;
let voterB: Person;
let member: Person;
let visitor: Person;

/** A published poll with three options on which voterA chose "A" and voterB chose "B". */
const votedPoll = async (results_visibility: string, results_detail: string): Promise<string> => {
  const id = await createPollPost(
    space.id,
    `poll-${results_visibility}-${results_detail}-${uid()}`,
    { question: 'Which one?', options: ['A', 'B', 'C'], settings: { min: 1, max: 1, allow_add: false, results_visibility, results_detail } },
    ADMIN
  );
  const [a, b] = pollOptionIds((await postAs(id))!);
  expect((await vote(id, [a], voterA.actor)).error).toBeUndefined();
  expect((await vote(id, [b], voterB.actor)).error).toBeUndefined();
  return id;
};

const HIDDEN: Results = {
  total: null,
  options: ['A', 'B', 'C'].map(value => ({ value, votes: null, percentage: null, voters: null })),
};
const TOTAL_ONLY: Results = { ...HIDDEN, total: 2 };

beforeAll(async () => {
  // A public Space: its posts are readable by non-members and signed-out visitors, so all four readers reach the poll.
  space = await newSpace({ account: (await TestUserManager.user(ADMIN)).accountId }, 'PUBLIC');
  [voterA, voterB, member, visitor] = await Promise.all(
    ['poll-voter-a', 'poll-voter-b', 'poll-member', 'poll-visitor'].map(prefix => plainUser(prefix))
  );
  for (const person of [voterA, voterB, member]) await seat(person, [space]);
});

describe('results always visible', () => {
  describe('detail "full"', () => {
    let poll: string;
    const full = (): Results => ({
      total: 2,
      options: [
        { value: 'A', votes: 1, percentage: 50, voters: [voterA.id] },
        { value: 'B', votes: 1, percentage: 50, voters: [voterB.id] },
        { value: 'C', votes: 0, percentage: 0, voters: [] },
      ],
    });
    beforeAll(async () => {
      poll = await votedPoll('visible', 'full');
    });

    test.each([
      ['a voter', () => voterA.actor],
      ['a member who has not voted', () => member.actor],
      ['a signed-in non-member', () => visitor.actor],
    ])('%s sees counts, percentages and who voted for each option', async (_who, reader) => {
      expect(await resultsAs(poll, reader())).toEqual(full());
    });

    test('a signed-out visitor sees the counts and percentages, and nobody by name', async () => {
      expect(await resultsAs(poll, ANONYMOUS)).toEqual({
        total: 2,
        options: full().options.map(o => ({ ...o, voters: null })),
      });
    });
  });

  test('detail "count": counts only, and nobody by name, not even to a voter', async () => {
    const poll = await votedPoll('visible', 'count');
    const counts: Results = {
      total: 2,
      options: [
        { value: 'A', votes: 1, percentage: null, voters: null },
        { value: 'B', votes: 1, percentage: null, voters: null },
        { value: 'C', votes: 0, percentage: null, voters: null },
      ],
    };
    for (const reader of [voterA.actor, member.actor, ADMIN]) expect(await resultsAs(poll, reader)).toEqual(counts);
  });

  test('detail "percentage": percentages only, and nobody by name, not even to a voter', async () => {
    const poll = await votedPoll('visible', 'percentage');
    const percentages: Results = {
      total: 2,
      options: [
        { value: 'A', votes: null, percentage: 50, voters: null },
        { value: 'B', votes: null, percentage: 50, voters: null },
        { value: 'C', votes: null, percentage: 0, voters: null },
      ],
    };
    for (const reader of [voterA.actor, member.actor, ADMIN]) expect(await resultsAs(poll, reader)).toEqual(percentages);
  });
});

describe('results hidden until the reader has voted (detail "full")', () => {
  let poll: string;
  beforeAll(async () => {
    poll = await votedPoll('hidden', 'full');
  });

  test.each([
    ['a member who has not voted', () => member.actor],
    ['a signed-in non-member', () => visitor.actor],
    ['a signed-out visitor', (): GraphqlActor => ANONYMOUS],
  ])('%s sees no counts, no total and no voters', async (_who, reader) => {
    expect(await resultsAs(poll, reader())).toEqual(HIDDEN);
  });

  test('control: a voter sees the counts and who voted', async () => {
    const seen = await resultsAs(poll, voterA.actor);
    expect(seen.total).toBe(2);
    expect(seen.options.map(o => o.voters)).toEqual([[voterA.id], [voterB.id], []]);
  });

  test('a member who votes sees the results from then on, their own name included', async () => {
    const late = await plainUser('poll-late-voter');
    await seat(late, [space]);
    expect(await resultsAs(poll, late.actor)).toEqual(HIDDEN);

    const third = pollOptionIds((await postAs(poll))!)[2];
    expect((await vote(poll, [third], late.actor)).error).toBeUndefined();

    const seen = await resultsAs(poll, late.actor);
    expect(seen.total).toBe(3);
    expect(seen.options.map(o => o.voters)).toEqual([[voterA.id], [voterB.id], [late.id]]);
  });
});

describe('only the total until the reader has voted (detail "full")', () => {
  let poll: string;
  beforeAll(async () => {
    poll = await votedPoll('total-only', 'full');
  });

  test.each([
    ['a member who has not voted', () => member.actor],
    ['a signed-in non-member', () => visitor.actor],
    ['a signed-out visitor', (): GraphqlActor => ANONYMOUS],
  ])('%s sees how many voted, and neither the split nor the voters', async (_who, reader) => {
    expect(await resultsAs(poll, reader())).toEqual(TOTAL_ONLY);
  });

  test('control: a voter sees the split and who voted', async () => {
    const seen = await resultsAs(poll, voterB.actor);
    expect(seen.options.map(o => [o.votes, o.voters])).toEqual([
      [1, [voterA.id]],
      [1, [voterB.id]],
      [0, []],
    ]);
  });
});
