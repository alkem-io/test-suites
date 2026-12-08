import { type GraphqlActor, type MatrixClient, type MatrixEvent } from '@alkemio/tests-lib';
import { clientFor } from './conversation.request.params';

/**
 * Live conversation events on Phoenix. The legacy `conversationEvents` GraphQL subscription (CONVERSATION_CREATED,
 * MEMBER_ADDED, MEMBER_REMOVED, CONVERSATION_UPDATED, MESSAGE_RECEIVED, MESSAGE_REMOVED, …) does not exist — Phoenix
 * serves no GraphQL subscriptions (WP-LIVE1). Conversations are synced by default through Matrix classic `/sync`,
 * which carries the same facts as room events: `m.room.member` (join / leave), `m.room.name`, `m.room.message` and
 * `m.room.redaction`. A listener is one Matrix client (one device) holding a sync position.
 */
export type Listener = { client: MatrixClient; since: string; seen: { roomId: string; event: MatrixEvent; atMs: number }[] };

export const listen = async (actor: GraphqlActor): Promise<Listener> => {
  const client = clientFor(actor);
  return { client, since: (await client.sync()).next_batch, seen: [] };
};

/** Pulls whatever arrived since the listener's position (one long-poll of up to `timeoutMs`). */
export const pull = async (listener: Listener, timeoutMs = 1_000) => {
  const batch = await listener.client.sync({ since: listener.since, timeoutMs });
  listener.since = batch.next_batch;
  const atMs = Date.now();
  for (const [roomId, room] of Object.entries(batch.rooms?.join ?? {})) {
    // A join and a rename arrive in the batch's `state` section only; a removal or leave arrives in the timeline AND,
    // under another event id, in `state`. Take a state event only when the timeline does not carry that state change.
    const timeline = (room?.timeline?.events ?? []) as MatrixEvent[];
    const stateOnly = ((room?.state?.events ?? []) as MatrixEvent[]).filter(
      st => !timeline.some(t => t.type === st.type && t.state_key === st.state_key)
    );
    const events = [...stateOnly, ...timeline];
    for (const event of events) {
      if (!listener.seen.some(s => s.roomId === roomId && s.event.event_id === event.event_id)) listener.seen.push({ roomId, event, atMs });
    }
  }
  for (const [roomId, room] of Object.entries((batch.rooms as any)?.leave ?? {})) {
    for (const event of ((room as any)?.timeline?.events ?? []) as MatrixEvent[]) listener.seen.push({ roomId, event, atMs });
  }
};

export type EventMatch = (roomId: string, event: MatrixEvent) => boolean;

/** Pulls until at least `count` events match (or the timeout passes); returns the matches. */
export const waitForEvents = async (listener: Listener, match: EventMatch, { count = 1, timeoutMs = 20_000 } = {}) => {
  const deadline = Date.now() + timeoutMs;
  const matches = () => listener.seen.filter(s => match(s.roomId, s.event));
  while (matches().length < count && Date.now() < deadline) {
    await pull(listener, Math.min(5_000, Math.max(1, deadline - Date.now())));
  }
  return matches();
};

/** Pulls for `settleMs` more, then returns every match: for "exactly once" and "never" claims. */
export const settledEvents = async (listener: Listener, match: EventMatch, settleMs = 3_000) => {
  const deadline = Date.now() + settleMs;
  while (Date.now() < deadline) await pull(listener, Math.max(1, deadline - Date.now()));
  return listener.seen.filter(s => match(s.roomId, s.event));
};

export const membership = (roomId: string, stateKey: string, value: string): EventMatch => (r, e) =>
  r === roomId && e.type === 'm.room.member' && e.state_key === stateKey && e.content?.membership === value;

export const roomName = (roomId: string, name: string): EventMatch => (r, e) =>
  r === roomId && e.type === 'm.room.name' && e.content?.name === name;

export const roomAvatar = (roomId: string, url: string): EventMatch => (r, e) =>
  r === roomId && e.type === 'm.room.avatar' && e.content?.url === url;

export const textMessage = (roomId: string, body: string): EventMatch => (r, e) =>
  r === roomId && e.type === 'm.room.message' && e.content?.body === body;

export const redactionOf = (roomId: string, eventId: string): EventMatch => (r, e) =>
  r === roomId && e.type === 'm.room.redaction' && ((e as any).redacts === eventId || e.content?.redacts === eventId);

/** Polls `probe` until it returns a value (or throws `message()` after the timeout). */
export const pollUntil = async <T>(probe: () => Promise<T | undefined>, message: () => string, timeoutMs = 30_000): Promise<T> => {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await probe();
    if (value !== undefined) return value;
    if (Date.now() > deadline) throw new Error(message());
    await new Promise(r => setTimeout(r, 500));
  }
};
