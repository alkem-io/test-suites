// spec: client-web/src/functional-e2e/forum-discussions/forum-discussions-test-plan.md
// W2 journey 12 (docs/qa/server-rebuild/plan.md § W2), audit row E5
// (mentions): a user picks another user from the comment box's "@" list and
// sends the comment. The stored message must carry a mention that resolves to
// exactly that user's profile, the rendered comment must link to it, and the
// mentioned user must get one in-app "you were mentioned" notification for
// this room.
//
// The mention pipeline is room-agnostic (server `RoomMentionsService` parses
// every room message the same way), so the platform forum stands in for any
// commentable surface: its "@" list is platform-wide, so no Space membership
// is needed. Which users a Space's "@" list offers is covered by
// contributors-crud VC 3.5 (positive control: a member is offered).
//
// The discussion is seeded through the lib (its creation is US1's subject);
// both users are disposable. The comment rides the discussion's Matrix room
// and the notification the inbound Matrix event, so the whole file is
// `@local-stack` (plan R-1).

import { test, expect } from '@playwright/test';
import { TestUserManager, uuidOf } from '@alkemio/tests-lib';
import {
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

test.describe('mentions', { tag: '@local-stack' }, () => {
  // CLIENT GAP: the comment box's "@" list is still fed by the legacy
  // `platform.forum.mentionableContributors` query (ForumMentionableUsers.graphql,
  // useMentionableContributors.ts), which Phoenix does not serve — typing
  // "@mentioned<RUN>" opens no listbox (run evidence: 0 options after 15 s).
  test.skip('E5-1 (CLIENT GAP: forum "@" mention list uses legacy platform.forum.mentionableContributors) a user mentions another user in a comment; the stored mention resolves to that user, the comment links to their profile, and they are notified once', async () => {
    const page = mentionerPage!.page;
    const mentionedUrl = await profileUrlOf(mentioned!);
    const mentionedActor = { email: mentioned!.email };
    const before = await notificationsOf(mentionedActor, MENTIONED);
    expect(before, 'a fresh user has no mention notification').toHaveLength(0);

    await page.goto(discussionUrl);
    await expect(discussionHeading(page, TITLE)).toBeVisible();
    const box = commentBox(page.getByRole('main'));
    await box.click();
    // The display name is "Crud mentioned<RUN>"; the run id makes the search unique.
    await box.pressSequentially(`@mentioned${RUN}`);
    const option = page
      .getByRole('listbox')
      .getByRole('option', { name: new RegExp(`^${mentioned!.displayName}`) });
    await expect(option).toHaveCount(1);
    await option.click();
    await expect(box).toHaveValue(`@${mentioned!.displayName} `);
    await box.pressSequentially(AFTER);
    const answered = expectMatrixMessageSent(page);
    await box.press('Enter');
    await answered();
    await expect(box).toHaveValue('');

    // Stored: the message in the discussion's Matrix room carries the mention of exactly that user.
    const stored = await serverDiscussion(discussionId);
    const messages = await discussionMessages(stored.room!.id);
    expect(messages).toHaveLength(1);
    expect(messages[0].body).toContain(AFTER);
    expect(messages[0].body).toContain(mentioned!.displayName);
    expect(uuidOf(messages[0].sender)).toBe(mentioner!.id);

    // Rendered, after a reload: the mention is a link to that profile.
    await page.reload();
    const comment = commentByAuthor(page, mentioner!.displayName, AFTER);
    await expect(comment).toBeVisible();
    await expect(
      comment.getByRole('link', { name: new RegExp(mentioned!.displayName) })
    ).toHaveAttribute('href', new RegExp(`${new URL(mentionedUrl).pathname}$`));

    // Notified: one mention notification for this room, addressed to the mentioned user.
    await expect
      .poll(async () => (await notificationsOf(mentionedActor, MENTIONED)).length, {
        message: 'the mentioned user gets a mention notification',
        timeout: 30_000,
      })
      .toBe(1);
    const [notification] = await notificationsOf(mentionedActor, MENTIONED);
    expect(JSON.stringify(notification.payload ?? {})).toContain(stored.room!.id);
  });
});
