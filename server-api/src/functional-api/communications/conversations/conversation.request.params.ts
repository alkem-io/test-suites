import {
  matrixClient,
  matrixUserId,
  resolveActorCookie,
  testConfig,
  type GraphqlActor,
  type MatrixClient,
  type MatrixEvent,
} from '@alkemio/tests-lib';

/**
 * One Matrix client (one device / client instance) per actor: core limits the active client instances of a user
 * ("too many active chat tabs", errcode io.alkemio.client_instance_limit), so a spec must not open a new one per call.
 */
const clients = new Map<unknown, MatrixClient>();
export const clientFor = (actor: GraphqlActor): MatrixClient => {
  const key = typeof actor === 'object' && actor && 'session' in actor ? (actor as { session: unknown }).session : actor;
  let client = clients.get(key);
  if (!client) clients.set(key, (client = matrixClient(actor)));
  return client;
};

/**
 * Conversations on Phoenix are native Matrix rooms served by core (lib domain/matrix.ts) — there is no conversation
 * GraphQL surface. A DIRECT conversation is `createRoom` with one invitee (`is_direct`), a GROUP one `private_chat`
 * with up to 100 people; participants are joined at creation. Legacy mutation → Matrix C-S call:
 * - createConversation → POST /v3/createRoom (the room id is the conversation id);
 * - updateConversation(displayName) → PUT /v3/rooms/{id}/state/m.room.name; avatarUrl → state m.room.avatar (the mxc:// address of
 *   uploaded media only);
 * - addConversationMember → POST /v3/rooms/{id}/invite; removeConversationMember → POST /v3/rooms/{id}/kick;
 * - leaveConversation → POST /v3/rooms/{id}/leave; conversations → one /sync (joined rooms);
 * - sendMessageToRoom → PUT /v3/rooms/{id}/send/m.room.message.
 * Matrix refusals are HTTP statuses with an errcode (403 M_FORBIDDEN, 400 M_INVALID_PARAM, 401 M_MISSING_TOKEN).
 */
const room = (roomId: string) => encodeURIComponent(roomId);

export const createConversation = (actor: GraphqlActor, invite: string[], options: { isDirect?: boolean; name?: string } = {}) =>
  clientFor(actor).createRoomRaw({ invite, ...options });

export const renameConversation = (actor: GraphqlActor, roomId: string, name: string) =>
  clientFor(actor).request('PUT', `/v3/rooms/${room(roomId)}/state/m.room.name/`, { name });

export const setConversationAvatar = (actor: GraphqlActor, roomId: string, url: string) =>
  clientFor(actor).request('PUT', `/v3/rooms/${room(roomId)}/state/m.room.avatar/`, { url });

const UPLOAD_INSTANCE = '11111111-1111-4111-8111-111111111111';

/** A 1×1 PNG. */
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

/**
 * Uploads a picture as Matrix media (POST /_matrix/media/v3/upload) and answers its `mxc://` address — the only kind
 * of address a room avatar takes on Phoenix (any other URL: 400 M_INVALID_PARAM "invalid room avatar URL").
 */
export const uploadConversationPicture = async (actor: GraphqlActor): Promise<string> => {
  const cookie = await resolveActorCookie(actor);
  const response = await fetch(`${testConfig.baseUrl}/_matrix/media/v3/upload?filename=avatar.png`, {
    method: 'POST',
    headers: {
      origin: testConfig.baseUrl,
      'x-alkemio-client': 'web',
      // Media upload asks for a client instance; one fixed id for all uploads keeps every user at one extra instance.
      'x-alkemio-client-instance': UPLOAD_INSTANCE,
      'content-type': 'image/png',
      ...(cookie ? { cookie } : {}),
    },
    body: PIXEL,
  });
  if (response.status !== 200) throw new Error(`media upload: ${response.status} ${(await response.text()).slice(0, 300)}`);
  return ((await response.json()) as { content_uri: string }).content_uri;
};

/** The avatar address of a conversation as `actor` sees it in one sync (undefined when it has none). */
export const conversationAvatar = async (actor: GraphqlActor, roomId: string): Promise<string | undefined> => {
  const joined = (await clientFor(actor).sync()).rooms?.join?.[roomId];
  const events = [...((joined?.state?.events ?? []) as MatrixEvent[]), ...((joined?.timeline?.events ?? []) as MatrixEvent[])];
  return [...events].reverse().find(e => e.type === 'm.room.avatar')?.content?.url || undefined;
};

export const addConversationMember = async (actor: GraphqlActor, roomId: string, actorId: string) =>
  clientFor(actor).request('POST', `/v3/rooms/${room(roomId)}/invite`, { user_id: await matrixUserId(actorId) });

export const removeConversationMember = async (actor: GraphqlActor, roomId: string, actorId: string) =>
  clientFor(actor).request('POST', `/v3/rooms/${room(roomId)}/kick`, { user_id: await matrixUserId(actorId) });

export const leaveConversation = (actor: GraphqlActor, roomId: string) => clientFor(actor).leave(roomId);

export type ConversationView = { roomId: string; name?: string; members: string[] };

/** The conversations `actor` sees, from one sync: joined rooms with their name and joined members (Matrix ids). */
export const myConversations = async (actor: GraphqlActor): Promise<ConversationView[]> => {
  const sync = await clientFor(actor).sync();
  return Object.entries(sync.rooms?.join ?? {}).map(([roomId, r]) => {
    const state = [...((r?.state?.events ?? []) as MatrixEvent[]), ...((r?.timeline?.events ?? []) as MatrixEvent[])];
    const membership = new Map<string, string>();
    for (const e of state) if (e.type === 'm.room.member' && e.state_key) membership.set(e.state_key, e.content.membership);
    return {
      roomId,
      name: [...state].reverse().find(e => e.type === 'm.room.name')?.content?.name,
      members: [...membership].filter(([, m]) => m === 'join').map(([id]) => id),
    };
  });
};

/** Joined members (Matrix ids) of a room, read by `actor`. */
export const joinedMembers = async (actor: GraphqlActor, roomId: string) =>
  (await clientFor(actor).members(roomId)).chunk
    .filter(e => e.content.membership === 'join')
    .map(e => e.state_key as string);

/** The ids of the rooms `actor` has marked direct (`m.direct` account data). */
export const directRoomIds = async (actor: GraphqlActor): Promise<string[]> => {
  const sync = (await clientFor(actor).sync()) as any;
  const direct = (sync.account_data?.events ?? []).find((e: MatrixEvent) => e.type === 'm.direct');
  return Object.values((direct?.content ?? {}) as Record<string, string[]>).flat();
};

export const sendMessageToConversation = (actor: GraphqlActor, roomId: string, text: string) =>
  clientFor(actor).sendMessage(roomId, text);
