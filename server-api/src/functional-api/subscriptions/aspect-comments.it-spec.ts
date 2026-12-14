import {
  createPost,
  matrixClient,
  matrixRoomId,
  matrixUserId,
  PostKind,
  readPost,
  TestScenarioFactory,
  TestUser,
  TestUserManager,
  unwrap,
  type ScenarioModel,
  type ScenarioSpace,
} from '@alkemio/tests-lib';
import { receivedMessages, startReceiving } from './live-comments.helpers';

/**
 * Rule: everyone following a post's comments receives every new comment live, from every sender, in order.
 *
 * Legacy: the `roomEvents(roomID)` GraphQL subscription. Phoenix has no GraphQL subscription for room messages. It
 * does have a Subscription type (re-checked 2026-12-14 on develop 3f4861a, server-go
 * internal/adapter/graphql/schema/subscription.graphql: activityCreated, responseCreated, postChanged,
 * forumDiscussionCreated, notificationsUnreadCount), and that file states the split: "rooms and conversations stay on
 * Matrix"; `postChanged` follows the `post.changed.v1` fact (poll votes), not comments. A post's comments are a
 * native Matrix room and clients receive them through Matrix sliding sync (MSC4186 room subscription, see
 * live-comments.helpers.ts). The rule is proved on that transport: three receivers take a sync position, three
 * senders comment on a response (legacy "post on a callout"), and each receiver's sync delivers exactly those three
 * comments with their senders.
 */
const senders = [TestUser.GLOBAL_ADMIN, TestUser.SPACE_ADMIN, TestUser.SPACE_MEMBER];
const texts = ['GA test message on post', 'HA test message on post', 'HM test message on post'];

let scenario: ScenarioModel;

beforeAll(async () => {
  const deeper = { members: [TestUser.SPACE_MEMBER, TestUser.SPACE_ADMIN] };
  const post = [{ kind: PostKind.TEXT, responseKind: PostKind.TEXT }];
  scenario = await TestScenarioFactory.createBaseScenario({
    name: 'live-comments',
    space: {
      posts: post,
      subspace: { posts: post, community: deeper, subspace: { posts: post, community: deeper } },
    },
  });
});

const responseRoom = async (level: ScenarioSpace) => {
  const response = unwrap(
    await createPost({ parent: level.posts[0].id, displayName: `live-${level.depth}` }, TestUser.GLOBAL_ADMIN),
    'response'
  ).createPost.node;
  const read = unwrap(await readPost(response.id, TestUser.GLOBAL_ADMIN), 'read response').post as any;
  return matrixRoomId(read.room.id);
};

const provesLiveDelivery = async (level: ScenarioSpace) => {
  const roomId = await responseRoom(level);
  const receivers = await Promise.all(senders.map(s => startReceiving(s, roomId)));

  const eventIds: string[] = [];
  for (const [i, sender] of senders.entries()) {
    eventIds.push(await matrixClient(sender).sendMessage(roomId, texts[i]));
  }

  const expectedSenders = await Promise.all(senders.map(async s => matrixUserId(await TestUserManager.id(s))));
  for (const receiver of receivers) {
    const got = await receivedMessages(receiver, 3);
    expect(got.map(e => e.event_id)).toEqual(eventIds);
    expect(got.map(e => e.content.body)).toEqual(texts);
    expect(got.map(e => e.sender)).toEqual(expectedSenders);
  }
};

describe('Post comments subscription', () => {
  describe('Space comments subscription ', () => {
    it('receives message after new comment is created - 3 sender / 3 receivers', async () => {
      await provesLiveDelivery(scenario.space!);
    });
  });

  describe('Subspace comments subscription ', () => {
    it('receives message after new comment is created - 3 sender / 3 receivers', async () => {
      await provesLiveDelivery(scenario.space!.subspace!);
    });
  });

  describe('Subsubspace comments subscription ', () => {
    it('receives message after new comment is created - 3 sender / 3 receivers', async () => {
      await provesLiveDelivery(scenario.space!.subspace!.subspace!);
    });
  });
});
