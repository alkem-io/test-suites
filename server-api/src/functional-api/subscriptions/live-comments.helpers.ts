import { matrixClient, type GraphqlActor, type MatrixClient, type MatrixEvent } from '@alkemio/tests-lib';

/**
 * Live comment delivery on Phoenix: a post's comments are a native Matrix room. Client-web syncs conversations by
 * default and other rooms on demand (phoenix specs/000-domain-model/native-messaging/content-room-design.md §2,
 * S27-MATRIX-ONE-ADMISSION): the on-demand path is a MSC4186 (simplified sliding sync) `room_subscriptions`
 * entry. This replaces the legacy `roomEvents` GraphQL subscription. A "subscriber" is a sliding-sync position
 * taken with the room subscribed, before the comments are sent.
 */
const SLIDING_SYNC = '/unstable/org.matrix.simplified_msc3575/sync';

/** A sliding-sync position is bound to its device (the client instance), so a receiver keeps its one client. */
export type LiveReceiver = { client: MatrixClient; roomId: string; pos: string };

const slidingSync = async (client: MatrixClient, roomId: string, pos?: string, timeoutMs = 0) => {
  const q = new URLSearchParams({ timeout: String(timeoutMs) });
  if (pos) q.set('pos', pos);
  const res = await client.request('POST', `${SLIDING_SYNC}?${q}`, {
    room_subscriptions: { [roomId]: { timeline_limit: 50, required_state: [] } },
  });
  if (res.status !== 200) throw new Error(`sliding sync: ${res.status} ${JSON.stringify(res.body).slice(0, 300)}`);
  return res.body as { pos: string; rooms?: Record<string, { timeline?: MatrixEvent[] }> };
};

export const startReceiving = async (actor: GraphqlActor, roomId: string): Promise<LiveReceiver> => {
  const client = matrixClient(actor);
  return { client, roomId, pos: (await slidingSync(client, roomId)).pos };
};

/** Long-polls from the receiver's position until `count` new text messages arrived in its room (or timeout). */
export const receivedMessages = async (receiver: LiveReceiver, count: number, timeoutMs = 20_000) => {
  const received: MatrixEvent[] = [];
  let pos = receiver.pos;
  const deadline = Date.now() + timeoutMs;
  while (received.length < count && Date.now() < deadline) {
    const batch = await slidingSync(receiver.client, receiver.roomId, pos, Math.min(5_000, Math.max(1, deadline - Date.now())));
    pos = batch.pos;
    const events = batch.rooms?.[receiver.roomId]?.timeline ?? [];
    for (const e of events) {
      if (e.type === 'm.room.message' && !received.some(r => r.event_id === e.event_id)) received.push(e);
    }
  }
  return received;
};
