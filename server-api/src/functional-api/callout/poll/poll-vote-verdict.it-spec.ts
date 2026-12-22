/**
 * Whether a reader may respond to and vote on a poll is one answer, however the poll is read (alkem-io/server-go#290,
 * fixed by server-go#301).
 *
 * The defect: `can.respond` of a poll was `true` on `node` and `false` on `post`, in the answer to `vote` and in the
 * `postChanged` push, so an open page that merged a vote or a push lost the right it had loaded with.
 *
 * Decision table: reader (member | signed-in non-member, the control: the verdict follows the reader) x read path
 * (`node` | `post` | the answer to `vote`, `addPollOption`, `updatePollOptions` and `setPollStatus` | `postChanged`).
 * The mutations refuse a non-member, so their answers have no non-member row. Editing the options and the status needs
 * the right to edit the post, so the reader of those two answers is the platform admin.
 */
import { execute, setPollStatus, TestUser, TestUserManager, vote, type GraphqlActor } from '@alkemio/tests-lib';
import { plainUser, type Person } from '../../_support/platform-users';
import { newSpace, seat, uid, type SpaceRef } from '../../journey/conversion/move.support';
import { createPollPost, pollOptionIds } from '../../templates/poll-form-template.support';
import { postAs } from '../../templates/template-capture.support';
import { openLive } from '../form/live-updates.support';

const ADMIN = TestUser.GLOBAL_ADMIN;

const READS = `query PollVerdicts($id: UUID!) {
  node(id: $id) { ... on Post { can { respond vote } } }
  post(id: $id) { can { respond vote } }
}`;
const VOTE = `mutation PollVerdictVote($id: UUID!, $options: [UUID!]!) {
  vote(post: $id, options: $options) { can { respond vote } }
}`;
const ADD_OPTION = `mutation PollVerdictAddOption($id: UUID!, $value: String!) {
  answer: addPollOption(post: $id, value: $value) { can { respond vote } }
}`;
const UPDATE_OPTIONS = `mutation PollVerdictUpdateOptions($id: UUID!, $options: [PollOptionInput!]!) {
  answer: updatePollOptions(post: $id, options: $options) { can { respond vote } }
}`;
const SET_STATUS = `mutation PollVerdictSetStatus($id: UUID!, $event: String!) {
  answer: setPollStatus(post: $id, event: $event) { can { respond vote } }
}`;
const POST_CHANGED = `subscription PollVerdictChanged($post: UUID!) {
  postChanged(post: $post) { id can { respond vote } }
}`;

const MAY = { respond: true, vote: true };
const MAY_NOT = { respond: false, vote: false };

const verdictsOnRead = async (poll: string, reader: GraphqlActor) => {
  const res = await execute<any, any>(READS as any, { id: poll }, reader);
  expect(res.error, 'reading the poll').toBeUndefined();
  return { node: res.data.node.can, post: res.data.post.can };
};

/** A published poll with options A, B, C; `allow_add` lets a member add an option. */
const newPoll = (allow_add: boolean): Promise<string> =>
  createPollPost(
    space.id,
    `poll-verdict-${uid()}`,
    { question: 'Which one?', options: ['A', 'B', 'C'], settings: { min: 1, max: 0, allow_add, results_visibility: 'visible', results_detail: 'full' } },
    ADMIN
  );

let space: SpaceRef;
let voter: Person;
let onlooker: Person;
let visitor: Person;
let poll: string;
let optionIds: string[];

beforeAll(async () => {
  // A public Space, so the non-member can read the poll at all.
  space = await newSpace({ account: (await TestUserManager.user(ADMIN)).accountId }, 'PUBLIC');
  [voter, onlooker, visitor] = await Promise.all(
    ['poll-verdict-voter', 'poll-verdict-member', 'poll-verdict-visitor'].map(prefix => plainUser(prefix))
  );
  for (const person of [voter, onlooker]) await seat(person, [space]);
  poll = await newPoll(false);
  optionIds = pollOptionIds((await postAs(poll))!);
});

/** The first `postChanged` push `reader` gets while the voter keeps changing their vote. */
const firstPushOfAVote = async (reader: GraphqlActor) => {
  const live = await openLive(reader, [{ name: 'poll', query: POST_CHANGED, variables: { post: poll } }]);
  try {
    // A change made before the socket is listening is not replayed, and repeating a vote changes nothing, so each
    // attempt casts a different vote until one is pushed.
    let attempt = 0;
    await expect
      .poll(
        async () => {
          if (live.received('poll').length > 0) return true;
          expect((await vote(poll, [optionIds[1 + (attempt++ % 2)]], voter.actor)).error).toBeUndefined();
          return false;
        },
        { timeout: 30_000, interval: 1_000 }
      )
      .toBe(true);
    expect(live.refusals('poll')).toEqual([]);
    return live.received('poll')[0].postChanged;
  } finally {
    live.close();
  }
};

describe('may a reader respond to and vote on a poll', () => {
  test('a member may, on both reads and in the answer to their own vote', async () => {
    expect(await verdictsOnRead(poll, voter.actor)).toEqual({ node: MAY, post: MAY });

    const voted = await execute<any, any>(VOTE as any, { id: poll, options: [optionIds[0]] }, voter.actor);
    expect(voted.error, 'voting').toBeUndefined();
    expect(voted.data.vote.can).toEqual(MAY);

    expect(await verdictsOnRead(poll, voter.actor)).toEqual({ node: MAY, post: MAY });
  });

  test("a member still may in the live update that another person's vote pushes to them", async () => {
    expect(await firstPushOfAVote(onlooker.actor)).toEqual({ id: poll, can: MAY });
  });

  describe('the other changes to a poll answer the same as its reads', () => {
    let edited: string;
    beforeEach(async () => {
      edited = await newPoll(true);
    });

    const answerTo = async (mutation: string, variables: Record<string, unknown>, reader: GraphqlActor) => {
      const res = await execute<any, any>(mutation as any, { id: edited, ...variables }, reader);
      expect(res.error, 'changing the poll').toBeUndefined();
      return res.data.answer.can;
    };

    test('a member who adds an option', async () => {
      expect(await answerTo(ADD_OPTION, { value: 'D' }, voter.actor)).toEqual(MAY);
      expect(await verdictsOnRead(edited, voter.actor)).toEqual({ node: MAY, post: MAY });
    });

    test('an admin who edits the options', async () => {
      const options = pollOptionIds((await postAs(edited))!).map((id, sortOrder) => ({ id, value: `Option ${sortOrder}`, sortOrder }));
      expect(await answerTo(UPDATE_OPTIONS, { options }, ADMIN)).toEqual(MAY);
      expect(await verdictsOnRead(edited, ADMIN)).toEqual({ node: MAY, post: MAY });
    });

    test('an admin who reopens the poll', async () => {
      // Setting the status it already has changes nothing, so the poll is closed first.
      expect((await setPollStatus(edited, 'close', ADMIN)).error).toBeUndefined();
      expect(await answerTo(SET_STATUS, { event: 'reopen' }, ADMIN)).toEqual(MAY);
      expect(await verdictsOnRead(edited, ADMIN)).toEqual({ node: MAY, post: MAY });
    });
  });

  test('control: a signed-in non-member may not, on both reads', async () => {
    expect(await verdictsOnRead(poll, visitor.actor)).toEqual({ node: MAY_NOT, post: MAY_NOT });
  });

  test("control: a signed-in non-member may not in the live update that a member's vote pushes to them", async () => {
    expect(await firstPushOfAVote(visitor.actor)).toEqual({ id: poll, can: MAY_NOT });
  });
});
