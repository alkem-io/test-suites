import { TestUser, UniqueIDGenerator, unwrap, type GraphqlActor } from '@alkemio/tests-lib';
import { createDiscussion, deleteDiscussion, roomOfPost, sendMessage } from '../communication.params';
import { clientFor } from '../conversations/conversation.request.params';

/**
 * Editing your own comment (Release 90: alkem-io/alkemio#2202, client-web#10944).
 *
 * A comment is a message in the room of what it comments on; an edit is a Matrix replacement (`m.replace`) of that
 * message. Rules proved here, on a forum discussion's comments:
 * - the author edits their own comment, and another reader gets the new text;
 * - nobody else edits it, not even a holder of the forum-manage right (they may delete it, not rewrite it);
 * - an edit is held to the limits of a comment: not blank, at most 2,000 characters.
 *
 * Oracle: a refused edit leaves no replacement in the room; an accepted one is the newest replacement of the comment.
 * Boundary values: blank, spaces only, 2,000 and 2,001 characters.
 */
const LIMIT = 2_000;
const author = TestUser.QA_USER;
const reader = TestUser.GLOBAL_SUPPORT_ADMIN;

const edit = (actor: GraphqlActor, roomId: string, eventId: string, text: string) =>
  clientFor(actor).sendEvent(roomId, 'm.room.message', {
    msgtype: 'm.text',
    body: `* ${text}`,
    'm.new_content': { msgtype: 'm.text', body: text },
    'm.relates_to': { rel_type: 'm.replace', event_id: eventId },
  });

/** The texts of the replacements of a comment, oldest first, as `who` reads the room. */
const editsOf = async (who: GraphqlActor, roomId: string, eventId: string): Promise<string[]> =>
  (await clientFor(who).messages(roomId, 100))
    .filter(e => {
      const relation = e.content?.['m.relates_to'] as { rel_type?: string; event_id?: string } | undefined;
      return e.type === 'm.room.message' && relation?.rel_type === 'm.replace' && relation.event_id === eventId;
    })
    .reverse()
    .map(e => String((e.content['m.new_content'] as { body?: unknown } | undefined)?.body ?? ''));

let discussion = '';
let room = '';

beforeAll(async () => {
  discussion = unwrap(await createDiscussion(`comment-edit-${UniqueIDGenerator.getID()}`), 'discussion').createPost.node.id;
  room = await roomOfPost(discussion);
});

afterAll(async () => {
  if (discussion) unwrap(await deleteDiscussion(discussion), 'delete discussion');
});

describe('Edit a comment', () => {
  test('the author edits their own comment twice; another reader gets the latest text', async () => {
    const comment = await sendMessage(author, room, 'first text');

    expect((await edit(author, room, comment, 'second text')).status).toBe(200);
    expect((await edit(author, room, comment, 'third text')).status).toBe(200);

    expect(await editsOf(reader, room, comment)).toEqual(['second text', 'third text']);
  });

  test.each([
    ['a holder of the forum-manage right', TestUser.GLOBAL_ADMIN],
    ['a holder of another platform role (Licence Manager)', TestUser.GLOBAL_LICENSE_ADMIN],
  ])('%s is refused someone else’s comment, and it keeps its text', async (_who, other) => {
    const comment = await sendMessage(author, room, 'only its author edits this');

    const res = await edit(other, room, comment, 'rewritten by someone else');

    expect(res.status).toBe(403);
    expect(res.errcode).toBe('M_FORBIDDEN');
    expect(await editsOf(reader, room, comment)).toEqual([]);
  });

  test.each([
    ['blank', ''],
    ['spaces only', '   '],
    [`${LIMIT + 1} characters`, 'a'.repeat(LIMIT + 1)],
  ])('an edit to %s is refused, and the comment keeps its text', async (_what, text) => {
    const comment = await sendMessage(author, room, 'stays as it is');

    const res = await edit(author, room, comment, text);

    expect(res.status).toBe(400);
    expect(res.errcode).toBe('M_INVALID_PARAM');
    expect(await editsOf(reader, room, comment)).toEqual([]);
  });

  test(`an edit to exactly ${LIMIT} characters is accepted`, async () => {
    const comment = await sendMessage(author, room, 'grows to the limit');
    const text = 'a'.repeat(LIMIT);

    expect((await edit(author, room, comment, text)).status).toBe(200);

    expect(await editsOf(reader, room, comment)).toEqual([text]);
  });

  test('a removed comment cannot be edited', async () => {
    const comment = await sendMessage(author, room, 'removed, then edited');
    expect((await clientFor(author).redact(room, comment)).status).toBe(200);

    const res = await edit(author, room, comment, 'edited after removal');

    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
    expect(await editsOf(reader, room, comment)).toEqual([]);
  });
});
