import { movePost, registerTestUser, TestUser, UniqueIDGenerator, unwrap, type TestUserAccount } from '@alkemio/tests-lib';
import {
  categoryId,
  createDiscussion,
  deleteDiscussion,
  roomOfPost,
  sendMessage,
} from '@functional-api/communications/communication.params';
import { inAppRows, mailsTo, messageUuid, naming, setPrefs, settle, type Recipient } from '../notification.helpers';

/**
 * Forum discussion notifications.
 *
 * PHOENIX GAP (creation and comments): purposes `forum_discussion` and `platform_forum_discussion_comment` are listed in
 * config.notificationKinds, but have no handler in core (NO_PRODUCER in notification.helpers.ts).
 * Replies are ported: a reply (Matrix `m.thread` relation) to someone's comment notifies the comment's author with
 * `comment_reply` (core notification_chat.go; the replier is excluded, so a reply to one's own comment notifies
 * nobody — as the legacy assertions already expected). `comment_reply` e-mail is off by default, so the personas'
 * in-app rows are the oracle (personas are never re-configured); the muted case uses a throwaway comment author.
 */
const uniqueId = UniqueIDGenerator.getID();
const created: string[] = [];
let n = 0;

const discussion = async (author: TestUser | TestUserAccount) => {
  const actor = typeof author === 'object' ? { session: author.session } : author;
  const id = unwrap(await createDiscussion(`forum-notifications-${uniqueId}-${++n}`, actor, 'help'), 'discussion').createPost.node.id;
  created.push(id);
  return { id, room: await roomOfPost(id) };
};

/** `commenter` comments, `replier` replies to it; returns the comment_reply rows `observed` got for that reply. */
const replyRows = async (author: TestUser, commenter: Recipient, replier: TestUser, observed: Recipient) => {
  const { room } = await discussion(author);
  const commenterActor = typeof commenter === 'object' ? { session: commenter.session } : (commenter as TestUser);
  const comment = await sendMessage(commenterActor, room, 'test');
  const t0 = new Date(Date.now() - 1_000).toISOString();
  const reply = await sendMessage(replier, room, 'test reply', comment);
  await settle();
  return (await inAppRows(observed, t0, 'comment_reply')).filter(naming(messageUuid(reply)));
};

afterAll(async () => {
  for (const id of created) await deleteDiscussion(id);
});

// PHOENIX GAP: `forum_discussion` has no handler in core (NO_PRODUCER in notification.helpers.ts).
describe('Notifications - forum discussions', () => {
  test.skip('GA create forum discussion - GA(1), QA(1), GHA(1), HM(1) get notifications', () => {});
  test.skip('QA create forum discussion - GA(1), QA(1), GHA(1), HM(1) get notifications', () => {});

  test('Recategorising a post sends no notification (US2-AS6)', async () => {
    const { id } = await discussion(TestUser.QA_USER);
    // Phoenix mails "created a new post" since f391652: let that mail land before the window opens.
    await settle();
    const since = Date.now();
    const t0 = new Date(since).toISOString();

    unwrap(await movePost(id, { parent: await categoryId('tips-and-tricks') }, TestUser.GLOBAL_ADMIN), 'recategorise');
    await settle();

    for (const who of [TestUser.QA_USER, TestUser.GLOBAL_ADMIN]) {
      expect((await inAppRows(who, t0)).filter(naming(id)), who).toEqual([]);
      expect(await mailsTo(who, since, 'forum'), who).toEqual([]);
    }
  });
});

// PHOENIX GAP: `platform_forum_discussion_comment` has no handler in core (NO_PRODUCER in notification.helpers.ts).
describe('Notifications - forum discussions comment', () => {
  test.skip('GA send comment to own forum discussion - GA(1) get notifications', () => {});
  test.skip('GA send comment to forum discussion created by QA - QA(1) get notifications', () => {});
  test.skip('QA send comment to own forum discussion - QA(1) get notifications', () => {});
  test.skip('QA send comment to forum discussion created by GA - GA(1) get notifications', () => {});
});

describe('Notifications - forum discussions comments reply', () => {
  test('GA reply to own comment of own forum discussion - GA(1) get notifications', async () => {
    expect(await replyRows(TestUser.GLOBAL_ADMIN, TestUser.GLOBAL_ADMIN, TestUser.GLOBAL_ADMIN, TestUser.GLOBAL_ADMIN)).toEqual([]);
  });

  test('GA reply to other comment to forum discussion created by QA - QA(1) get notifications', async () => {
    expect(await replyRows(TestUser.QA_USER, TestUser.QA_USER, TestUser.GLOBAL_ADMIN, TestUser.QA_USER)).toHaveLength(1);
  });

  test('QA reply to own comment of own forum discussion - QA(1) get notifications', async () => {
    expect(await replyRows(TestUser.QA_USER, TestUser.QA_USER, TestUser.QA_USER, TestUser.QA_USER)).toEqual([]);
  });

  test('QA reply to other comment to forum discussion created by GA - GA(1) get notifications', async () => {
    expect(await replyRows(TestUser.GLOBAL_ADMIN, TestUser.GLOBAL_ADMIN, TestUser.QA_USER, TestUser.GLOBAL_ADMIN)).toHaveLength(1);
  });
});

describe('Notifications - no notifications triggered', () => {
  let muted: TestUserAccount;
  beforeAll(async () => {
    muted = await registerTestUser({ prefix: 'forum-reply-muted' });
    await setPrefs(muted, { comment_reply: { email: false, inapp: false, push: false } });
  });

  // PHOENIX GAP: `forum_discussion` — no producer (see header).
  test.skip('GA create forum discussion - no one get notifications', () => {});
  // PHOENIX GAP: as above.
  test.skip('QA create forum discussion - no one get notifications', () => {});
  // PHOENIX GAP: `platform_forum_discussion_comment` — no producer (see header).
  test.skip('GA send comment to own forum discussion - no notifications', () => {});

  test('GA reply to won comment of forum discussion created by QA - no notifications', async () => {
    expect(await replyRows(TestUser.QA_USER, TestUser.GLOBAL_ADMIN, TestUser.GLOBAL_ADMIN, TestUser.GLOBAL_ADMIN)).toEqual([]);
  });

  // PHOENIX GAP: as above (a comment, not a reply, on one's own discussion).
  test.skip('GA send comment to own forum discussion - no notifications', () => {});

  // The comment author is a throwaway with every comment_reply channel off (personas are never muted).
  test('GA reply to comment of forum discussion created by QA - no notifications', async () => {
    const since = Date.now() - 1_000;
    expect(await replyRows(TestUser.QA_USER, muted, TestUser.GLOBAL_ADMIN, muted)).toEqual([]);
    expect(await mailsTo(muted, since, 'reply')).toEqual([]);
  });
});
