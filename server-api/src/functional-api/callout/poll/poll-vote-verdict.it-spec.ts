/**
 * Whether a reader may respond to and vote on a poll is one answer, however the poll is read (alkem-io/server-go#290,
 * fixed by server-go#301).
 *
 * The defect: `can.respond` of a poll was `true` on `node` and `false` on `post`, in the answer to `vote` and in the
 * `postChanged` push, so an open page that merged a vote or a push lost the right it had loaded with.
 *
 * Decision table: reader (member | signed-in non-member, the control: the verdict follows the reader) x read path
 * (`node` | `post` | the answer to `vote` | `postChanged`). A non-member casts no vote, so that path has no row.
 */
import { execute, TestUser, TestUserManager, vote, type GraphqlActor } from '@alkemio/tests-lib';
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
  poll = await createPollPost(
    space.id,
    `poll-verdict-${uid()}`,
    { question: 'Which one?', options: ['A', 'B', 'C'], settings: { min: 1, max: 0, allow_add: false, results_visibility: 'visible', results_detail: 'full' } },
    ADMIN
  );
  optionIds = pollOptionIds((await postAs(poll))!);
});

describe('may a reader respond to and vote on a poll', () => {
  test('a member may, on both reads and in the answer to their own vote', async () => {
    expect(await verdictsOnRead(poll, voter.actor)).toEqual({ node: MAY, post: MAY });

    const voted = await execute<any, any>(VOTE as any, { id: poll, options: [optionIds[0]] }, voter.actor);
    expect(voted.error, 'voting').toBeUndefined();
    expect(voted.data.vote.can).toEqual(MAY);

    expect(await verdictsOnRead(poll, voter.actor)).toEqual({ node: MAY, post: MAY });
  });

  test("a member still may in the live update that another person's vote pushes to them", async () => {
    const live = await openLive(onlooker.actor, [{ name: 'poll', query: POST_CHANGED, variables: { post: poll } }]);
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
      expect(live.received('poll')[0].postChanged).toEqual({ id: poll, can: MAY });
      expect(live.refusals('poll')).toEqual([]);
    } finally {
      live.close();
    }
  });

  test('control: a signed-in non-member may not, on both reads', async () => {
    expect(await verdictsOnRead(poll, visitor.actor)).toEqual({ node: MAY_NOT, post: MAY_NOT });
  });
});
