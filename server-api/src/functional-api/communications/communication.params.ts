import {
  createPost,
  deletePost,
  execute,
  matrixClient,
  matrixRoomId,
  readForum,
  readPost,
  TestUser,
  unwrap,
  type GraphqlActor,
  type MatrixEvent,
} from '@alkemio/tests-lib';
import { clientFor } from './conversations/conversation.request.params';

/**
 * Messaging on Phoenix is native Matrix (lib domain/matrix.ts). The legacy GraphQL message mutations map as:
 * - sendMessageToRoom / sendMessageReplyToRoom → PUT /send/m.room.message (a reply is an `m.thread` relation);
 * - removeMessageOnRoom → PUT /redact (refusal: 403 M_FORBIDDEN);
 * - addReactionToMessageInRoom → `m.reaction` annotation; removeReactionToMessageInRoom → redact the reaction;
 * - room reads (`comments.messages`, `updates.messages`) → GET /messages and /relations.
 * A forum discussion is a post in a forum category (`config.pointers.forumSpace` → categories); its comments are
 * the post's room. A space's updates are its UPDATES room — a child of the space's Matrix space, named after the
 * space (GraphQL exposes no room field on Space).
 */

// ── rooms ──────────────────────────────────────────────────────────────────────────────────────────────────

/** The Matrix room id of a post's comment room (a callout, a response or a forum discussion). */
export const roomOfPost = async (postId: string, actor: GraphqlActor = TestUser.GLOBAL_ADMIN) =>
  matrixRoomId(unwrap(await readPost(postId, actor), `post ${postId}`).post!.room!.id);

/** The UPDATES room of a space: the non-space child of its Matrix space named like the space. */
export const updatesRoomOf = async (space: { id: string }, spaceDisplayName: string) => {
  const hierarchy = await matrixClient(TestUser.GLOBAL_ADMIN).request(
    'GET',
    `/v1/rooms/${encodeURIComponent(await matrixRoomId(space.id))}/hierarchy`
  );
  const room = (hierarchy.body?.rooms ?? []).find(
    (r: { room_type?: string; name?: string }) => r.room_type !== 'm.space' && r.name === spaceDisplayName
  );
  if (!room) throw new Error(`no updates room under space ${space.id}: ${JSON.stringify(hierarchy.body).slice(0, 300)}`);
  return room.room_id as string;
};

/** Posts a message (optionally a thread reply to `threadRoot`); returns the raw response so refusals can be asserted. */
export const sendRoomMessage = (actor: GraphqlActor, roomId: string, text: string, threadRoot?: string) =>
  clientFor(actor).sendEvent(roomId, 'm.room.message', {
    msgtype: 'm.text',
    body: text,
    ...(threadRoot
      ? { 'm.relates_to': { rel_type: 'm.thread', event_id: threadRoot, is_falling_back: true, 'm.in_reply_to': { event_id: threadRoot } } }
      : {}),
  });

/** Like sendRoomMessage, but fails unless the message is accepted; returns its event id. */
export const sendMessage = async (actor: GraphqlActor, roomId: string, text = 'Test message', threadRoot?: string) => {
  const res = await sendRoomMessage(actor, roomId, text, threadRoot);
  if (res.status !== 200) throw new Error(`send to ${roomId}: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.event_id;
};

export const removeMessage = (actor: GraphqlActor, roomId: string, eventId: string) => clientFor(actor).redact(roomId, eventId);

/** Visible (not redacted) text messages of a room, oldest first. */
export const visibleMessages = (actor: GraphqlActor, roomId: string) => clientFor(actor).textMessages(roomId, 100);

/** The live (not redacted) relations of `eventId` of one type. */
export const relationsOf = async (actor: GraphqlActor, roomId: string, eventId: string, relType: string) => {
  const res = await clientFor(actor).request(
    'GET',
    `/v1/rooms/${encodeURIComponent(roomId)}/relations/${encodeURIComponent(eventId)}/${relType}?limit=100`
  );
  if (res.status !== 200) throw new Error(`relations of ${eventId}: ${res.status} ${JSON.stringify(res.body)}`);
  return (res.body.chunk as MatrixEvent[]).filter(e => !e.unsigned?.redacted_because);
};

export const addReaction = (actor: GraphqlActor, roomId: string, eventId: string, key: string) =>
  clientFor(actor).sendEvent(roomId, 'm.reaction', { 'm.relates_to': { rel_type: 'm.annotation', event_id: eventId, key } });

export const reactionsOn = async (actor: GraphqlActor, roomId: string, eventId: string) =>
  (await relationsOf(actor, roomId, eventId, 'm.annotation')).map(e => ({
    id: e.event_id,
    key: e.content['m.relates_to']?.key as string,
    sender: e.sender,
  }));

// ── forum ──────────────────────────────────────────────────────────────────────────────────────────────────

export const forumId = async () =>
  unwrap(
    await execute<{ config: { pointers: { forumSpace: string } } }>(
      'query ForumPointer { config { pointers { forumSpace } } }',
      {},
      'anonymous'
    ),
    'forum pointer'
  ).config.pointers.forumSpace;

export type ForumCategoryView = { id: string; handle: string; archived?: boolean | null; can: { privileges: string[] } };

export const forumCategories = async (actor: GraphqlActor = TestUser.GLOBAL_ADMIN): Promise<ForumCategoryView[]> => {
  const node = unwrap(await readForum(await forumId(), actor), 'forum').node as { categories?: ForumCategoryView[] };
  return node.categories ?? [];
};

export const categoryId = async (handle: string) => {
  const category = (await forumCategories()).find(c => c.handle === handle);
  if (!category) throw new Error(`no forum category ${handle}`);
  return category.id;
};

/** Discussions (posts) of a category. */
export const categoryDiscussions = async (handle: string, actor: GraphqlActor = TestUser.GLOBAL_ADMIN) => {
  const node = unwrap(await readForum(await categoryId(handle), actor), `category ${handle}`).node as {
    posts?: { id: string; handle: string; about: { displayName: string } }[];
  };
  return node.posts ?? [];
};

/** Creates a discussion (a post in a forum category; its title must be unique in the forum). */
export const createDiscussion = async (
  title: string,
  actor: GraphqlActor = TestUser.GLOBAL_ADMIN,
  categoryHandle = 'other',
  description?: string
) => createPost({ parent: await categoryId(categoryHandle), displayName: title, description }, actor);

export const deleteDiscussion = (id: string, actor: GraphqlActor = TestUser.GLOBAL_ADMIN) => deletePost(id, actor);
