// spec: client-web/src/functional-e2e/mentions/mentions-test-plan.md
// workspace#145-unified-mentions (client-web#10885): a chat or comment mention has one stored meaning, the
// mentioned actor by stable id, in the standard Matrix form (specs/145-unified-mentions/contracts/
// matrix-mention-event.md): `body` reads `@Name`, `formatted_body` holds a `matrix.to` anchor, `m.mentions` names
// the user. The web client writes that form and reads it back as a chip, whichever Matrix client sent it, and shows
// a typed `@Name` without a declared mention as plain text.
//
// One serial walk with two disposable users, A and B, in their own browser contexts, over two rooms both can read:
// the comment room of a post in a Space both are members of (seeded through the lib) and a group conversation of A
// and B (created by A over Matrix, as in file-uploads MA-1). Not a forum discussion: forum-discussions E5-1 is
// skipped because a forum's "@" list offered nobody, and the slice's plan names a Space post. Every stored message is read back from Node with
// the sender's own session (`matrixClient(await sessionActor(page)).messages()`).
//
// @local-stack: comments and chat go browser → Matrix, which the shared test cluster cannot serve.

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
import {
  composer,
  messageColumn,
  openChatPanel,
  openConversation,
} from '../chat-avatars/chat-avatars.helpers';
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
 * The stored event is the Matrix form of "A mentions B" (contract rules 1–4): `body` reads `@<B's name>` with no
 * draft token or address, `formatted_body` holds one `matrix.to` anchor to B whose text is B's name, and
 * `m.mentions` names exactly B.
 */
const expectStoredMentionOfB = (event: MatrixEvent, text: string): void => {
  const { content } = event;
  expect(event.sender, 'sent by A').toBe(matrixIdA);
  expect(content.body, 'body reads "@Name" and the text').toBe(
    `@${userB!.displayName} ${text}`
  );
  expect(content.body, 'no draft mention token in the body').not.toContain(
    ']('
  );
  expect(content.body, 'no profile address in the body').not.toMatch(
    /https?:\/\//
  );
  expect(content.format, 'the message declares its HTML form').toBe(
    MATRIX_HTML
  );
  expect(
    content.formatted_body,
    'the HTML form holds a matrix.to pill to B'
  ).toContain(
    `<a href="https://matrix.to/#/${matrixIdB}">${userB!.displayName}</a>`
  );
  expect(content.formatted_body, 'the HTML form keeps the text').toContain(
    text
  );
  expect(content['m.mentions'], 'm.mentions names exactly B').toEqual({
    user_ids: [matrixIdB],
  });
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

/**
 * What a mail reads, as text. The mention mail is HTML only (its `text` part is empty), so the HTML is read with its
 * markup, style blocks and entities removed and its white space collapsed.
 */
const mailText = (mail: { text: string | null; html: string | null }): string =>
  mail.text ||
  (mail.html ?? '')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_m, code: string) =>
      String.fromCharCode(Number(code))
    )
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ');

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

/** Whether a notification is about the post's comment room (its payload carries the room's id). */
const aboutCommentRoom = (notification: { payload?: unknown }): boolean =>
  JSON.stringify(notification.payload ?? {}).includes(commentRoomUuid);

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

test.afterAll(async () => {
  await runCleanup([
    ['close A', () => personaA?.close() ?? Promise.resolve()],
    ['close B', () => personaB?.close() ?? Promise.resolve()],
    // A group room goes away when its last member leaves.
    [
      'A leaves the group',
      () =>
        groupRoom
          ? matrixClient({ email: userA!.email }).leave(groupRoom)
          : Promise.resolve(),
    ],
    [
      'B leaves the group',
      () =>
        groupRoom
          ? matrixClient({ email: userB!.email }).leave(groupRoom)
          : Promise.resolve(),
    ],
    // The legacy factory's cleanUpBaseScenario deletes nothing in client-web (deleteSpacesOnCleanUp is off there),
    // so this file deletes its own Space tree, as the platform admin, and checks it is gone.
    ['delete the Space', () => deleteOwnSpace()],
    ['delete A', () => deleteDisposableUser(userA)],
    ['delete B', () => deleteDisposableUser(userB)],
  ]);
});

test.describe('unified mentions', { tag: '@local-stack' }, () => {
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
    // A conversation sends no mention notification: asserted in M-5, after a later event is known to be processed.
  });

  test('M-3 a mention sent in the Element form shows as a chip in a comment and in a group chat', async () => {
    await sendAsB(commentRoom, elementMentionOfA(TEXT.elementComment));
    await sendAsB(groupRoom, elementMentionOfA(TEXT.elementChat));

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
    await sendAsB(commentRoom, {
      msgtype: 'm.text',
      body: typed(TEXT.plainComment),
    });
    await sendAsB(groupRoom, {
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

  test('M-5 notifications settle: the comment mention notified B exactly once in-app and by email, the chat mention not at all', async () => {
    // The settle signal is an event, not a time: one more Element-form comment mention of A, sent after every event
    // M-1..M-4 sent. Once ITS notification and mail reach A, every earlier event has been processed, so the totals
    // below see a wrong notification from any of them (M-2's and M-3's chats, M-4's typed "@A").
    // It is also US3-AS2: a mention declared by another Matrix client notifies like one made in the web client.
    // RESIDUAL: server-go delivers outbox rows at least once and unordered across rows
    // (docs/events-notifications-search.md, "Delivery guarantees"), so a RETRIED earlier row could still land after
    // the signal. Its consumers hold one message at a time (MaxAckPending = 1), so in a run without retries the
    // signal is exact. No product constant bounds a retry (the backoff runs to 10 minutes).
    const sentinel = uuidOf(
      await sendAsB(commentRoom, elementMentionOfA(TEXT.sentinel))
    );
    const isSentinel = (notification: { payload?: unknown }): boolean =>
      JSON.stringify(notification.payload ?? {}).includes(sentinel);
    await expect
      .poll(
        async () => (await mentionNotificationsOf(userA!)).some(isSentinel),
        {
          message:
            "A is notified of the sentinel's mention (the settle signal)",
          timeout: 30_000,
        }
      )
      .toBe(true);
    // Totals, not per-room counts. A: M-3's comment and the sentinel, both in the post's comment room; M-3's chat and
    // M-4's typed "@A" raised nothing. B: only M-1's comment, so M-2's chat mention raised none.
    const notifiedA = await mentionNotificationsOf(userA!);
    expect(
      notifiedA,
      "A: two mention notifications in all (M-3's comment and the sentinel)"
    ).toHaveLength(2);
    expect(
      notifiedA.every(aboutCommentRoom),
      "A's notifications are both for the post's comment"
    ).toBe(true);
    const notified = await mentionNotificationsOf(userB!);
    expect(
      notified,
      'B: one mention notification in all (a conversation sends none)'
    ).toHaveLength(1);
    expect(
      aboutCommentRoom(notified[0]),
      "B's notification is for the post's comment"
    ).toBe(true);

    // Email, the other channel a new user has on (US3-AS1: one per enabled channel). Same settle signal: A's mail
    // for the sentinel.
    await expect
      .poll(
        async () =>
          (await mentionMailsTo(userA!.email)).some(mail =>
            mailText(mail).includes(TEXT.sentinel)
          ),
        {
          message:
            "A is mailed about the sentinel's mention (the settle signal)",
          timeout: 30_000,
        }
      )
      .toBe(true);
    expect(
      await mentionMailsTo(userA!.email),
      "A: two mention mails in all (M-3's comment and the sentinel)"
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
});
