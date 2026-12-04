import { Audience, matrixUserId, TestScenarioFactory, TestUser, TestUserManager, type ScenarioSpace } from '@alkemio/tests-lib';
import { removeMessage, sendMessage, updatesRoomOf, visibleMessages } from '../communication.params';
import { clientFor } from '../conversations/conversation.request.params';

/**
 * Community updates on Phoenix: every space has an UPDATES room (a child of the space's Matrix space, named after
 * the space; communication.params `updatesRoomOf`). Admins post, members read; a RESTRICTED space's room is
 * unreadable to non-members (403 M_FORBIDDEN "not a readable room", the legacy neutral refusal on
 * `lookup.space.community`), a PUBLIC space's is readable by any registered user. The legacy "privacy mode" switch is
 * the space `audience`, so each case builds a space with the audience it needs.
 */
const members = [
  TestUser.SPACE_MEMBER,
  TestUser.SPACE_ADMIN,
  TestUser.SUBSPACE_MEMBER,
  TestUser.SUBSPACE_ADMIN,
  TestUser.SUBSUBSPACE_MEMBER,
  TestUser.SUBSUBSPACE_ADMIN,
];
const scenario = async (name: string, audience: Audience) => {
  const space = (
    await TestScenarioFactory.createBaseScenario({
      name,
      space: { audience, community: { admins: [TestUser.SPACE_ADMIN], members } },
    })
  ).space!;
  return { space, room: await updatesRoomOf(space, `${name} L0`) };
};
const readUpdates = async (actor: TestUser, room: string) => {
  const res = await clientFor(actor).request('GET', `/v3/rooms/${encodeURIComponent(room)}/messages?dir=b&limit=50`);
  return {
    status: res.status,
    errcode: res.errcode,
    messages: ((res.body?.chunk ?? []) as any[])
      .filter(e => e.type === 'm.room.message' && !e.unsigned?.redacted_because)
      .map(e => ({ id: e.event_id, message: e.content.body, sender: e.sender })),
  };
};
const gaMatrixId = async () => matrixUserId(await TestUserManager.id(TestUser.GLOBAL_ADMIN));

describe('Communities', () => {
  describe('Community updates - read access', () => {
    let restricted: { space: ScenarioSpace; room: string };
    let open: { space: ScenarioSpace; room: string };
    let restrictedMessageId = '';
    let openMessageId = '';

    beforeAll(async () => {
      restricted = await scenario('community-updates-private', Audience.Restricted);
      open = await scenario('community-updates-public', Audience.Public);
      restrictedMessageId = await sendMessage(TestUser.GLOBAL_ADMIN, restricted.room, 'test');
      openMessageId = await sendMessage(TestUser.GLOBAL_ADMIN, open.room, 'test');
    });

    test('community updates - PRIVATE space - read access - sender / reader (member) / reader (not member)', async () => {
      const expected = [{ id: restrictedMessageId, message: 'test', sender: await gaMatrixId() }];
      expect((await readUpdates(TestUser.GLOBAL_ADMIN, restricted.room)).messages).toEqual(expected);
      expect((await readUpdates(TestUser.SPACE_MEMBER, restricted.room)).messages).toEqual(expected);

      const nonMember = await readUpdates(TestUser.NON_SPACE_MEMBER, restricted.room);
      expect(nonMember.status).toBe(403);
      expect(nonMember.errcode).toBe('M_FORBIDDEN');
      expect(nonMember.messages).toEqual([]);
    });

    test('community updates - NOT PRIVATE space - read access - sender / reader (member) / reader (not member)', async () => {
      const expected = [{ id: openMessageId, message: 'test', sender: await gaMatrixId() }];
      expect((await readUpdates(TestUser.GLOBAL_ADMIN, open.room)).messages).toEqual(expected);
      expect((await readUpdates(TestUser.SPACE_MEMBER, open.room)).messages).toEqual(expected);
      expect((await readUpdates(TestUser.NON_SPACE_MEMBER, open.room)).messages).toEqual(expected);
    });
  });

  describe('Community updates - create / delete', () => {
    let room = '';
    beforeAll(async () => {
      room = (await scenario('community-updates-crud', Audience.Restricted)).room;
    });

    test('should create community update', async () => {
      const messageId = await sendMessage(TestUser.GLOBAL_ADMIN, room, 'test');

      expect((await readUpdates(TestUser.GLOBAL_ADMIN, room)).messages).toEqual([
        { id: messageId, message: 'test', sender: await gaMatrixId() },
      ]);
      // A member reads updates but cannot post one.
      const byMember = await clientFor(TestUser.SPACE_MEMBER).sendEvent(room, 'm.room.message', { msgtype: 'm.text', body: 'x' });
      expect(byMember.status).toBe(403);

      expect((await removeMessage(TestUser.GLOBAL_ADMIN, room, messageId)).status).toBe(200);
    });

    test('should delete community update', async () => {
      const messageId = await sendMessage(TestUser.GLOBAL_ADMIN, room, 'test');

      expect((await removeMessage(TestUser.GLOBAL_ADMIN, room, messageId)).status).toBe(200);

      expect((await visibleMessages(TestUser.GLOBAL_ADMIN, room)).map(m => m.eventId)).not.toContain(messageId);
      expect((await readUpdates(TestUser.GLOBAL_ADMIN, room)).messages).toHaveLength(0);
    });
  });
});
