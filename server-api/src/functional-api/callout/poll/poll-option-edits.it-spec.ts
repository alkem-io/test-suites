/**
 * Editing the options of a poll that already has votes (alkem-io/server-go#250, fixed by server-go#277, release 88).
 *
 * The defect: the editor sends an existing option's id with its new text, and the server cleared the votes of every
 * renamed option as well as every removed one. The rule since the fix: "A rename now keeps the option's id and its
 * votes; only a removed option clears its ballots". Two more rules from the same change: texts may swap (A and B) or
 * chain (X to Y while Y to Z) in one save without a conflict, and "the options of a closed poll can no longer be
 * edited, removed or reordered, as in the old platform".
 *
 * Decision table: edit (rename | reorder | swap | chain | remove) x poll (open | closed). Every case starts from the
 * same poll: options A, B, C; voterA chose A, voterB chose B; results are visible to all, so the votes are asserted
 * per option id with the voters' ids. The unchanged option is the control inside each case.
 */
import { execute, setPollStatus, TestUser, TestUserManager, updatePollOptions, vote, type GraphqlActor } from '@alkemio/tests-lib';
import { plainUser, type Person } from '../../_support/platform-users';
import { newSpace, seat, uid, type SpaceRef } from '../../journey/conversion/move.support';
import { createPollPost } from '../../templates/poll-form-template.support';

const ADMIN = TestUser.GLOBAL_ADMIN;

const POLL = `query PollOptions($id: UUID!) { node(id: $id) { ... on Post { content { ... on PollContent {
  status totalVotes myVotes options { id value sortOrder votes voters { id } }
} } } } }`;

type Option = { id: string; value: string; votes: number; voters: string[] };
type Poll = { status: string; total: number; mine: string[]; options: Option[] };

const read = async (poll: string, reader: GraphqlActor = ADMIN): Promise<Poll> => {
  const res = await execute<any, any>(POLL as any, { id: poll }, reader);
  expect(res.error, 'reading the poll').toBeUndefined();
  const content = res.data.node.content;
  return {
    status: content.status,
    total: content.totalVotes,
    mine: content.myVotes,
    options: [...content.options]
      .sort((a: any, b: any) => a.sortOrder - b.sortOrder)
      .map((o: any) => ({ id: o.id, value: o.value, votes: o.votes, voters: (o.voters ?? []).map((v: any) => v.id) })),
  };
};

let space: SpaceRef;
let voterA: Person;
let voterB: Person;

/** A published poll, options A, B, C in that order: voterA chose A, voterB chose B, nobody chose C. */
const votedPoll = async (): Promise<{ id: string; a: Option; b: Option; c: Option }> => {
  const id = await createPollPost(
    space.id,
    `poll-edit-${uid()}`,
    { question: 'Which one?', options: ['A', 'B', 'C'], settings: { min: 1, max: 1, allow_add: false, results_visibility: 'visible', results_detail: 'full' } },
    ADMIN
  );
  const [a, b] = (await read(id)).options;
  expect((await vote(id, [a.id], voterA.actor)).error).toBeUndefined();
  expect((await vote(id, [b.id], voterB.actor)).error).toBeUndefined();
  const [votedA, votedB, votedC] = (await read(id)).options;
  expect([votedA.voters, votedB.voters, votedC.voters]).toEqual([[voterA.id], [voterB.id], []]);
  return { id, a: votedA, b: votedB, c: votedC };
};

const save = (poll: string, options: { id: string; value: string }[]) =>
  updatePollOptions(poll, options.map((o, i) => ({ id: o.id, value: o.value, sortOrder: i })), ADMIN);

beforeAll(async () => {
  space = await newSpace({ account: (await TestUserManager.user(ADMIN)).accountId }, 'PUBLIC');
  [voterA, voterB] = await Promise.all(['poll-edit-a', 'poll-edit-b'].map(prefix => plainUser(prefix)));
  for (const person of [voterA, voterB]) await seat(person, [space]);
});

describe('an open poll with votes', () => {
  test('renaming an option keeps its id, its vote and its voter; the voter still reads it as their choice', async () => {
    const { id, a, b, c } = await votedPoll();

    expect((await save(id, [{ ...a, value: 'A renamed' }, b, c])).error).toBeUndefined();

    const after = await read(id);
    expect(after.options).toEqual([{ ...a, value: 'A renamed' }, b, c]);
    expect(after.total).toBe(2);
    expect((await read(id, voterA.actor)).mine).toEqual([a.id]);
  });

  test('renaming every option in one save keeps every vote', async () => {
    const { id, a, b, c } = await votedPoll();

    expect((await save(id, [{ ...a, value: 'One' }, { ...b, value: 'Two' }, { ...c, value: 'Three' }])).error).toBeUndefined();

    expect((await read(id)).options).toEqual([{ ...a, value: 'One' }, { ...b, value: 'Two' }, { ...c, value: 'Three' }]);
  });

  test('reordering the options keeps every vote with its option', async () => {
    const { id, a, b, c } = await votedPoll();

    expect((await save(id, [c, a, b])).error).toBeUndefined();

    const after = await read(id);
    expect(after.options).toEqual([c, a, b]);
    expect(after.total).toBe(2);
  });

  test('two options swap their texts in one save: no conflict, and each vote stays with its option id', async () => {
    const { id, a, b, c } = await votedPoll();

    expect((await save(id, [{ ...a, value: 'B' }, { ...b, value: 'A' }, c])).error).toBeUndefined();

    // voterA voted for the option that now reads "B": the vote follows the option, not the text.
    expect((await read(id)).options).toEqual([{ ...a, value: 'B' }, { ...b, value: 'A' }, c]);
  });

  test('texts chain in one save (A takes the text of B while B takes a new one): no conflict, votes kept', async () => {
    const { id, a, b, c } = await votedPoll();

    expect((await save(id, [{ ...a, value: 'B' }, { ...b, value: 'D' }, c])).error).toBeUndefined();

    expect((await read(id)).options).toEqual([{ ...a, value: 'B' }, { ...b, value: 'D' }, c]);
  });

  test('removing an option clears only its ballot: the other voter keeps their vote', async () => {
    const { id, b, c } = await votedPoll();

    expect((await save(id, [b, c])).error).toBeUndefined();

    const after = await read(id);
    expect(after.options).toEqual([b, c]);
    expect(after.total).toBe(1);
    expect((await read(id, voterA.actor)).mine).toEqual([]);
    expect((await read(id, voterB.actor)).mine).toEqual([b.id]);
  });

  test('removing one option and renaming another in the same save clears the removed ballot only', async () => {
    const { id, a, c } = await votedPoll();

    expect((await save(id, [{ ...a, value: 'A renamed' }, c])).error).toBeUndefined();

    const after = await read(id);
    expect(after.options).toEqual([{ ...a, value: 'A renamed' }, c]);
    expect(after.total).toBe(1);
    expect((await read(id, voterB.actor)).mine).toEqual([]);
  });
});

describe('a closed poll', () => {
  const closedPoll = async () => {
    const poll = await votedPoll();
    expect((await setPollStatus(poll.id, 'close', ADMIN)).error).toBeUndefined();
    expect((await read(poll.id)).status).toBe('CLOSED');
    return poll;
  };

  test.each([
    ['renamed', (p: { a: Option; b: Option; c: Option }) => [{ ...p.a, value: 'A renamed' }, p.b, p.c]],
    ['removed', (p: { a: Option; b: Option; c: Option }) => [p.b, p.c]],
    ['reordered', (p: { a: Option; b: Option; c: Option }) => [p.c, p.a, p.b]],
  ] as const)('its options cannot be %s: the save is refused and options and votes stay as they were', async (_edit, edited) => {
    const poll = await closedPoll();

    const res = await save(poll.id, edited(poll));

    // The rule is the refusal; the code is the one the server gives (seen 2026-12-16 on develop efbd39c).
    expect(res.error?.errors?.[0]?.code).toBe('VALIDATION');
    const after = await read(poll.id);
    expect(after.options).toEqual([poll.a, poll.b, poll.c]);
    expect(after.total).toBe(2);
  });
});
