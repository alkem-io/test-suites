import { matrixUserId, registerTestUser, type TestUserAccount } from '@alkemio/tests-lib';
import {
  createConversation,
  directRoomIds,
  joinedMembers,
  leaveConversation,
  myConversations,
  removeConversationMember,
  renameConversation,
  sendMessageToConversation,
  setConversationAvatar,
  uploadConversationPicture,
  conversationAvatar,
  clientFor,
} from './conversation.request.params';

/**
 * Conversations (direct and group chats) on Phoenix: native Matrix rooms (conversation.request.params.ts). Every
 * case uses run-unique throwaway users, because a direct conversation is unique per pair and the shared personas
 * already hold direct chats from other suites.
 */
let A: TestUserAccount;
let B: TestUserAccount;
let C: TestUserAccount;
let D: TestUserAccount;
const as = (u: TestUserAccount) => ({ session: u.session });
const mx = (u: TestUserAccount) => matrixUserId(u.id);
const fresh = (prefix: string) => registerTestUser({ prefix });

beforeAll(async () => {
  [A, B, C, D] = await Promise.all(['conv-a', 'conv-b', 'conv-c', 'conv-d'].map(fresh));
});

const group = async (creator: TestUserAccount, members: TestUserAccount[], name?: string) => {
  const res = await createConversation(as(creator), members.map(m => m.id), { isDirect: false, name });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body.room_id as string;
};

describe('Create Conversation', () => {
  describe('Direct Conversations', () => {
    test('should create a DIRECT conversation between two users', async () => {
      const other = await fresh('conv-dm');
      const res = await createConversation(as(A), [other.id]);
      expect(res.status).toBe(200);
      const roomId = res.body.room_id;
      expect(await joinedMembers(as(A), roomId)).toHaveLength(2);
      expect(await directRoomIds(as(A))).toContain(roomId);
    });

    // FC-MSG-DIRECT-REUSE (CHANGED): a duplicate createRoom for the pair is refused with M_FORBIDDEN and the client
    // opens the existing conversation from m.direct — the pair still has exactly one direct conversation.
    test('should deduplicate DIRECT conversations with the same member', async () => {
      const other = await fresh('conv-dedupe');
      const first = await createConversation(as(A), [other.id]);
      const second = await createConversation(as(A), [other.id]);
      expect(second.status).toBe(403);
      expect(second.errcode).toBe('M_FORBIDDEN');
      const direct = await directRoomIds(as(A));
      expect(direct).toContain(first.body.room_id);
    });

    test('should include both creator and member in DIRECT conversation members', async () => {
      const other = await fresh('conv-dm-members');
      const roomId = (await createConversation(as(A), [other.id])).body.room_id;
      expect((await joinedMembers(as(other), roomId)).sort()).toEqual([await mx(A), await mx(other)].sort());
    });

    test('should have User actor types for DIRECT conversation members', async () => {
      const other = await fresh('conv-dm-types');
      const roomId = (await createConversation(as(A), [other.id])).body.room_id;
      // Matrix user ids are @<actor uuid>:<server>; each member's profile resolves (they are platform users).
      for (const member of await joinedMembers(as(A), roomId)) {
        const profile = await clientFor(as(A)).request('GET', `/v3/profile/${encodeURIComponent(member)}`);
        expect(profile.status, member).toBe(200);
        expect(typeof profile.body.displayname).toBe('string');
      }
    });
  });

  describe('Group Conversations', () => {
    test('should create a GROUP conversation with multiple members', async () => {
      const roomId = await group(A, [B, C]);
      expect((await joinedMembers(as(A), roomId)).sort()).toEqual([await mx(A), await mx(B), await mx(C)].sort());
    });

    // The displayName half. A room is created without a picture (the lib's createRoom takes none); setting one is
    // proved under "Update Conversation".
    test('should create a GROUP conversation with displayName and avatarUrl', async () => {
      const roomId = await group(A, [B, C], 'Group with name');
      expect((await myConversations(as(B))).find(c => c.roomId === roomId)?.name).toBe('Group with name');
    });

    test('should NOT deduplicate GROUP conversations with the same members', async () => {
      const one = await group(A, [B, C]);
      const two = await group(A, [B, C]);
      expect(two).not.toBe(one);
    });

    test('should auto-include creator in GROUP conversation members', async () => {
      const roomId = await group(A, [B, C]);
      expect(await joinedMembers(as(B), roomId)).toContain(await mx(A));
    });
  });

  describe('Validation', () => {
    test('should fail to create conversation with empty members array', async () => {
      const res = await createConversation(as(A), [], { isDirect: false });
      expect(res.status).toBe(400);
      expect(res.errcode).toBe('M_INVALID_PARAM');
    });

    test('should fail to create conversation with invalid actorId', async () => {
      const res = await createConversation(as(A), ['00000000-0000-0000-0000-000000000000'], { isDirect: false });
      expect(res.status).toBe(400);
      expect(res.errcode).toBe('M_INVALID_PARAM');
    });

    test('should fail to create conversation when unauthenticated', async () => {
      const res = await createConversation('anonymous', [B.id]);
      expect(res.status).toBe(401);
    });
  });
});

describe('Update Conversation', () => {
  let roomId: string;
  beforeAll(async () => {
    roomId = await group(A, [B, C], 'Before update');
  });

  test('should update displayName of a GROUP conversation', async () => {
    const res = await renameConversation(as(A), roomId, 'After update');
    expect(res.status).toBe(200);
    expect((await myConversations(as(C))).find(c => c.roomId === roomId)?.name).toBe('After update');
  });

  // COM-55: a group's picture can be changed; an empty address removes it. On Phoenix the picture is Matrix media:
  // upload first, then write its mxc:// address as the room's `m.room.avatar`.
  test('should update avatarUrl of a GROUP conversation', async () => {
    const room = await group(A, [B, C], 'Avatar only');
    expect(await conversationAvatar(as(B), room)).toBeUndefined();
    const picture = await uploadConversationPicture(as(A));

    expect((await setConversationAvatar(as(A), room, picture)).status).toBe(200);

    expect(await conversationAvatar(as(B), room)).toBe(picture);
    expect(await conversationAvatar(as(C), room)).toBe(picture);
    // The name is untouched.
    expect((await myConversations(as(B))).find(c => c.roomId === room)?.name).toBe('Avatar only');
    // An empty address removes the picture.
    expect((await setConversationAvatar(as(A), room, '')).status).toBe(200);
    expect(await conversationAvatar(as(B), room)).toBeUndefined();
  });

  // Matrix has no single call for both: the two state writes follow each other and one read shows both.
  test('should update both displayName and avatarUrl', async () => {
    const room = await group(A, [B, C], 'Before both');
    const picture = await uploadConversationPicture(as(A));

    expect((await renameConversation(as(A), room, 'After both')).status).toBe(200);
    expect((await setConversationAvatar(as(A), room, picture)).status).toBe(200);

    expect((await myConversations(as(C))).find(c => c.roomId === room)?.name).toBe('After both');
    expect(await conversationAvatar(as(C), room)).toBe(picture);
  });

  // FC-PL (signed): only a conversation admin — the creator of the group — changes its name and picture. (Legacy
  // COM-55 let any member; the ledger row replaces that.)
  test('a member who is not an admin of the group cannot change its name or picture; a non-member neither', async () => {
    const room = await group(A, [B, C], 'Kept name');
    const mine = await uploadConversationPicture(as(A));
    expect((await setConversationAvatar(as(A), room, mine)).status).toBe(200);

    for (const who of [C, D]) {
      const res = await setConversationAvatar(as(who), room, await uploadConversationPicture(as(who)));
      expect(res.status).toBe(403);
      expect(res.errcode).toBe('M_FORBIDDEN');
      expect((await renameConversation(as(who), room, 'Hijacked')).status).toBe(403);
    }
    expect(await conversationAvatar(as(B), room)).toBe(mine);
    expect((await myConversations(as(B))).find(c => c.roomId === room)?.name).toBe('Kept name');
  });

  // PRODUCT RULING P20 (provisional, 2026-12-09): a conversation picture is set "only by uploading a picture", never by
  // a web address. Phoenix follows it: the picture must be uploaded media, any other address is refused.
  test('should fail to set an avatar that is not uploaded media', async () => {
    const room = await group(A, [B], 'No web avatar');
    const res = await setConversationAvatar(as(A), room, 'https://example.org/avatar.png');
    expect(res.status).toBe(400);
    expect(res.errcode).toBe('M_INVALID_PARAM');
    expect(await conversationAvatar(as(B), room)).toBeUndefined();
    // Control: the same request with uploaded media is carried out.
    const picture = await uploadConversationPicture(as(A));
    expect((await setConversationAvatar(as(A), room, picture)).status).toBe(200);
    expect(await conversationAvatar(as(B), room)).toBe(picture);
  });

  test('should fail to update conversation by non-member', async () => {
    const res = await renameConversation(as(D), roomId, 'Hijacked');
    expect(res.status).toBe(403);
    expect((await myConversations(as(A))).find(c => c.roomId === roomId)?.name).not.toBe('Hijacked');
  });
});

describe('Leave Conversation', () => {
  test('should leave a GROUP conversation', async () => {
    const roomId = await group(A, [B, C]);
    expect((await leaveConversation(as(C), roomId)).status).toBe(200);
    expect(await joinedMembers(as(A), roomId)).not.toContain(await mx(C));
    expect((await myConversations(as(C))).map(c => c.roomId)).not.toContain(roomId);
  });

  test('should fail to leave a conversation that does not exist', async () => {
    const res = await leaveConversation(as(A), '!00000000-0000-0000-0000-000000000000:localhost');
    expect(res.status).toBeGreaterThanOrEqual(400);
  });
});

describe('Remove Conversation Member', () => {
  test('should remove a member from a GROUP conversation', async () => {
    const roomId = await group(A, [B, C]);
    expect((await removeConversationMember(as(A), roomId, C.id)).status).toBe(200);
    expect(await joinedMembers(as(A), roomId)).not.toContain(await mx(C));
  });

  test('should fail to remove member from non-existent conversation', async () => {
    const res = await removeConversationMember(as(A), '!00000000-0000-0000-0000-000000000000:localhost', C.id);
    expect(res.status).toBeGreaterThanOrEqual(400);
  });

  test('should fail to remove member by non-member user', async () => {
    const roomId = await group(A, [B, C]);
    expect((await removeConversationMember(as(D), roomId, C.id)).status).toBe(403);
    expect(await joinedMembers(as(A), roomId)).toContain(await mx(C));
  });
});

describe('Query Conversations', () => {
  let directId: string;
  let groupId: string;
  let E: TestUserAccount;
  beforeAll(async () => {
    E = await fresh('conv-query');
    directId = (await createConversation(as(E), [B.id])).body.room_id;
    groupId = await group(E, [B, C], 'Query group');
  });

  test('should return a flat list of all conversations', async () => {
    const ids = (await myConversations(as(E))).map(c => c.roomId);
    expect(ids).toEqual(expect.arrayContaining([directId, groupId]));
  });

  test('should include both DIRECT and GROUP conversations in flat list', async () => {
    const ids = (await myConversations(as(E))).map(c => c.roomId);
    const direct = await directRoomIds(as(E));
    expect(ids.filter(id => direct.includes(id))).toContain(directId);
    expect(ids.filter(id => !direct.includes(id))).toContain(groupId);
  });

  test('should return conversation members as Actor array', async () => {
    const conv = (await myConversations(as(E))).find(c => c.roomId === groupId)!;
    expect(conv.members.sort()).toEqual([await mx(E), await mx(B), await mx(C)].sort());
  });

  test('should return conversation room with correct fields', async () => {
    const conv = (await myConversations(as(E))).find(c => c.roomId === groupId)!;
    expect(conv.roomId).toMatch(/^!.+:.+/);
    expect(conv.name).toBe('Query group');
  });

  test('should show conversations from the perspective of each member', async () => {
    for (const member of [E, B, C]) {
      expect((await myConversations(as(member))).map(c => c.roomId)).toContain(groupId);
    }
    expect((await myConversations(as(D))).map(c => c.roomId)).not.toContain(groupId);
  });
});

describe('Messaging in Conversations', () => {
  let roomId: string;
  beforeAll(async () => {
    roomId = await group(A, [B, C], 'Messaging group');
  });

  test('should send a message to a conversation room', async () => {
    const eventId = await sendMessageToConversation(as(A), roomId, 'Hello group!');
    const seen = await clientFor(as(B)).textMessages(roomId);
    expect(seen.find(m => m.eventId === eventId)?.body).toBe('Hello group!');
  });

  test('should show message count after sending messages', async () => {
    await sendMessageToConversation(as(B), roomId, 'second');
    const messages = await clientFor(as(C)).textMessages(roomId);
    expect(messages.length).toBeGreaterThanOrEqual(2);
  });
});
