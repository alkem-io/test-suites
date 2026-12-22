// spec: client-web/src/functional-e2e/mentions/mentions-test-plan.md
// workspace#145-unified-mentions (client-web#10885): a chat or comment mention has one stored meaning, the
// mentioned actor by stable id, in the standard Matrix form (specs/145-unified-mentions/contracts/
// matrix-mention-event.md): `body` reads `@Name`, `formatted_body` holds a `matrix.to` anchor, `m.mentions` names
// the user. The web client writes that form and reads it back as a chip, whichever Matrix client sent it, and shows
// a typed `@Name` without a declared mention as plain text.
//
// One serial walk with two disposable users, A and B, in their own browser contexts, over two rooms both can read:
// the comment room of a post in a Space both are members of (seeded through the lib) and a group conversation of A
// and B (created by A over Matrix, as in file-uploads MA-1). A forum discussion's mentions are forum-discussions E5-1.
// Every stored message is read back from Node with
// the sender's own session (`matrixClient(await sessionActor(page)).messages()`).
//
// Runs nightly (project "Mentions") and from the local-stack config. Matrix is served by the platform itself on the
// app's own origin, so the walk needs no homeserver of its own.

import { readFileSync } from 'fs';
import { test, expect, type Locator, type Page } from '@playwright/test';
import {
  addToSpaceByInvitation,
  deleteSpaceTree,
  listMails,
  markMailbox,
  matrixClient,
  matrixRoomId,
  matrixUserId,
  readPost,
  readSpace,
  uuidOf,
  SpaceRole,
  TestUser,
  type GraphqlActor,
  type MatrixEvent,
} from '@alkemio/tests-lib';
import { must, sessionActor } from '../helpers/lib-actor.helper';
import {
  SpacePrivacyMode,
  TestScenarioFactory,
  type OrganizationWithSpaceModel,
} from '../helpers/scenario.helper';
import { mentionChip, pickMention } from '../helpers/mention.helper';
import { mailText } from '../form-callout-framing/us4-notifications.helpers';
import {
  composer,
  createPngFixture,
  messageColumn,
  openChatPanel,
  openConversation,
} from '../chat-avatars/chat-avatars.helpers';
import { pickFile } from '../file-uploads/file-uploads.helpers';
import {
  baseUrl,
  commentBox,
  commentByAuthor,
  deleteDisposableUser,
  expectMatrixMessageSent,
  notificationsOf,
  openPersonaPage,
  profileUrlOf,
  registerDisposableUser,
  runCleanup,
  runId,
  sendComment,
  type DisposableUser,
  type PersonaPage,
} from '../forum-discussions/forum-discussions.helpers';

test.describe.configure({ mode: 'serial' });

const RUN = runId();
const GROUP = `145 mentions group ${RUN}`;
/** Each message carries a run-unique text, so it is found by that text alone. */
const TEXT = {
  comment: `comment from A ${RUN}`,
  chat: `chat from A ${RUN}`,
  elementComment: `element comment from B ${RUN}`,
  elementChat: `element chat from B ${RUN}`,
  plainComment: `typed comment from B ${RUN}`,
  plainChat: `typed chat from B ${RUN}`,
  sentinel: `sentinel comment from B ${RUN}`,
  beforeEdit: `comment without a mention from A ${RUN}`,
  afterEdit: `edited comment from A ${RUN}`,
  sentinelAfterEdit: `sentinel after the edit from B ${RUN}`,
  caption: `image caption from A ${RUN}`,
  sentinelAfterCaption: `sentinel after the caption from B ${RUN}`,
  secondEdit: `edited comment from A ${RUN} once more`,
  sentinelAfterSecondEdit: `sentinel after the second edit from B ${RUN}`,
};
/** Phoenix notification kinds are strings (`user.mentioned`). */
const MENTIONED = /mention/i;
const MATRIX_HTML = 'org.matrix.custom.html';
/** The subject of a mention mail reads "<sender> mentioned you in a comment on Alkemio". */
const MENTION_MAIL = 'mentioned you';
/**
 * The name an Element-form message writes into its pill: not A's name. A chip must show the actor's CURRENT name,
 * resolved from the declared id (contract, "Read by the web client"), so this text must not reach the screen.
 */
const STALE_NAME = `Former name ${RUN}`;

let userA: DisposableUser | undefined;
let userB: DisposableUser | undefined;
let personaA: PersonaPage | undefined;
let personaB: PersonaPage | undefined;
let actorA: GraphqlActor;
let actorB: GraphqlActor;
let matrixIdA = '';
let matrixIdB = '';
let profilePathA = '';
let profilePathB = '';
let scenario: OrganizationWithSpaceModel | undefined;
let postTitle = '';
let commentRoomUuid = '';
let commentRoom = '';
let groupRoom = '';
/** The comment M-6 edits; M-8 edits it again. */
let editedCommentId = '';
/** The messages of M-3 and M-4 that M-5 tells apart by the notification each did, or did not, raise. */
const sentToA = {
  elementComment: '',
  elementChat: '',
  plainComment: '',
  plainChat: '',
};
/** The mail sink's mark, taken after both users were registered and verified. */
let mailSince = 0;

const pageA = (): Page => personaA!.page;
const pageB = (): Page => personaB!.page;
/** The path of a profile URL, which the server may answer absolute or relative. */
const pathOf = (url: string): string =>
  new URL(url, 'http://relative.invalid').pathname;

/** The newest `m.room.message` of a room as `actor` reads it, which must be the message carrying `text`. */
const newestMessage = async (
  roomId: string,
  actor: GraphqlActor,
  text: string
): Promise<MatrixEvent> => {
  const [newest] = (await matrixClient(actor).messages(roomId)).filter(
    e => e.type === 'm.room.message'
  );
  expect(newest, `a message in ${roomId}`).toBeDefined();
  expect(
    String(newest.content.body),
    'the newest message is the one just sent'
  ).toContain(text);
  return newest;
};

/**
 * The content is the Matrix form of "a mention of B, then `text`" (contract rules 1–4): `body` reads `@<B's name>`
 * and the text, `formatted_body` is the same with a `matrix.to` anchor to B as the name, and `m.mentions` names
 * exactly B. The exact match leaves no room for a draft token or a profile address in either form.
 */
const expectContentMentionsB = (
  content: MatrixEvent['content'],
  text: string
): void => {
  const name = userB!.displayName;
  expect(content.body, 'body reads "@Name" and the text').toBe(
    `@${name} ${text}`
  );
  expect(content.format, 'the message declares its HTML form').toBe(
    MATRIX_HTML
  );
  expect(
    content.formatted_body,
    'the HTML form is a matrix.to pill to B and the text'
  ).toBe(`<a href="https://matrix.to/#/${matrixIdB}">${name}</a> ${text}`);
  expect(content['m.mentions'], 'm.mentions names exactly B').toEqual({
    user_ids: [matrixIdB],
  });
};

/** The stored event is A's message in the Matrix form of "A mentions B". */
const expectStoredMentionOfB = (event: MatrixEvent, text: string): void => {
  expect(event.sender, 'sent by A').toBe(matrixIdA);
  expectContentMentionsB(event.content, text);
};

/**
 * A message in the form Element (or any other Matrix client) sends when its writer picks A from the list. The pill's
 * text is STALE_NAME, as when A was renamed after the writer's client cached the name.
 */
const elementMentionOfA = (text: string): Record<string, unknown> => ({
  msgtype: 'm.text',
  body: `${STALE_NAME}: ${text}`,
  format: MATRIX_HTML,
  formatted_body: `<a href="https://matrix.to/#/${matrixIdA}">${STALE_NAME}</a>: ${text}`,
  'm.mentions': { user_ids: [matrixIdA] },
});

/** The mention mails `email` has received since the mark. */
const mentionMailsTo = (email: string) =>
  listMails({ to: email, subject: MENTION_MAIL, since: mailSince });

/** Sends an event as B over Matrix, checks it was accepted and returns its event id. */
const sendAsB = async (
  roomId: string,
  content: Record<string, unknown>
): Promise<string> => {
  const sent = await matrixClient(actorB).sendEvent(
    roomId,
    'm.room.message',
    content
  );
  expect(sent.status, `send to ${roomId}: ${JSON.stringify(sent.body)}`).toBe(
    200
  );
  return sent.body.event_id;
};

/**
 * Every mention notification of a user, from any room. The users are fresh, so the total is the oracle: a duplicate,
 * or a notification from a room that must send none, raises it whatever its payload holds.
 */
const mentionNotificationsOf = async (user: DisposableUser) =>
  notificationsOf({ email: user.email }, MENTIONED);

type MentionNotification = Awaited<
  ReturnType<typeof mentionNotificationsOf>
>[number];

/** The mention notifications of a user once at least `count` have arrived: delivery is unordered, so an earlier
 * event's row may land after the sentinel's. The caller asserts the exact number. */
const arrivedNotificationsOf = async (user: DisposableUser, count: number) => {
  await expect
    .poll(async () => (await mentionNotificationsOf(user)).length, {
      message: `${count} mention notifications have arrived`,
      timeout: 30_000,
    })
    .toBeGreaterThanOrEqual(count);
  return mentionNotificationsOf(user);
};

/** Whether a notification's payload carries `id`, the uuid of a room or of a message. */
const names = (notification: MentionNotification, id: string): boolean =>
  JSON.stringify(notification.payload ?? {}).includes(id);

const aboutCommentRoom = (notification: MentionNotification): boolean =>
  names(notification, commentRoomUuid);

const aboutGroup = (notification: MentionNotification): boolean =>
  names(notification, uuidOf(groupRoom));

/**
 * Waits until the server has processed every event sent so far: B sends one more Element-form comment mention of A
 * (the sentinel), and its notification and mail reach A. The signal is an event, not a time, so a count read after
 * it sees a wrong notification from any earlier event.
 * RESIDUAL: server-go delivers outbox rows at least once and unordered across rows
 * (docs/events-notifications-search.md, "Delivery guarantees"), so a RETRIED earlier row could still land after the
 * signal. Its consumers hold one message at a time (MaxAckPending = 1), so in a run without retries the signal is
 * exact. No product constant bounds a retry (the backoff runs to 10 minutes).
 */
const settleNotifications = async (text: string): Promise<void> => {
  const sentinel = uuidOf(await sendAsB(commentRoom, elementMentionOfA(text)));
  await expect
    .poll(
      async () =>
        (await mentionNotificationsOf(userA!)).some(n => names(n, sentinel)),
      {
        message: "A is notified of the sentinel's mention (the settle signal)",
        timeout: 30_000,
      }
    )
    .toBe(true);
  await expect
    .poll(
      async () =>
        (await mentionMailsTo(userA!.email)).some(mail =>
          mailText(mail).includes(text)
        ),
      {
        message: "A is mailed about the sentinel's mention (the settle signal)",
        timeout: 30_000,
      }
    )
    .toBe(true);
};

/**
 * B's totals once every event sent so far is processed: in-app from any room, of those the ones for the post's
 * comments, and mails. The mails are waited for on their own, because delivery is unordered. Returns the mails.
 */
const expectTotalsOfB = async (expected: {
  inApp: number;
  comments: number;
  mails: number;
}) => {
  const notified = await arrivedNotificationsOf(userB!, expected.inApp);
  expect(notified, 'B: mention notifications in all').toHaveLength(
    expected.inApp
  );
  expect(
    notified.filter(aboutCommentRoom),
    "B: mention notifications for the post's comments"
  ).toHaveLength(expected.comments);
  await expect
    .poll(async () => (await mentionMailsTo(userB!.email)).length, {
      message: 'B: the mention mails have arrived',
      timeout: 30_000,
    })
    .toBeGreaterThanOrEqual(expected.mails);
  const mails = await mentionMailsTo(userB!.email);
  expect(mails, 'B: mention mails in all').toHaveLength(expected.mails);
  return mails;
};

/** Opens the post from the Space's feed on a fresh load, so its comments are read from the server. */
const openPost = async (page: Page): Promise<Locator> => {
  await page.goto(`${baseUrl}/${scenario!.space.nameId}`);
  const heading = page
    .getByRole('region', { name: 'Space content feed' })
    .getByRole('heading', { level: 3, name: postTitle, exact: true });
  await expect(heading).toBeVisible();
  await heading.click();
  const dialog = page.getByRole('dialog', { name: postTitle });
  await expect(dialog).toBeVisible();
  return dialog;
};

/** Opens the group conversation on a fresh load, so its thread is read from the server. */
const openGroup = async (page: Page): Promise<void> => {
  await page.reload();
  await openChatPanel(page);
  await openConversation(page, [GROUP]);
};

test.beforeAll(async ({ browser }) => {
  test.setTimeout(240_000);
  scenario = await TestScenarioFactory.createBaseScenario({
    name: `mentions-${RUN}`,
    space: {
      collaboration: { addPostCallout: true, addTutorialCallouts: false },
      settings: { privacy: { mode: SpacePrivacyMode.Public } },
    },
  });
  expect(scenario.scenarioSetupSucceeded, 'mention scenario set up').toBe(true);
  postTitle = scenario.space.collaboration.calloutPostDisplayName;
  userA = await registerDisposableUser(`mention a ${RUN}`);
  userB = await registerDisposableUser(`mention b ${RUN}`);
  [matrixIdA, matrixIdB] = await Promise.all([
    matrixUserId(userA.id),
    matrixUserId(userB.id),
  ]);
  [profilePathA, profilePathB] = (
    await Promise.all([profileUrlOf(userA), profileUrlOf(userB)])
  ).map(pathOf);
  mailSince = await markMailbox();

  for (const user of [userA, userB])
    await addToSpaceByInvitation(
      scenario.space.id,
      { id: user.id, actor: { email: user.email } },
      [SpaceRole.MEMBER],
      TestUser.GLOBAL_ADMIN
    );
  const postId = scenario.space.collaboration.calloutPostId;
  const room = must(
    await readPost(postId, TestUser.GLOBAL_ADMIN),
    `readPost(${postId})`
  ).post?.room;
  if (!room?.id) throw new Error(`post ${postId} has no comment room`);
  commentRoomUuid = room.id;
  commentRoom = await matrixRoomId(commentRoomUuid);

  personaA = await openPersonaPage(browser, userA.email);
  personaB = await openPersonaPage(browser, userB.email);
  actorA = await sessionActor(pageA());
  actorB = await sessionActor(pageB());
  // Phoenix: a group chat is a native Matrix room created with its members (a DIRECT one could not be cleaned up).
  groupRoom = await matrixClient(actorA).createRoom({
    invite: [userB.id],
    isDirect: false,
    name: GROUP,
  });
});

/** Deletes the scenario's Space tree and fails the clean-up if any of it stays or the Space can still be read. */
const deleteOwnSpace = async (): Promise<void> => {
  const id = scenario?.space?.id;
  if (!id) return;
  const { failed } = await deleteSpaceTree(id, TestUser.GLOBAL_ADMIN);
  if (failed.length > 0)
    throw new Error(`spaces stayed: ${JSON.stringify(failed)}`);
  const read = await readSpace(id, TestUser.GLOBAL_ADMIN);
  if (read.data?.node) throw new Error(`Space ${id} can still be read`);
};

/** `leave` returns the raw response, so a refusal is checked here: unchecked, it would leave the room behind silently. */
const leaveGroup = async (user: DisposableUser | undefined): Promise<void> => {
  if (!groupRoom || !user) return;
  const left = await matrixClient({ email: user.email }).leave(groupRoom);
  expect(left.status, `leave: ${JSON.stringify(left.body)}`).toBe(200);
};

test.afterAll(async () => {
  await runCleanup([
    ['close A', () => personaA?.close() ?? Promise.resolve()],
    ['close B', () => personaB?.close() ?? Promise.resolve()],
    // A group room goes away when its last member leaves.
    ['A leaves the group', () => leaveGroup(userA)],
    ['B leaves the group', () => leaveGroup(userB)],
    // The legacy factory's cleanUpBaseScenario deletes nothing in client-web (deleteSpacesOnCleanUp is off there),
    // so this file deletes its own Space tree, as the platform admin, and checks it is gone.
    ['delete the Space', () => deleteOwnSpace()],
    ['delete A', () => deleteDisposableUser(userA)],
    ['delete B', () => deleteDisposableUser(userB)],
  ]);
});

test.describe('unified mentions', () => {
  test('M-1 a comment mention picked from the list is stored in the Matrix form, shows as a chip and notifies the mentioned user once', async () => {
    expect(
      await mentionNotificationsOf(userB!),
      'a fresh user has no mention notification'
    ).toHaveLength(0);

    // A mentions B in the comment box, picking B from the "@" list.
    const page = pageA();
    const box = commentBox(await openPost(page));
    await pickMention(page, box, userB!.displayName);
    await box.pressSequentially(TEXT.comment);
    const answered = expectMatrixMessageSent(page);
    await box.press('Enter');
    await answered();
    await expect(box).toHaveValue('');

    // Stored: the Matrix form, as A's own session reads it back.
    expectStoredMentionOfB(
      await newestMessage(commentRoom, actorA, TEXT.comment),
      TEXT.comment
    );

    // Shown: B sees a chip with B's name, linking to B's profile.
    const comment = commentByAuthor(
      await openPost(pageB()),
      userA!.displayName,
      TEXT.comment
    );
    await expect(comment).toBeVisible();
    const chip = mentionChip(comment, userB!.displayName);
    await expect(chip).toBeVisible();
    await expect(chip).toHaveAttribute('href', profilePathB);

    // Notified: one mention notification for this room. M-5 checks it stays one once later events are processed.
    await expect
      .poll(
        async () =>
          (await mentionNotificationsOf(userB!)).filter(aboutCommentRoom)
            .length,
        {
          message: 'B gets a mention notification for the comment',
          timeout: 30_000,
        }
      )
      .toBe(1);
  });

  test('M-2 a group-chat mention picked from the list is stored in the Matrix form and shows as a chip', async () => {
    const page = pageA();
    await openGroup(page);
    const input = composer(page);
    await pickMention(page, input, userB!.displayName);
    await input.pressSequentially(TEXT.chat);
    const answered = expectMatrixMessageSent(page);
    await input.press('Enter');
    await answered();

    expectStoredMentionOfB(
      await newestMessage(groupRoom, actorA, TEXT.chat),
      TEXT.chat
    );

    await openGroup(pageB());
    const message = messageColumn(pageB(), TEXT.chat);
    await expect(message).toHaveCount(1, { timeout: 30_000 });
    const chip = mentionChip(message, userB!.displayName);
    await expect(chip).toBeVisible();
    await expect(chip).toHaveAttribute('href', profilePathB);
    // B's notification for it is asserted in M-5, after a later event is known to be processed.
  });

  test('M-3 a mention sent in the Element form shows as a chip in a comment and in a group chat', async () => {
    sentToA.elementComment = await sendAsB(
      commentRoom,
      elementMentionOfA(TEXT.elementComment)
    );
    sentToA.elementChat = await sendAsB(
      groupRoom,
      elementMentionOfA(TEXT.elementChat)
    );

    // The pill's own text is STALE_NAME without "@", so only a chip resolved from A's id is a link named "@<A's name>".
    const page = pageA();
    const comment = commentByAuthor(
      await openPost(page),
      userB!.displayName,
      TEXT.elementComment
    );
    await expect(comment).toBeVisible();
    const commentChip = mentionChip(comment, userA!.displayName);
    await expect(commentChip).toBeVisible();
    await expect(commentChip).toHaveAttribute('href', profilePathA);
    await expect(comment).toContainText(
      `@${userA!.displayName}: ${TEXT.elementComment}`
    );
    // Neither the pill's text nor the body's fallback reaches the screen: the chip shows the current name.
    await expect(comment).not.toContainText(STALE_NAME);

    await openGroup(page);
    const message = messageColumn(page, TEXT.elementChat);
    await expect(message).toHaveCount(1, { timeout: 30_000 });
    const chatChip = mentionChip(message, userA!.displayName);
    await expect(chatChip).toBeVisible();
    await expect(chatChip).toHaveAttribute('href', profilePathA);
    await expect(message).not.toContainText(STALE_NAME);
  });

  test('M-4 a typed "@Name" without a declared mention is plain text, in a comment and in a group chat', async () => {
    const typed = (text: string) => `@${userA!.displayName} ${text}`;
    sentToA.plainComment = await sendAsB(commentRoom, {
      msgtype: 'm.text',
      body: typed(TEXT.plainComment),
    });
    sentToA.plainChat = await sendAsB(groupRoom, {
      msgtype: 'm.text',
      body: typed(TEXT.plainChat),
    });

    // Positive control first: the message and its whole text are on screen; then nothing in it is a chip or a link.
    const page = pageA();
    const comment = commentByAuthor(
      await openPost(page),
      userB!.displayName,
      TEXT.plainComment
    );
    await expect(comment).toContainText(typed(TEXT.plainComment));
    await expect(mentionChip(comment, userA!.displayName)).toHaveCount(0);
    await expect(
      comment.getByRole('link', { name: userA!.displayName })
    ).toHaveCount(0);

    await openGroup(page);
    const message = messageColumn(page, TEXT.plainChat);
    await expect(message).toContainText(typed(TEXT.plainChat), {
      timeout: 30_000,
    });
    await expect(mentionChip(message, userA!.displayName)).toHaveCount(0);
    await expect(
      message.getByRole('link', { name: userA!.displayName })
    ).toHaveCount(0);
  });

  test('M-5 notifications settle: a mention notifies once, in a comment in-app and by email, in a group chat in-app only', async () => {
    // It is also US3-AS2: a mention declared by another Matrix client notifies like one made in the web client.
    await settleNotifications(TEXT.sentinel);

    // Totals from any room, then the split by room. A group chat's mention notifies in-app and by push, never by
    // email (spec 152-group-chat-mention-notify, FR-001 and D-7). M-4's typed "@A" raised nothing in either room.
    const notifiedA = await arrivedNotificationsOf(userA!, 3);
    expect(
      notifiedA,
      "A: three mention notifications in all (M-3's comment and chat, and the sentinel)"
    ).toHaveLength(3);
    expect(
      notifiedA.filter(aboutCommentRoom),
      "A: two for the post's comments (M-3's and the sentinel)"
    ).toHaveLength(2);
    expect(
      notifiedA.filter(aboutGroup),
      "A: one for the group chat (M-3's)"
    ).toHaveLength(1);
    // The totals alone would also hold if a typed name had notified A instead of a declared mention.
    const raisedBy = (eventId: string) =>
      notifiedA.filter(n => names(n, uuidOf(eventId)));
    expect(
      raisedBy(sentToA.elementComment),
      "A: M-3's comment mention raised one"
    ).toHaveLength(1);
    expect(
      raisedBy(sentToA.elementChat),
      "A: M-3's chat mention raised one"
    ).toHaveLength(1);
    expect(
      raisedBy(sentToA.plainComment),
      "A: M-4's typed name in the comment raised none"
    ).toHaveLength(0);
    expect(
      raisedBy(sentToA.plainChat),
      "A: M-4's typed name in the chat raised none"
    ).toHaveLength(0);
    const notifiedB = await arrivedNotificationsOf(userB!, 2);
    expect(
      notifiedB,
      "B: two mention notifications in all (M-1's comment and M-2's chat)"
    ).toHaveLength(2);
    expect(
      notifiedB.filter(aboutCommentRoom),
      "B: one for the post's comment (M-1's)"
    ).toHaveLength(1);
    const notifiedForGroup = notifiedB.filter(aboutGroup);
    expect(notifiedForGroup, "B: one for the group chat (M-2's)").toHaveLength(
      1
    );
    expect(
      notifiedForGroup[0].payload,
      'the notification says which chat it is about'
    ).toMatchObject({ chat_name: GROUP });

    await expect
      .poll(async () => (await mentionMailsTo(userA!.email)).length, {
        message: "A is mailed about M-3's comment and the sentinel",
        timeout: 30_000,
      })
      .toBeGreaterThanOrEqual(2);
    expect(
      await mentionMailsTo(userA!.email),
      "A: two mention mails in all (M-3's comment and the sentinel, not M-3's chat)"
    ).toHaveLength(2);
    // B's mail is waited for on its own: delivery is unordered, so it may land after A's.
    await expect
      .poll(async () => (await mentionMailsTo(userB!.email)).length, {
        message: "B is mailed about M-1's comment mention",
        timeout: 30_000,
      })
      .toBeGreaterThan(0);
    const mails = await mentionMailsTo(userB!.email);
    expect(
      mails,
      'B gets exactly one mention mail: the comment, not the chat'
    ).toHaveLength(1);
    // The mail quotes the stored body (contract, "Server"): "@Name", no draft token or profile address.
    const text = mailText(mails[0]);
    expect(text, 'the mail quotes the mention as "@Name"').toContain(
      `@${userB!.displayName} ${TEXT.comment}`
    );
    expect(text, 'no draft mention token in the mail').not.toContain('](');
  });

  test('M-6 a comment edited to mention someone new declares and notifies that person once', async () => {
    const page = pageA();
    const dialog = await openPost(page);
    await sendComment(page, commentBox(dialog), TEXT.beforeEdit, 'comment');
    const original = await newestMessage(commentRoom, actorA, TEXT.beforeEdit);
    expect(
      original.content['m.mentions']?.user_ids ?? [],
      'the comment mentions nobody before the edit'
    ).toEqual([]);
    editedCommentId = original.event_id;

    // A rewrites the comment through its Edit button, picking B from the "@" list.
    await commentByAuthor(dialog, userA!.displayName, TEXT.beforeEdit)
      .getByRole('button', { name: 'Edit', exact: true })
      .click();
    const editor = dialog.getByLabel('Edit comment', { exact: true });
    await editor.fill('');
    await pickMention(page, editor, userB!.displayName);
    await editor.pressSequentially(TEXT.afterEdit);
    const answered = expectMatrixMessageSent(page);
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await answered();

    // Stored: a replacement of the comment. Its new content is the Matrix form of a mention, and its top level
    // declares B, whom the comment did not mention before: that is the declaration the server notifies on.
    const edit = await newestMessage(commentRoom, actorA, TEXT.afterEdit);
    expect(edit.sender, 'edited by A').toBe(matrixIdA);
    expect(edit.content['m.relates_to'], 'it replaces the comment').toEqual({
      rel_type: 'm.replace',
      event_id: original.event_id,
    });
    expectContentMentionsB(edit.content['m.new_content'], TEXT.afterEdit);
    expect(
      edit.content['m.mentions'],
      'the edit declares B as newly mentioned'
    ).toEqual({ user_ids: [matrixIdB] });

    // Shown: B sees the edited comment with the chip, and the old text is gone.
    const dialogB = await openPost(pageB());
    const comment = commentByAuthor(
      dialogB,
      userA!.displayName,
      TEXT.afterEdit
    );
    await expect(comment).toContainText('Edited');
    await expect(mentionChip(comment, userB!.displayName)).toHaveAttribute(
      'href',
      profilePathB
    );
    await expect(dialogB.getByText(TEXT.beforeEdit)).toHaveCount(0);

    // Notified once on each channel, on top of M-5's totals (spec 152-group-chat-mention-notify, US3 scenario 3).
    await settleNotifications(TEXT.sentinelAfterEdit);
    // One more of each than in M-5.
    const mails = await expectTotalsOfB({ inApp: 3, comments: 2, mails: 2 });
    expect(
      mails.filter(mail =>
        mailText(mail).includes(`@${userB!.displayName} ${TEXT.afterEdit}`)
      ),
      'one of them quotes the edited comment'
    ).toHaveLength(1);
  });

  test('M-7 a mention in the caption of an image comment is stored in the Matrix form, shows as a chip beside the image and notifies once', async () => {
    // Regression guard for client-web#10950: the caption was sent without its HTML form, so no reader saw a chip.
    const page = pageA();
    const dialog = await openPost(page);
    const box = commentBox(dialog);
    const image = `mention-${RUN}.png`;
    await pickFile(
      page,
      dialog.getByRole('button', { name: 'Add image', exact: true }),
      {
        name: image,
        mimeType: 'image/png',
        buffer: readFileSync(createPngFixture()),
      }
    );
    await expect(
      dialog.getByRole('list', { name: 'Files to send', exact: true })
    ).toContainText(image);
    await pickMention(page, box, userB!.displayName);
    await box.pressSequentially(TEXT.caption);
    const answered = expectMatrixMessageSent(page);
    await dialog.getByRole('button', { name: 'Send', exact: true }).click();
    await answered();

    // Stored: one image message whose caption is the Matrix form of M-1.
    const stored = await newestMessage(commentRoom, actorA, TEXT.caption);
    expect(stored.content.msgtype, 'sent as an image').toBe('m.image');
    expect(stored.content.url, 'it carries the media').toMatch(/^mxc:\/\/.+/);
    expectStoredMentionOfB(stored, TEXT.caption);

    // Shown: B sees the image, and the caption's mention as a chip to B's profile.
    const comment = commentByAuthor(
      await openPost(pageB()),
      userA!.displayName,
      TEXT.caption
    );
    await expect(
      comment.getByRole('img', { name: image }),
      'B sees the image'
    ).toBeVisible();
    await expect(
      mentionChip(comment, userB!.displayName),
      'the caption mentions B as a chip'
    ).toHaveAttribute('href', profilePathB);

    // Notified once on each channel, on top of M-6's totals.
    await settleNotifications(TEXT.sentinelAfterCaption);
    const mails = await expectTotalsOfB({ inApp: 4, comments: 3, mails: 3 });
    expect(
      mails.filter(mail =>
        mailText(mail).includes(`@${userB!.displayName} ${TEXT.caption}`)
      ),
      'one of them quotes the caption'
    ).toHaveLength(1);
  });

  test('M-8 editing a comment again with its mention kept declares nobody new and notifies nobody again', async () => {
    // US3-AS4 and US1-AS3 ("keep"): the comment of M-6, which mentions B since its first edit.
    const page = pageA();
    const dialog = await openPost(page);
    await commentByAuthor(dialog, userA!.displayName, TEXT.afterEdit)
      .getByRole('button', { name: 'Edit', exact: true })
      .click();
    const editor = dialog.getByLabel('Edit comment', { exact: true });
    await expect(editor).toHaveValue(
      `@${userB!.displayName} ${TEXT.afterEdit}`
    );
    await editor.press('End');
    await editor.pressSequentially(' once more');
    const answered = expectMatrixMessageSent(page);
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await answered();

    // Stored: the new content still mentions B; the top level, which the server notifies on, names nobody.
    const edit = await newestMessage(commentRoom, actorA, TEXT.secondEdit);
    expect(edit.content['m.relates_to'], 'it replaces the comment').toEqual({
      rel_type: 'm.replace',
      event_id: editedCommentId,
    });
    expectContentMentionsB(edit.content['m.new_content'], TEXT.secondEdit);
    expect(
      edit.content['m.mentions']?.user_ids ?? [],
      'the second edit declares nobody as newly mentioned'
    ).toEqual([]);

    // Shown: B still sees the mention as a chip.
    const comment = commentByAuthor(
      await openPost(pageB()),
      userA!.displayName,
      TEXT.secondEdit
    );
    await expect(mentionChip(comment, userB!.displayName)).toHaveAttribute(
      'href',
      profilePathB
    );

    // Not notified again on either channel: M-7's totals stand.
    await settleNotifications(TEXT.sentinelAfterSecondEdit);
    await expectTotalsOfB({ inApp: 4, comments: 3, mails: 3 });
  });
});
