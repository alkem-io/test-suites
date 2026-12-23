// server-go#391 — a member removed from a conversation and added back keeps the room after a reload.
//
// The defect: adding a person wrote the grant but no member event, so the last `m.room.member` event for them in the
// room's timeline stayed the old `leave`. An initial sync (a reload) put the room under `join`, and a client that then
// applied the timeline ended on `leave` and dropped the room. The oracle below is that replay: state first, timeline
// after, the last member event wins — the same order a Matrix client applies them in.
import { matrixUserId, registerTestUser, type MatrixEvent, type TestUserAccount } from '@alkemio/tests-lib';
import {
  addConversationMember,
  clientFor,
  createConversation,
  leaveConversation,
  removeConversationMember,
} from './conversation.request.params';
import { pollUntil } from './conversation-events.helpers';

describe('A re-added member stays joined after a reload (server-go#391)', () => {
  const runId = `${Date.now()}`;
  let A: TestUserAccount;
  let B: TestUserAccount;
  let C: TestUserAccount;
  let cMatrixId: string;
  const as = (u: TestUserAccount) => ({ session: u.session });

  beforeAll(async () => {
    [A, B, C] = await Promise.all(['crra-a', 'crra-b', 'crra-c'].map(prefix => registerTestUser({ prefix })));
    cMatrixId = await matrixUserId(C.id);
  });

  const rooms: string[] = [];
  const setupGroup = async (label: string) => {
    const res = await createConversation(as(A), [B.id, C.id], { isDirect: false, name: `${label} ${runId}` });
    expect(res.status).toBe(200);
    rooms.push(res.body.room_id);
    return res.body.room_id as string;
  };

  // The shared teardown removes Spaces, not rooms: every member leaves each room this file made. A member who is
  // already out is answered with a refusal, which is fine here.
  afterAll(async () => {
    for (const roomId of rooms) for (const user of [C, B, A]) await leaveConversation(as(user), roomId).catch(() => undefined);
  });

  const isMemberEventOfC = (e: MatrixEvent) => e.type === 'm.room.member' && e.state_key === cMatrixId;

  /** C's member events in the room's history as B reads it, oldest first. */
  const memberEventsOfC = async (roomId: string) =>
    // `messages` answers newest first; reversed it is the server's own order, with no tie on equal timestamps.
    (await clientFor(as(B)).messages(roomId, 50)).reverse().filter(isMemberEventOfC);

  const waitForMembershipOfC = (roomId: string, membership: string, count: number) =>
    pollUntil(
      async () => {
        const events = (await memberEventsOfC(roomId)).filter(e => e.content.membership === membership);
        return events.length >= count ? events : undefined;
      },
      () => `C has fewer than ${count} "${membership}" member event(s) after 30000 ms`
    );

  /**
   * What a client holds for C after a reload: one initial sync of `viewer`, the room's state applied first and its
   * timeline after, the last member event winning. `listed` says whether the sync puts the room under `join` at all.
   */
  const afterReload = async (viewer: TestUserAccount, roomId: string) => {
    const joined = (await clientFor(as(viewer)).sync()).rooms?.join?.[roomId];
    const events = [...((joined?.state?.events ?? []) as MatrixEvent[]), ...((joined?.timeline?.events ?? []) as MatrixEvent[])];
    const last = events.filter(isMemberEventOfC).pop();
    return { listed: Boolean(joined), membership: last?.content.membership as string | undefined, last };
  };

  const departures = [
    { row: 'removed', depart: (roomId: string) => removeConversationMember(as(A), roomId, C.id) },
    { row: 'left', depart: (roomId: string) => leaveConversation(as(C), roomId) },
  ];

  describe.each(departures)('C $row, then added back (ST: joined -> left -> joined)', ({ row, depart }) => {
    let roomId: string;
    let nameBefore: string | undefined;

    beforeAll(async () => {
      roomId = await setupGroup(`RA ${row}`);
      nameBefore = (await clientFor(as(B)).members(roomId)).chunk.find(isMemberEventOfC)?.content.displayname;
      expect((await depart(roomId)).status).toBe(200);
      await waitForMembershipOfC(roomId, 'leave', 1);
      // Control: the departure really took effect, so the re-add below is what restores the room.
      expect((await afterReload(C, roomId)).listed, 'the room in the departed member’s sync').toBe(false);
      expect((await addConversationMember(as(A), roomId, C.id)).status).toBe(200);
    });

    test(`RA-1 (${row}) — the re-added member’s reload lists the room and ends on "join"`, async () => {
      const view = await afterReload(C, roomId);
      expect(view.listed, 'the room under rooms.join for the re-added member').toBe(true);
      expect(view.membership, 'the last member event for C that the reload carries').toBe('join');
    });

    test(`RA-2 (${row}) — another member’s reload ends on "join" for the re-added member`, async () => {
      const view = await afterReload(B, roomId);
      expect(view.listed).toBe(true);
      expect(view.membership, 'the last member event for C that B’s reload carries').toBe('join');
    });

    test(`RA-3 (${row}) — the room’s history records the return as a join after the leave`, async () => {
      const events = await memberEventsOfC(roomId);
      const memberships = events.map(e => e.content.membership);
      expect(memberships.at(-1), `C's member events in order: ${memberships.join(', ')}`).toBe('join');
      expect(memberships).toContain('leave');
    });

    test(`RA-4 (${row}) — the join names the member, so a client does not fall back to the user id`, async () => {
      const join = (await memberEventsOfC(roomId)).at(-1)!;
      expect(nameBefore, 'the name C carried before leaving (set-up)').toBeTruthy();
      expect(join.content.displayname).toBe(nameBefore);
    });

    test(`RA-5 (${row}) — the re-added member sends again and the others read it`, async () => {
      const text = `RA5-${row}-${runId}`;
      const sent = await clientFor(as(C)).sendEvent(roomId, 'm.room.message', { msgtype: 'm.text', body: text });
      expect(sent.status).toBe(200);
      expect((await clientFor(as(B)).textMessages(roomId)).map(m => m.body)).toContain(text);
    });

    test(`RA-6 (${row}) — adding a member who is already joined records no second join`, async () => {
      const joinsBefore = (await memberEventsOfC(roomId)).filter(e => e.content.membership === 'join').length;
      // Accepted, not refused: the member is already in, and the add changes nothing.
      expect((await addConversationMember(as(A), roomId, C.id)).status).toBe(200);
      // Something to wait on that comes after the second add: a message by A, read by B.
      const marker = `RA6-${row}-${runId}`;
      await clientFor(as(A)).sendMessage(roomId, marker);
      await pollUntil(
        async () => ((await clientFor(as(B)).textMessages(roomId)).some(m => m.body === marker) ? true : undefined),
        () => 'the marker message did not arrive within 30000 ms'
      );
      const joinsAfter = (await memberEventsOfC(roomId)).filter(e => e.content.membership === 'join').length;
      expect(joinsAfter).toBe(joinsBefore);
      expect((await afterReload(C, roomId)).membership).toBe('join');
    });
  });
});
