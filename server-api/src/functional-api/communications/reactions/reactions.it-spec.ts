import { matrixUserId, TestUser, TestUserManager, UniqueIDGenerator, unwrap } from '@alkemio/tests-lib';
import {
  addReaction,
  createDiscussion,
  deleteDiscussion,
  reactionsOn,
  removeMessage,
  roomOfPost,
  sendMessage,
} from '../communication.params';

/**
 * Message reactions on Phoenix are Matrix `m.reaction` annotations in the discussion's comment room (any emoji key;
 * the 7-slug allow-list applies to post reactions, `react(post, …)`, not to message annotations). Removing a reaction
 * is redacting the annotation; a refusal is 403 M_FORBIDDEN. Reads go through /relations.
 */
const uniqueId = UniqueIDGenerator.getID();
let discussionId = '';
let room = '';

beforeAll(async () => {
  discussionId = unwrap(await createDiscussion(`reactions-${uniqueId}`), 'discussion').createPost.node.id;
  room = await roomOfPost(discussionId);
});

afterAll(async () => {
  await deleteDiscussion(discussionId);
});

describe('Reaction - Discussion messages', () => {
  test('React on own message', async () => {
    const messageId = await sendMessage(TestUser.GLOBAL_ADMIN, room);
    const reaction = await addReaction(TestUser.GLOBAL_ADMIN, room, messageId, '👏');

    expect(reaction.status).toBe(200);
    expect(await reactionsOn(TestUser.SPACE_MEMBER, room, messageId)).toEqual([
      {
        id: reaction.body.event_id,
        key: '👏',
        sender: await matrixUserId(await TestUserManager.id(TestUser.GLOBAL_ADMIN)),
      },
    ]);
  });

  test('React on other user message', async () => {
    const messageId = await sendMessage(TestUser.SPACE_ADMIN, room);
    const reaction = await addReaction(TestUser.GLOBAL_ADMIN, room, messageId, '👏');

    expect(reaction.status).toBe(200);
    expect((await reactionsOn(TestUser.SPACE_ADMIN, room, messageId)).map(r => r.key)).toEqual(['👏']);
  });

  test('Add multiple reaction to a message', async () => {
    const messageId = await sendMessage(TestUser.SPACE_ADMIN, room);
    const one = await addReaction(TestUser.GLOBAL_ADMIN, room, messageId, '👏');
    const two = await addReaction(TestUser.GLOBAL_ADMIN, room, messageId, '😁');

    expect([one.status, two.status]).toEqual([200, 200]);
    expect((await reactionsOn(TestUser.GLOBAL_ADMIN, room, messageId)).map(r => r.key).sort()).toEqual(['👏', '😁'].sort());
  });

  test('Should fail to add same reaction twice to a message', async () => {
    const messageId = await sendMessage(TestUser.SPACE_ADMIN, room);
    const one = await addReaction(TestUser.GLOBAL_ADMIN, room, messageId, '👏');
    const two = await addReaction(TestUser.GLOBAL_ADMIN, room, messageId, '👏');

    expect(one.status).toBe(200);
    expect(two.status).toBe(400);
    expect(two.errcode).toBe('M_DUPLICATE_ANNOTATION');
    expect((two.body as { error?: string }).error).toContain('Can\'t send same reaction twice');
    expect(await reactionsOn(TestUser.GLOBAL_ADMIN, room, messageId)).toHaveLength(1);
  });

  test('Remove reaction on own message', async () => {
    const messageId = await sendMessage(TestUser.GLOBAL_ADMIN, room);
    const reaction = await addReaction(TestUser.GLOBAL_ADMIN, room, messageId, '👏');

    const resRemove = await removeMessage(TestUser.GLOBAL_ADMIN, room, reaction.body.event_id);

    expect(resRemove.status).toBe(200);
    expect(await reactionsOn(TestUser.GLOBAL_ADMIN, room, messageId)).toHaveLength(0);
  });

  test('Remove reaction added by other user on own message', async () => {
    const messageId = await sendMessage(TestUser.SPACE_ADMIN, room);
    const reaction = await addReaction(TestUser.GLOBAL_ADMIN, room, messageId, '👏');

    const resRemove = await removeMessage(TestUser.SPACE_ADMIN, room, reaction.body.event_id);

    expect(resRemove.status).toBe(403);
    expect(resRemove.errcode).toBe('M_FORBIDDEN');
    expect(await reactionsOn(TestUser.GLOBAL_ADMIN, room, messageId)).toHaveLength(1);
  });
});
