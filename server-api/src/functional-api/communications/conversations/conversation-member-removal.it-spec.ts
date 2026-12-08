// server#6329 — removal revokes access (cases N-1, N-1b, N-2, N-3). Plan: conversations-test-plan.md.
//
// Phoenix: a group conversation is a native Matrix room; removing a member is POST /v3/rooms/{id}/kick by a member
// with the power (the creator), and every event (the removal, later messages) reaches clients over Matrix /sync
// (conversation-events.helpers.ts) — the legacy `conversationEvents` GraphQL subscription does not exist (WP-LIVE1).
import { matrixUserId, registerTestUser, type TestUserAccount } from '@alkemio/tests-lib';
import { createConversation, joinedMembers, removeConversationMember, renameConversation, clientFor } from './conversation.request.params';
import { listen, membership, settledEvents, textMessage, waitForEvents, type Listener } from './conversation-events.helpers';

describe('Removal revokes access (server#6329)', () => {
  const runId = `${Date.now()}`;
  let A: TestUserAccount;
  let B: TestUserAccount;
  let C: TestUserAccount;
  let roomId: string;
  let subA: Listener;
  let subB: Listener;
  let subC: Listener;
  const as = (u: TestUserAccount) => ({ session: u.session });
  const t1 = `T1-before-removal-${runId}`;
  const t2 = `T2-after-removal-${runId}`;
  const t3 = `T3-removed-member-attempt-${runId}`;
  let sendBefore: number;
  let readBefore: number;

  beforeAll(async () => {
    [A, B, C] = await Promise.all(['crm-a', 'crm-b', 'crm-c'].map(prefix => registerTestUser({ prefix })));
    const created = await createConversation(as(A), [B.id, C.id], { isDirect: false, name: `Removal revokes access ${runId}` });
    expect(created.status).toBe(200);
    roomId = created.body.room_id;
    [subA, subB, subC] = await Promise.all([A, B, C].map(u => listen(as(u))));

    // Pre-removal controls: C can send and read.
    sendBefore = (await clientFor(as(C)).sendEvent(roomId, 'm.room.message', { msgtype: 'm.text', body: t1 })).status;
    readBefore = (await clientFor(as(C)).request('GET', `/v3/rooms/${encodeURIComponent(roomId)}/messages?dir=b&limit=5`)).status;

    expect((await removeConversationMember(as(A), roomId, C.id)).status).toBe(200);
  });

  test('N-1 — MEMBER_REMOVED reaches the remaining and the removed member exactly once', async () => {
    const cLeft = membership(roomId, await matrixUserId(C.id), 'leave');
    for (const sub of [subA, subB, subC]) await waitForEvents(sub, cLeft);
    for (const [label, sub] of [['A', subA], ['B', subB], ['C', subC]] as const) {
      expect(await settledEvents(sub, cLeft, 1_000), label).toHaveLength(1);
    }
  });

  test('N-1b — the MEMBER_REMOVED payload reflects the post-removal state', async () => {
    expect((await joinedMembers(as(A), roomId)).sort()).toEqual([await matrixUserId(A.id), await matrixUserId(B.id)].sort());
  });

  test('N-3 — a message sent after removal reaches the remaining member, never the removed one', async () => {
    await clientFor(as(A)).sendMessage(roomId, t2);
    await waitForEvents(subB, textMessage(roomId, t2));
    expect(await settledEvents(subC, textMessage(roomId, t2))).toEqual([]);
    const history = await clientFor(as(B)).textMessages(roomId);
    expect(history.map(m => m.body)).toEqual(expect.arrayContaining([t1, t2]));
  });

  test('N-2 — removed member loses privileges, remaining member keeps them (DT)', async () => {
    // Before removal (controls).
    expect(sendBefore).toBe(200);
    expect(readBefore).toBe(200);
    // After removal: C cannot send, read or rename; B still can.
    const cSend = await clientFor(as(C)).sendEvent(roomId, 'm.room.message', { msgtype: 'm.text', body: t3 });
    expect(cSend.status).toBe(403);
    const cRead = await clientFor(as(C)).request('GET', `/v3/rooms/${encodeURIComponent(roomId)}/messages?dir=b&limit=5`);
    expect(cRead.status).toBe(403);
    expect((await renameConversation(as(C), roomId, 'by removed member')).status).toBe(403);
    const bSend = await clientFor(as(B)).sendEvent(roomId, 'm.room.message', { msgtype: 'm.text', body: `B-${runId}` });
    expect(bSend.status).toBe(200);
    expect((await clientFor(as(B)).textMessages(roomId)).map(m => m.body)).not.toContain(t3);
  });
});
