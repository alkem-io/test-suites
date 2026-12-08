// server#6329 — the Matrix half of "removal revokes access" (cases M-1, M-2, M-3). Plan: conversations-test-plan.md.
//
// On Phoenix there is no separate homeserver and no adapter: core serves Matrix natively, so the Matrix membership IS
// the access control (no HARNESS_SYNAPSE_AS_TOKEN, no alias resolution). Removal is POST /v3/rooms/{id}/kick.
import { matrixUserId, registerTestUser, type TestUserAccount } from '@alkemio/tests-lib';
import { createConversation, leaveConversation, removeConversationMember, clientFor } from './conversation.request.params';
import { pollUntil } from './conversation-events.helpers';

describe('Removal revokes access — Matrix side (server#6329)', () => {
  const runId = `${Date.now()}`;
  let A: TestUserAccount;
  let B: TestUserAccount;
  let C: TestUserAccount;
  const as = (u: TestUserAccount) => ({ session: u.session });

  beforeAll(async () => {
    [A, B, C] = await Promise.all(['crmx-a', 'crmx-b', 'crmx-c'].map(prefix => registerTestUser({ prefix })));
  });

  const setupGroup = async (label: string) => {
    const res = await createConversation(as(A), [B.id, C.id], { isDirect: false, name: `${label} ${runId}` });
    expect(res.status).toBe(200);
    return res.body.room_id as string;
  };

  /** C's member event as B sees it (the room roster keeps the leave event). */
  const membershipOf = async (roomId: string, user: TestUserAccount) => {
    const id = await matrixUserId(user.id);
    return (await clientFor(as(B)).members(roomId)).chunk.find(e => e.state_key === id);
  };

  const waitForCToLeave = (roomId: string) =>
    pollUntil(
      async () => {
        const id = await matrixUserId(C.id);
        // The leave is in the room's history even when the roster lists only joined members.
        const events = await clientFor(as(B)).messages(roomId, 50);
        return events.find(e => e.type === 'm.room.member' && e.state_key === id && e.content.membership === 'leave');
      },
      () => 'C did not leave within 30000 ms'
    );

  describe('M-1 — the member leaves the Matrix room through their own account (DT: removal x leave)', () => {
    const rows = [
      { row: 'remove', act: (roomId: string) => removeConversationMember(as(A), roomId, C.id) },
      { row: 'leave', act: (roomId: string) => leaveConversation(as(C), roomId) },
    ];
    test.each(rows)('M-1 ($row) — C ends up left, by their own account; B and A are untouched', async ({ row, act }) => {
      const roomId = await setupGroup(`M-1 ${row}`);
      const aBefore = (await membershipOf(roomId, A))?.content.membership;
      expect((await act(roomId)).status).toBe(200);
      const cAfter = await waitForCToLeave(roomId);
      expect(cAfter.content.membership, "C's membership (not ban, not absent)").toBe('leave');
      // On Phoenix a removal is a native kick, so its leave event is sent by the remover; only the own-leave row
      // is sent by C. (The legacy "sender is C" rule existed because the adapter made C leave through C's account.)
      if (row === 'leave') expect(cAfter.sender).toBe(await matrixUserId(C.id));
      expect((await membershipOf(roomId, B))?.content.membership).toBe('join');
      expect((await membershipOf(roomId, A))?.content.membership).toBe(aBefore);
    });
  });

  test('M-2 — the removed member’s Matrix send is refused (ST: joined -> left)', async () => {
    const roomId = await setupGroup('M-2');
    const before = `M2-before-${runId}`;
    const after = `M2-after-${runId}`;
    expect((await clientFor(as(C)).sendEvent(roomId, 'm.room.message', { msgtype: 'm.text', body: before })).status).toBe(200);
    expect((await removeConversationMember(as(A), roomId, C.id)).status).toBe(200);
    await waitForCToLeave(roomId);
    const sendAfter = await clientFor(as(C)).sendEvent(roomId, 'm.room.message', { msgtype: 'm.text', body: after });
    expect(sendAfter.status).toBe(403);
    expect(sendAfter.errcode).toBe('M_FORBIDDEN');
    const bodies = (await clientFor(as(B)).textMessages(roomId)).map(m => m.body);
    expect(bodies).toContain(before);
    expect(bodies).not.toContain(after);
  });

  test('M-3 — messages after removal are absent from the removed member’s Matrix history', async () => {
    const roomId = await setupGroup('M-3');
    const t1 = `M3-T1-${runId}`;
    const t2 = `M3-T2-${runId}`;
    await clientFor(as(A)).sendMessage(roomId, t1);
    expect((await clientFor(as(C)).textMessages(roomId)).map(m => m.body)).toContain(t1);
    expect((await removeConversationMember(as(A), roomId, C.id)).status).toBe(200);
    await waitForCToLeave(roomId);
    await clientFor(as(A)).sendMessage(roomId, t2);
    const cHistory = await clientFor(as(C)).request('GET', `/v3/rooms/${encodeURIComponent(roomId)}/messages?dir=b&limit=50`);
    const cBodies = cHistory.status === 200 ? (cHistory.body.chunk as any[]).map(e => e.content?.body) : [];
    expect(cBodies).not.toContain(t2);
  });
});
