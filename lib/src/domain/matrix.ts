import { randomUUID } from 'node:crypto';
import { testConfig } from '../config/config';
import { resolveActorCookie, type GraphqlActor } from '../client/actor';
import { execute, unwrap } from '../client/graphql';
import { PlatformConfigDocument } from '../generated/graphql';

/**
 * Messaging on Phoenix is native Matrix served by core (no Synapse, no matrix-adapter): comments, updates, direct
 * and group chats, forum discussions are all rooms, read and written through the Matrix client-server API.
 * GraphQL only carries room cards (`Post.room { id kind messageCount can }`).
 *
 * The web client authenticates to `/_matrix/client` with its platform session cookie, a same-origin `Origin`, and
 * an `X-Alkemio-Client-Instance` UUID (one per tab; the device id derives from it) — no Matrix login, no access
 * token (phoenix specs/000-domain-model/native-messaging/cs-subset-design.md, "Platform-session device authority").
 *
 * Identifiers: room `!<room uuid>:<serverName>`, user `@<actor uuid>:<serverName>`, event `$<message uuid>`.
 */

let serverNamePromise: Promise<string> | undefined;

/** The Matrix server name of the stack (`config.matrix.serverName`). */
export const matrixServerName = (): Promise<string> => {
  if (!serverNamePromise) {
    serverNamePromise = execute(PlatformConfigDocument, {}, 'anonymous').then(
      r => unwrap(r, 'config').config.matrix.serverName,
    );
    serverNamePromise.catch(() => (serverNamePromise = undefined));
  }
  return serverNamePromise;
};

export const matrixRoomId = async (roomUuid: string) => `!${roomUuid}:${await matrixServerName()}`;
export const matrixUserId = async (actorUuid: string) => `@${actorUuid}:${await matrixServerName()}`;
/** The UUID inside a Matrix room/user/event id. */
export const uuidOf = (matrixId: string) => matrixId.replace(/^[!@$]/, '').split(':')[0];

export type MatrixResponse<T = any> = { status: number; body: T; errcode?: string };

export type MatrixEvent = {
  event_id: string;
  type: string;
  sender: string;
  origin_server_ts: number;
  content: Record<string, any>;
  state_key?: string;
  unsigned?: Record<string, any>;
};

/**
 * One client instance ("tab") per platform session. Core admits at most 30 instances per session within 72 hours
 * (server-go internal/config/policy.go, matrix.session.max_devices / device_idle) and answers the next one 403
 * `io.alkemio.client_instance_limit` "too many active chat tabs". The shared personas keep one session for a whole
 * run, so a new instance per `matrixClient()` call exhausted the limit late in a long run
 * (callout/lock-state/close-state-callouts, full nightly run of 2026-12-14).
 */
const sessionInstances = new Map<string, string>();
const instanceFor = (cookie: string) => {
  let instance = sessionInstances.get(cookie);
  if (!instance) sessionInstances.set(cookie, (instance = randomUUID()));
  return instance;
};

/** A Matrix client acting as one platform actor. */
export class MatrixClient {
  private readonly ownInstance?: string;

  /** `separateTab`: an instance of its own, for a case that needs two tabs of one session. */
  constructor(
    private readonly actor: GraphqlActor,
    options: { separateTab?: boolean } = {}
  ) {
    if (options.separateTab) this.ownInstance = randomUUID();
  }

  async request<T = any>(method: string, path: string, body?: unknown): Promise<MatrixResponse<T>> {
    const cookie = await resolveActorCookie(this.actor);
    const response = await fetch(`${testConfig.baseUrl}/_matrix/client${path}`, {
      method,
      headers: {
        origin: testConfig.baseUrl,
        'x-alkemio-client': 'web',
        'x-alkemio-client-instance': this.ownInstance ?? instanceFor(cookie ?? ''),
        ...(cookie ? { cookie } : {}),
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    let parsed: any = text;
    try {
      parsed = text ? JSON.parse(text) : {};
    } catch {
      /* not JSON */
    }
    return { status: response.status, body: parsed as T, errcode: parsed?.errcode };
  }

  private async ok<T = any>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await this.request<T>(method, path, body);
    if (res.status >= 400) throw new Error(`Matrix ${method} ${path}: ${res.status} ${JSON.stringify(res.body).slice(0, 300)}`);
    return res.body;
  }

  whoami() {
    return this.ok<{ user_id: string; device_id: string }>('GET', '/v3/account/whoami');
  }

  private static room(roomId: string) {
    return encodeURIComponent(roomId);
  }

  /** Sends any event; returns the raw response (status + errcode) so refusals can be asserted. */
  sendEvent(roomId: string, type: string, content: Record<string, unknown>) {
    return this.request<{ event_id: string }>(
      'PUT',
      `/v3/rooms/${MatrixClient.room(roomId)}/send/${encodeURIComponent(type)}/${randomUUID()}`,
      content,
    );
  }

  /** Posts a text message (optionally markdown-free HTML) and returns its event id. */
  async sendMessage(roomId: string, text: string, options: { replyTo?: string; threadRoot?: string } = {}) {
    const content: Record<string, unknown> = { msgtype: 'm.text', body: text };
    if (options.threadRoot) {
      content['m.relates_to'] = {
        rel_type: 'm.thread',
        event_id: options.threadRoot,
        is_falling_back: !options.replyTo,
        'm.in_reply_to': { event_id: options.replyTo ?? options.threadRoot },
      };
    } else if (options.replyTo) {
      content['m.relates_to'] = { 'm.in_reply_to': { event_id: options.replyTo } };
    }
    const res = await this.sendEvent(roomId, 'm.room.message', content);
    if (res.status >= 400) throw new Error(`send to ${roomId}: ${res.status} ${JSON.stringify(res.body)}`);
    return res.body.event_id;
  }

  async editMessage(roomId: string, eventId: string, text: string) {
    const res = await this.sendEvent(roomId, 'm.room.message', {
      msgtype: 'm.text',
      body: `* ${text}`,
      'm.new_content': { msgtype: 'm.text', body: text },
      'm.relates_to': { rel_type: 'm.replace', event_id: eventId },
    });
    if (res.status >= 400) throw new Error(`edit in ${roomId}: ${res.status} ${JSON.stringify(res.body)}`);
    return res.body.event_id;
  }

  async react(roomId: string, eventId: string, key: string) {
    const res = await this.sendEvent(roomId, 'm.reaction', {
      'm.relates_to': { rel_type: 'm.annotation', event_id: eventId, key },
    });
    if (res.status >= 400) throw new Error(`react in ${roomId}: ${res.status} ${JSON.stringify(res.body)}`);
    return res.body.event_id;
  }

  /** Deletes (redacts) a message; returns the raw response so a refused delete can be asserted. */
  redact(roomId: string, eventId: string, reason?: string) {
    return this.request<{ event_id: string }>(
      'PUT',
      `/v3/rooms/${MatrixClient.room(roomId)}/redact/${encodeURIComponent(eventId)}/${randomUUID()}`,
      reason ? { reason } : {},
    );
  }

  /** Newest-first room history (`dir=b`). */
  async messages(roomId: string, limit = 50): Promise<MatrixEvent[]> {
    const body = await this.ok<{ chunk: MatrixEvent[] }>(
      'GET',
      `/v3/rooms/${MatrixClient.room(roomId)}/messages?dir=b&limit=${limit}`,
    );
    return body.chunk;
  }

  /** Only the `m.room.message` events, oldest first, with their text. */
  async textMessages(roomId: string, limit = 50) {
    return (await this.messages(roomId, limit))
      .filter(e => e.type === 'm.room.message' && !e.unsigned?.redacted_because)
      .reverse()
      .map(e => ({ eventId: e.event_id, sender: e.sender, body: String(e.content.body ?? ''), event: e }));
  }

  members(roomId: string) {
    return this.ok<{ chunk: MatrixEvent[] }>('GET', `/v3/rooms/${MatrixClient.room(roomId)}/members`);
  }

  /**
   * Creates a direct chat (one invitee, preset trusted_private_chat, `is_direct`) or a group chat (preset
   * private_chat; at most 100 people, FC-C8); returns the room id. Participants are joined at creation — there is
   * no invite/join step (`/join` is not served). A direct chat is unique per pair: a second one is refused with
   * 403 "direct conversation already exists".
   */
  async createRoom(options: { invite: string[]; isDirect?: boolean; name?: string }) {
    const res = await this.createRoomRaw(options);
    if (res.status >= 400) throw new Error(`createRoom: ${res.status} ${JSON.stringify(res.body)}`);
    return res.body.room_id;
  }

  async createRoomRaw(options: { invite: string[]; isDirect?: boolean; name?: string }) {
    const invite = await Promise.all(options.invite.map(id => (id.startsWith('@') ? id : matrixUserId(id))));
    const direct = options.isDirect ?? invite.length === 1;
    return this.request<{ room_id: string }>('POST', '/v3/createRoom', {
      invite,
      ...(direct ? { is_direct: true, preset: 'trusted_private_chat' } : { preset: 'private_chat' }),
      ...(options.name ? { name: options.name } : {}),
    });
  }

  /** Not served by Phoenix (404 M_UNRECOGNIZED): participants are joined at creation. */
  join(roomId: string) {
    return this.request('POST', `/v3/join/${MatrixClient.room(roomId)}`, {});
  }

  leave(roomId: string) {
    return this.request('POST', `/v3/rooms/${MatrixClient.room(roomId)}/leave`, {});
  }

  /** One sync (no long-poll by default). */
  sync(options: { since?: string; timeoutMs?: number } = {}) {
    const q = new URLSearchParams({ timeout: String(options.timeoutMs ?? 0) });
    if (options.since) q.set('since', options.since);
    return this.ok<{ next_batch: string; rooms?: { join?: Record<string, any>; invite?: Record<string, any> } }>(
      'GET',
      `/v3/sync?${q}`,
    );
  }

  /** Ids of the rooms the actor has joined, from one sync. */
  async joinedRooms(): Promise<string[]> {
    return Object.keys((await this.sync()).rooms?.join ?? {});
  }

  readMarker(roomId: string, eventId: string) {
    return this.request('POST', `/v3/rooms/${MatrixClient.room(roomId)}/read_markers`, {
      'm.fully_read': eventId,
      'm.read': eventId,
    });
  }
}

export const matrixClient = (actor: GraphqlActor, options: { separateTab?: boolean } = {}) =>
  new MatrixClient(actor, options);
