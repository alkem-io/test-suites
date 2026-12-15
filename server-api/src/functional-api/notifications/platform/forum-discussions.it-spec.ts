import { listMails, movePost, registerTestUser, TestUser, TestUserManager, UniqueIDGenerator, unwrap, type TestUserAccount } from '@alkemio/tests-lib';
import {
  categoryId,
  createDiscussion,
  deleteDiscussion,
  roomOfPost,
  sendMessage,
} from '@functional-api/communications/communication.params';
import { readNotificationPrefs } from '@functional-api/push-notifications/push-notifications.request.params';
import { inAppRows, mailsTo, messageUuid, naming, setPrefs, settle, type Recipient } from '../notification.helpers';
import { eventually, mailsWith, mark, MAIL_WAIT_MS, named, rowsAbout, toldInApp, type Mark, type Named } from '../_support/observed';

/**
 * Forum discussion notifications (notifications knowledge NTF-51, NTF-52, NTF-49, NTF-15, NTF-06, NTF-03; ruling F2).
 *
 * The rules:
 *  - a new discussion tells every registered user who has the row on, its creator included (ruling F2: "stays as
 *    today" by e-mail and in-app); the row starts e-mail only, so an in-app row exists only for someone who switched
 *    in-app on; recategorising a discussion tells nobody (NTF-51);
 *  - a comment on a discussion tells the discussion's creator, unless they wrote it (NTF-52);
 *  - a reply tells the author of the comment replied to, never the replier (NTF-49).
 *
 * Phoenix purposes: `forum_discussion` (in-app row naming the discussion and its creator; mail "New discussion
 * created: <title>"), `platform_forum_discussion_comment` (row naming the discussion, the comment and its author; mail
 * "New comment on discussion: <title>" — the mail does not name the comment, so comment mails are counted per
 * discussion) and `comment_reply` (a Matrix `m.thread` relation; e-mail off by default, so the in-app rows are the
 * oracle of the reply cases).
 *
 * EVERY new discussion mails every registered user of the stack who has the row's e-mail on. Throwaway users start
 * with it OFF (`registerTestUser` switches it off, so that a discussion does not mail every user ever registered); the
 * `reader` of this file switches it on for itself in `buildWorld`, the personas keep the server default (on). The creation and comment cases therefore share two
 * discussions and four comments, made once (`world`): discussion A by the platform admin persona and B by the QA
 * persona, on each a comment by its creator and one by the other persona. A comment sent later is the control of an
 * earlier one's silence. The comment mail does not name the comment or its author, so the four comments are sent in an
 * order that tells the two mails of a discussion apart (`buildWorld`): on A the creator's own comment comes first and
 * its mail count is read before the other persona comments; on B the other persona's comment comes first and its mail
 * is there before the creator comments.
 * The personas' settings are read, never written: a persona is expected to be told on exactly
 * the channels it has on. Two throwaway users stand for "a user with the row on" (`reader`, in-app switched on too)
 * and "a user with the rows off" (`muted`).
 *
 * The e-mails are OBSERVED while the world is made and asserted later from what was seen. The mail sink keeps its
 * newest 2,000 mails only, and one discussion sends more copies than that on a used stack (read 2026-12-10: 1,995 of
 * the 2,000 mails held were copies of one discussion), so a copy can be read for some seconds only, and every later
 * discussion of this file pushes the earlier mails out. `watchCopies` therefore polls the sink for the few recipients
 * of interest while the copies of a discussion go through it, until no new copy has arrived for a while.
 *
 * Not covered: a discussion creator who switched the comment row off (it needs a discussion by a throwaway creator,
 * so one more mail to every user).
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

const CREATED = 'forum_discussion';
const COMMENTED = 'platform_forum_discussion_comment';
const GA = TestUser.GLOBAL_ADMIN;
const QA = TestUser.QA_USER;

type Channels = { inapp: boolean; email: boolean };
type Discussion = { id: string; room: string; title: string; by: string; since: Mark };
type Comment = { on: Discussion; message: string; by: string; since: Mark };
/** How many mails with one subject each recipient was seen to hold. */
type Seen = Map<Recipient, number>;
type World = {
  reader: Named;
  muted: Named;
  gaId: string;
  qaId: string;
  /** The channels each persona has on, per purpose (read as the persona itself). */
  channels: Record<string, Record<string, Channels>>;
  a: Discussion;
  b: Discussion;
  /** In the order sent: the creator's own comment on A, the other persona's on B, the creator's own on B, the other persona's on A. */
  ownA: Comment;
  otherB: Comment;
  ownB: Comment;
  otherA: Comment;
  /** Per discussion id: the "new discussion" mails and the "new comment" mails seen for the two personas and the two users. */
  creationMails: Record<string, Seen>;
  commentMails: Record<string, Seen>;
  /**
   * Per discussion id: the comment mails its creator held when only ONE comment had been made on it and its mail was
   * due — on A the creator's own comment (0 expected), on B the other persona's (1 expected).
   */
  firstCommentMails: Record<string, number>;
};

/** How long the copies of one discussion may take to go through the mail sink, and the pause that ends them. */
const COPIES_WAIT_MS = Math.max(MAIL_WAIT_MS, 600_000);
const COPIES_QUIET_MS = 10_000;

const countMails = async (subject: string, since: Mark, who: Recipient[]): Promise<Seen> => {
  const seen: Seen = new Map();
  for (const r of who) seen.set(r, (await mailsWith(r, since, subject)).length);
  return seen;
};

/**
 * The most mails with `subject` each of `who` held at one moment while the copies for the whole stack went through
 * the mail sink. Ends when `control` has been seen with its copy and no new copy has arrived for COPIES_QUIET_MS (or
 * when the time is up: the cases then fail on what was not seen).
 */
const watchCopies = async (subject: string, since: Mark, who: Recipient[], control: Recipient): Promise<Seen> => {
  const most: Seen = new Map(who.map(r => [r, 0]));
  const deadline = Date.now() + COPIES_WAIT_MS;
  let newest = 0;
  let quietSince = Date.now();
  while (Date.now() < deadline) {
    for (const [r, n] of await countMails(subject, since, who)) most.set(r, Math.max(most.get(r) ?? 0, n));
    const latest = (await listMails({ subject, since: since.ms }, 1))[0]?.receivedMs ?? 0;
    if (latest !== newest) [newest, quietSince] = [latest, Date.now()];
    if ((most.get(control) ?? 0) > 0 && Date.now() - quietSince > COPIES_QUIET_MS) break;
    await settle(1_000);
  }
  return most;
};

const channelsOf = async (persona: TestUser, id: string): Promise<Record<string, Channels>> => {
  const prefs = (await readNotificationPrefs(id, persona)) as Record<string, Partial<Channels> | undefined>;
  return Object.fromEntries([CREATED, COMMENTED].map(purpose => [purpose, { inapp: prefs[purpose]?.inapp === true, email: prefs[purpose]?.email === true }]));
};

const buildWorld = async (): Promise<World> => {
  const [reader, muted] = await Promise.all(['Forumreader', 'Forummuted'].map(named));
  // The opt-in: a throwaway user starts with the "new discussion" e-mail off (see `registerTestUser`).
  await setPrefs(reader, { [CREATED]: { email: true, inapp: true } });
  await setPrefs(muted, { [CREATED]: { email: false, inapp: false, push: false }, [COMMENTED]: { email: false, inapp: false, push: false } });
  const [gaId, qaId] = [await TestUserManager.id(GA), await TestUserManager.id(QA)];
  const channels: World['channels'] = { [GA]: await channelsOf(GA, gaId), [QA]: await channelsOf(QA, qaId) };
  const start = async (author: TestUser, by: string): Promise<Discussion> => {
    const since = mark();
    const made = await discussion(author);
    return { ...made, title: `forum-notifications-${uniqueId}-${n}`, by, since };
  };
  const comment = async (on: Discussion, author: TestUser, by: string): Promise<Comment> => {
    const since = mark();
    return { on, message: messageUuid(await sendMessage(author, on.room, 'test comment')), by, since };
  };
  const watched: Recipient[] = [reader, muted, GA, QA];
  const creationMails: Record<string, Seen> = {};
  const commentMails: Record<string, Seen> = {};
  // One discussion at a time: the copies of the second would push those of the first out of the mail sink.
  const a = await start(GA, gaId);
  creationMails[a.id] = await watchCopies(createdSubject(a), a.since, watched, reader);
  const b = await start(QA, qaId);
  creationMails[b.id] = await watchCopies(createdSubject(b), b.since, watched, reader);
  const firstCommentMails: Record<string, number> = {};
  const held = (creator: TestUser, d: Discussion) => async () => (await mailsWith(creator, d.since, commentSubject(d))).length;
  /** Waits for the one comment mail of `creator` about `d` (when it has the channel on; the cases fail on what is missing). */
  const mailed = async (creator: TestUser, d: Discussion) => {
    if (channels[creator][COMMENTED].email) await eventually(held(creator, d), 1, MAIL_WAIT_MS, 2_000).catch(() => undefined);
  };
  // The mail does not say which comment it is about, so the order does. One worker sends the mail of the whole stack
  // in the order of the events: once the mail of a later comment is there, the mail of an earlier one would be too.
  const ownA = await comment(a, GA, gaId);
  const otherB = await comment(b, GA, gaId);
  // B has one comment so far, the other persona's: its creator's one mail is about that comment …
  await mailed(QA, b);
  firstCommentMails[b.id] = await held(QA, b)();
  // … and it was sent after the creator's own comment on A, the only comment on A so far.
  firstCommentMails[a.id] = await held(GA, a)();
  const ownB = await comment(b, QA, qaId);
  const otherA = await comment(a, QA, qaId);
  // The comment mails are read before a later case starts another discussion. The other persona's comment on A is the
  // last of the four: once its mail is there, a mail for the creator's own comment on B would be there as well.
  await mailed(GA, a);
  for (const d of [a, b]) commentMails[d.id] = await countMails(commentSubject(d), d.since, watched);
  return { reader, muted, gaId, qaId, channels, a, b, ownA, otherB, ownB, otherA, creationMails, commentMails, firstCommentMails };
};

let built: Promise<World> | undefined;
/** The two discussions and four comments of the creation and comment cases, made once, by the first case that asks. */
const world = () => (built ??= buildWorld());

const createdSubject = (d: Discussion) => `New discussion created: ${d.title}`;
const commentSubject = (d: Discussion) => `New comment on discussion: ${d.title}`;

/** `who` has exactly one row of the purpose naming every id when `on`, and none when not. */
const expectRow = async (who: Recipient, on: boolean, since: Mark, purpose: string, about: string[], actor: string) => {
  if (!on) return expect(await rowsAbout(who, since, purpose, ...about)).toEqual([]);
  const rows = await toldInApp(who, since, purpose, about);
  expect(rows).toHaveLength(1);
  expect(rows[0].payload?.refs?.actors).toEqual([actor]);
};

/**
 * In-app, a new discussion: the user with in-app on has the row, naming the discussion and its creator; each persona,
 * the creator included, has it exactly when it has in-app on; the user with the row off has none.
 */
const expectCreationRows = async (w: World, d: Discussion) => {
  await expectRow(w.reader, true, d.since, CREATED, [d.id], d.by);
  for (const persona of [GA, QA]) await expectRow(persona, w.channels[persona][CREATED].inapp, d.since, CREATED, [d.id], d.by);
  expect(await rowsAbout(w.muted, d.since, CREATED, d.id)).toEqual([]);
};

/**
 * By e-mail, a new discussion (as seen while its copies were sent, `watchCopies`): the user with the row on was mailed
 * once; each persona, the creator included, exactly when it has e-mail on; the user with the row off was not mailed.
 */
const expectCreationMails = (w: World, d: Discussion) => {
  const seen = w.creationMails[d.id];
  expect(seen.get(w.reader), 'the user with the row on').toBe(1);
  for (const persona of [GA, QA]) expect(seen.get(persona), persona).toBe(w.channels[persona][CREATED].email ? 1 : 0);
  expect(seen.get(w.muted), 'the user with the row off').toBe(0);
};

/**
 * By e-mail, the comments on a discussion (as read when the world was made): the creator holds exactly one mail, and
 * it is for the other persona's comment, not for their own — `ownFirst` says which of the two was sent first, and so
 * how many mails the creator held when it was the only comment (`buildWorld`). Nobody else holds any.
 */
const expectCommentMails = (w: World, d: Discussion, creator: TestUser, ownFirst: boolean) => {
  // Both personas: the mail of the one is the control of the other's silence.
  for (const persona of [GA, QA]) expect(w.channels[persona][COMMENTED].email, `${persona} has the e-mail channel on: without it this case has no control`).toBe(true);
  expect(w.firstCommentMails[d.id], ownFirst ? "after the creator's own comment alone" : "after the other persona's comment alone").toBe(ownFirst ? 0 : 1);
  const seen = w.commentMails[d.id];
  expect(seen.get(creator), creator).toBe(1);
  for (const who of [creator === GA ? QA : GA, w.reader, w.muted] as Recipient[]) expect(seen.get(who)).toBe(0);
};

/** The creator of the discussion is told about `c` in-app (on the channel it has on); nobody else is. */
const expectCommentTold = async (w: World, c: Comment, creator: TestUser) => {
  const bystanders: Recipient[] = [creator === GA ? QA : GA, w.reader, w.muted];
  await expectRow(creator, w.channels[creator][COMMENTED].inapp, c.since, COMMENTED, [c.message, c.on.id], c.by);
  for (const who of bystanders) expect(await rowsAbout(who, c.since, COMMENTED, c.message)).toEqual([]);
};

/**
 * Nobody is told in-app about `own`, the creator's comment on their own discussion — read once `told`, the creator
 * of the discussion `control` is on, has the row about `control`: a comment by the other persona, sent after `own`.
 */
const expectCommentSilent = async (w: World, own: Comment, control: Comment, told: TestUser) => {
  expect(w.channels[told][COMMENTED].inapp, `${told} has the in-app channel on: without it this case has no control`).toBe(true);
  await toldInApp(told, control.since, COMMENTED, [control.message, control.on.id]);
  for (const who of [GA, QA, w.reader, w.muted] as Recipient[]) expect(await rowsAbout(who, own.since, COMMENTED, own.message)).toEqual([]);
};

afterAll(async () => {
  for (const id of created) await deleteDiscussion(id);
});

describe('Notifications - forum discussions', () => {
  // In-app. The legacy personas GHA and HM are stood in for by the throwaway user with the row on; the e-mails are
  // asserted in the last block of the file.
  test('GA create forum discussion - GA(1), QA(1), GHA(1), HM(1) get notifications', async () => {
    const w = await world();
    await expectCreationRows(w, w.a);
  });

  test('QA create forum discussion - GA(1), QA(1), GHA(1), HM(1) get notifications', async () => {
    const w = await world();
    await expectCreationRows(w, w.b);
  });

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

describe('Notifications - forum discussions comment', () => {
  // The legacy title says GA(1); the legacy assertion was no mail at all: the creator wrote the comment (NTF-52).
  test('GA send comment to own forum discussion - GA(1) get notifications', async () => {
    const w = await world();
    await expectCommentSilent(w, w.ownA, w.otherA, GA);
  });

  test('GA send comment to forum discussion created by QA - QA(1) get notifications', async () => {
    const w = await world();
    await expectCommentTold(w, w.otherB, QA);
  });

  // As for GA above: the legacy assertion was no mail at all.
  test('QA send comment to own forum discussion - QA(1) get notifications', async () => {
    const w = await world();
    // The control is the other persona's comment on A, the only comment sent after this one.
    await expectCommentSilent(w, w.ownB, w.otherA, GA);
  });

  test('QA send comment to forum discussion created by GA - GA(1) get notifications', async () => {
    const w = await world();
    await expectCommentTold(w, w.otherA, GA);
  });

  // Each discussion has two comments and its mail does not name the comment: which of the two was mailed is read
  // from the count the creator held when the discussion had one comment only (none on A, where that was their own;
  // one on B, where it was the other persona's), and exactly one at the end.
  test('comments on a forum discussion — the creator is e-mailed once, for the comment they did not write', async () => {
    const w = await world();
    expectCommentMails(w, w.a, GA, true);
    expectCommentMails(w, w.b, QA, false);
  });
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

  // Legacy: everyone had the row off. Here the user with the row off got no e-mail while the user with the row on
  // and the personas who have e-mail on (the creator among them, ruling F2) were mailed once (NTF-06, NTF-51).
  test('GA create forum discussion - no one get notifications', async () => {
    const w = await world();
    expectCreationMails(w, w.a);
  });

  test('QA create forum discussion - no one get notifications', async () => {
    const w = await world();
    expectCreationMails(w, w.b);
  });

  // In-app: nobody at all has a row about the creator's own comment.
  test('GA send comment to own forum discussion - no notifications', async () => {
    const w = await world();
    await expectCommentSilent(w, w.ownA, w.otherA, GA);
    expect(await rowsAbout(w.muted, w.otherA.since, COMMENTED, w.otherA.message)).toEqual([]);
  });

  test('GA reply to won comment of forum discussion created by QA - no notifications', async () => {
    expect(await replyRows(TestUser.QA_USER, TestUser.GLOBAL_ADMIN, TestUser.GLOBAL_ADMIN, TestUser.GLOBAL_ADMIN)).toEqual([]);
  });

  // The same legacy title a second time; this one is the e-mail: the mail for the other persona's comment is the only
  // comment mail about the discussion — none for the creator's own comment, sent before it, and none to anyone else.
  test('GA send comment to own forum discussion - no notifications', async () => {
    const w = await world();
    expectCommentMails(w, w.a, GA, true);
  });

  // The comment author is a throwaway with every comment_reply channel off (personas are never muted).
  test('GA reply to comment of forum discussion created by QA - no notifications', async () => {
    const since = Date.now() - 1_000;
    expect(await replyRows(TestUser.QA_USER, muted, TestUser.GLOBAL_ADMIN, muted)).toEqual([]);
    expect(await mailsTo(muted, since, 'reply')).toEqual([]);
  });
});
