// spec: client-web/src/functional-e2e/forum-discussions/forum-discussions-test-plan.md
// W2 journey 12 (docs/qa/server-rebuild/plan.md § W2), audit row E5
// (mentions): a user picks another user from the comment box's "@" list and
// sends the comment. The stored message must carry a mention that resolves to
// exactly that user's profile, the rendered comment must link to it, and the
// mentioned user must get one in-app "you were mentioned" notification for
// this room.
//
// The mention pipeline is room-agnostic. A room's "@" list offers the people
// who can read it, so no Space membership is needed on the forum. The stored
// form's details, chat and the notification mails are covered by
// mentions/unified-mentions.spec.ts (workspace#145).
//
// The discussion is seeded through the lib (its creation is US1's subject);
// both users are disposable. Runs nightly with J2-1 (plan R-1).

import { test, expect } from '@playwright/test';
import {
  matrixClient,
  matrixRoomId,
  matrixUserId,
  TestUserManager,
  uuidOf,
} from '@alkemio/tests-lib';
import { mentionChip, pickMention } from '../helpers/mention.helper';
import {
  baseUrl,
  commentBox,
  commentByAuthor,
  createForumDiscussion,
  deleteDisposableUser,
  deleteDiscussionsByTitlePrefix,
  discussionHeading,
  discussionMessages,
  expectMatrixMessageSent,
  notificationsOf,
  openPersonaPage,
  profileUrlOf,
  registerDisposableUser,
  runCleanup,
  runId,
  serverDiscussion,
  type DisposableUser,
  type PersonaPage,
} from './forum-discussions.helpers';

const RUN = runId();
const TITLE = `W2 mention ${RUN}`;
const AFTER = `please have a look ${RUN}`;

let mentioner: DisposableUser | undefined;
let mentioned: DisposableUser | undefined;
let mentionerPage: PersonaPage | undefined;
let discussionId = '';
let discussionUrl = '';
/** Phoenix notification kinds are strings (`user.mentioned`). */
const MENTIONED = /mention/i;

test.beforeAll(async ({ browser }) => {
  test.setTimeout(180_000);
  await TestUserManager.ensure();
  mentioner = await registerDisposableUser(`mentioner ${RUN}`);
  mentioned = await registerDisposableUser(`mentioned ${RUN}`);
  const created = await createForumDiscussion('help', {
    title: TITLE,
    description: `Seeded for the W2 mention walk ${RUN}.`,
  });
  discussionId = created.id;
  discussionUrl = created.url;
  mentionerPage = await openPersonaPage(browser, mentioner.email);
});

test.afterAll(async () => {
  await runCleanup([
    ['close mentioner', () => mentionerPage?.close() ?? Promise.resolve()],
    ['delete discussion', () => deleteDiscussionsByTitlePrefix(TITLE)],
    ['delete mentioner', () => deleteDisposableUser(mentioner)],
    ['delete mentioned', () => deleteDisposableUser(mentioned)],
  ]);
});

test.describe('mentions', () => {
  test('E5-1 a user mentions another user in a comment; the stored mention resolves to that user, the comment links to their profile, and they are notified once', async () => {
    const page = mentionerPage!.page;
    // The server answers the profile URL as a path; the base only makes it parseable.
    const mentionedPath = new URL(await profileUrlOf(mentioned!), baseUrl)
      .pathname;
    const mentionedActor = { email: mentioned!.email };
    const before = await notificationsOf(mentionedActor, MENTIONED);
    expect(before, 'a fresh user has no mention notification').toHaveLength(0);

    await page.goto(discussionUrl);
    await expect(discussionHeading(page, TITLE)).toBeVisible();
    const box = commentBox(page.getByRole('main'));
    await pickMention(page, box, mentioned!.displayName);
    await box.pressSequentially(AFTER);
    const answered = expectMatrixMessageSent(page);
    await box.press('Enter');
    await answered();
    await expect(box).toHaveValue('');

    // Stored: the message in the discussion's Matrix room carries the mention of exactly that user.
    const stored = await serverDiscussion(discussionId);
    const messages = await discussionMessages(stored.room!.id);
    expect(messages).toHaveLength(1);
    expect(messages[0].body).toBe(`@${mentioned!.displayName} ${AFTER}`);
    expect(messages[0].event.content['m.mentions']).toEqual({
      user_ids: [await matrixUserId(mentioned!.id)],
    });
    expect(uuidOf(messages[0].sender)).toBe(mentioner!.id);

    // Rendered, after a reload: the mention is a link to that profile.
    await page.reload();
    const comment = commentByAuthor(page, mentioner!.displayName, AFTER);
    await expect(comment).toBeVisible();
    await expect(mentionChip(comment, mentioned!.displayName)).toHaveAttribute(
      'href',
      mentionedPath
    );

    // Notified once. The settle signal is an event: a second mention, sent after the comment, has reached the user, so
    // a duplicate for the comment would be in the total (its residual is in mentions-test-plan.md › Settle).
    const sentinel = await matrixClient({ email: mentioner!.email }).sendEvent(
      await matrixRoomId(stored.room!.id),
      'm.room.message',
      {
        msgtype: 'm.text',
        body: `@${mentioned!.displayName} sentinel ${RUN}`,
        'm.mentions': { user_ids: [await matrixUserId(mentioned!.id)] },
      }
    );
    expect(sentinel.status, `sentinel: ${JSON.stringify(sentinel.body)}`).toBe(
      200
    );
    const naming = async (eventId: string) =>
      (await notificationsOf(mentionedActor, MENTIONED)).filter(n =>
        JSON.stringify(n.payload ?? {}).includes(uuidOf(eventId))
      );
    await expect
      .poll(async () => (await naming(sentinel.body.event_id)).length, {
        message:
          'the mentioned user is notified of the sentinel (the settle signal)',
        timeout: 30_000,
      })
      .toBe(1);
    // Delivery is unordered: the comment's own notification may land after the sentinel's.
    await expect
      .poll(async () => (await naming(messages[0].eventId)).length, {
        message: 'the mentioned user is notified of the comment',
        timeout: 30_000,
      })
      .toBeGreaterThan(0);
    const forComment = await naming(messages[0].eventId);
    expect(forComment, 'one mention notification for the comment').toHaveLength(
      1
    );
    expect(JSON.stringify(forComment[0].payload)).toContain(stored.room!.id);
    expect(
      await notificationsOf(mentionedActor, MENTIONED),
      'two mention notifications in all: the comment and the sentinel'
    ).toHaveLength(2);
  });
});
