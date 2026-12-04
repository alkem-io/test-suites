import { test, expect, Page } from '@playwright/test';
import { openSettingsSection } from '../helpers/settings-section.helper';
import { delay, UniqueIDGenerator } from '@alkemio/tests-lib';
import {
  baseUrl,
  conversationNamesOf,
  markMailboxes,
  newContextPage,
  newMailsOf,
  openChatPanel,
  openConversationByName,
  password,
  digestTestTimeoutMs,
  digestWindow,
  PUSH_COUNTER_GAP_REASON,
  pushPublishedTotal,
  signIn,
  registerAndVerifyUser,
  sendMessage,
  SETUP_TIMEOUT_MS,
  settledPushDelta,
  subscribeToPush,
  waitForNewMails,
} from './messaging.helpers';

/**
 * @forge-acceptance
 *
 * Live acceptance walk for workspace#034-messaging-notifications, User Story
 * 2 ("Know when someone messages my group", P1) — see
 * specs/034-messaging-notifications/spec.md and repos.yaml
 * (forge.verification.tracks[type=acceptance].stories[story=US2]).
 *
 * Push is verified at the EMIT/queue-publish-count boundary only (Operator
 * Ruling 3c) via the RabbitMQ management API (`alkemio-push-notifications`
 * cumulative publish counter) — never real browser delivery (no VAPID keys
 * in the acceptance overlay). Email content IS asserted directly against
 * the mail sink (MailSlurper or Swarmail), a real sink.
 *
 * MAIL. The sink is shared with every other suite on the stack, so this walk
 * never prunes it and never counts the whole inbox. Each mail scenario marks
 * all four personas' mailboxes (A, B, C, D) right before its send and asserts
 * only on what arrived for each since (`markMailboxes` / `newMailsOf` /
 * `waitForNewMails` in `messaging.helpers.ts`). "Zero email" means zero to
 * any of the four; "exactly one to B" also pins zero to A, C and D.
 *
 * Covers US2-AS1..AS5. Scenarios share one group conversation (A, B, C) and
 * run in order — later scenarios depend on earlier ones' state.
 *
 * TIMING (Operator Ruling R4). Nothing is sent on message arrival. Each
 * channel is debounced on its own per-(recipient, channel, kind) track and
 * dispatched by a sweep once that track's quiet period has elapsed, so every
 * wait here derives from `digestWindow(...)` — including the per-test
 * timeouts, which the previous revision hard-coded at 90s and which therefore
 * did NOT scale with the window they were waiting on. The literal
 * `delay(31_000)` that used to sit in AS3 (waiting out a 30s email
 * suppression window that R4 deleted) is gone with it.
 *
 * Nobody reads the group conversation during this walk, so no digest is ever
 * cancelled — the cancellation path is US5's, covered by the server-api
 * read-state it-spec.
 *
 * Personas are registered INLINE through the real sign-up flow rather than
 * reusing the repo's session-based storage-state fixtures in `.auth/` — see
 * `messaging.helpers.ts`, which holds that rationale and every fixture this
 * walk shares with US1/US3.
 */

const EVIDENCE_DIR = process.env.FORGE_EVIDENCE_DIR;

// The two group tracks this walk exercises. Registration/setup steps keep a
// fixed timeout (they wait on Kratos and the mail catcher, not on a digest).
const groupPush = digestWindow('push', 'group');
const groupEmail = digestWindow('email', 'group');

async function snap(page: Page, name: string) {
  if (!EVIDENCE_DIR) return;
  await page
    .screenshot({ path: `${EVIDENCE_DIR}/${name}.png`, fullPage: true })
    .catch(() => {});
}

function groupEmailToggle(page: Page) {
  return page.locator(
    '[aria-label="Toggle Email notification for: Receive a notification when someone posts in a group chat I am a member of"]'
  );
}

function groupPushToggle(page: Page) {
  return page.locator(
    '[aria-label="Toggle Push notification for: Receive a notification when someone posts in a group chat I am a member of"]'
  );
}

// Same split as US1: queue counters plus digest windows, so the walk runs on
// the local-stack runner only.
test.describe(
  'US2 - group message notifications',
  { tag: '@local-stack' },
  () => {
    // PHOENIX GAP: every walk here reads the RabbitMQ push publish counter (and settles on the legacy
    // notifications service's digest windows); Phoenix has neither — see PUSH_COUNTER_GAP_REASON.
    test.skip(true, PUSH_COUNTER_GAP_REASON);
    test.describe.configure({ mode: 'serial' });

    // A run-unique suffix on every persona's first name — not just their email
    // — so repeated local runs against the same never-reset dev stack can
    // never resolve a user-picker/removal search to a STALE same-day persona
    // from an earlier run (display names, unlike emails, are otherwise
    // identical across runs and Playwright's role-based locators match on
    // accessible name).
    const runSuffix = UniqueIDGenerator.getID();
    const groupName = `Us2Group${runSuffix}`;
    const nameA = `Us2A${runSuffix}`;
    const nameB = `Us2B${runSuffix}`;
    const nameC = `Us2C${runSuffix}`;
    const nameD = `Us2D${runSuffix}`;
    let userAEmail: string;
    let userBEmail: string;
    let userCEmail: string;
    let userDEmail: string;
    const everyone = () => ({
      a: userAEmail,
      b: userBEmail,
      c: userCEmail,
      d: userDEmail,
    });
    // A's display name is no longer asserted on: an R4 group digest names the
    // CONVERSATION, not the sender (data-model 9.1), so the subject carries G's
    // name rather than A's.

    test('setup: register A (sender) with a push subscription', async ({
      page,
    }) => {
      test.setTimeout(SETUP_TIMEOUT_MS);
      ({ email: userAEmail } = await registerAndVerifyUser(
        page,
        'us2a',
        nameA,
        'Sender'
      ));
      // A is the SENDER and must never be notified — but that only means
      // something if A could have been. Give A a subscription too (as US1 does),
      // so AS1's "delta is exactly 2" is a real candidate-resolution assertion
      // (B and C, never A) rather than an accidental pass on "A has no
      // subscription for the adapter to publish to anyway".
      await subscribeToPush(page, 'us2a');
    });

    test('setup: register B (member)', async ({ page }) => {
      test.setTimeout(SETUP_TIMEOUT_MS);
      ({ email: userBEmail } = await registerAndVerifyUser(
        page,
        'us2b',
        nameB,
        'Member'
      ));
      await subscribeToPush(page, 'us2b');
    });

    test('setup: register C (member)', async ({ page }) => {
      test.setTimeout(SETUP_TIMEOUT_MS);
      ({ email: userCEmail } = await registerAndVerifyUser(
        page,
        'us2c',
        nameC,
        'Member'
      ));
      await subscribeToPush(page, 'us2c');
    });

    test('setup: register D (non-member)', async ({ page }) => {
      test.setTimeout(SETUP_TIMEOUT_MS);
      ({ email: userDEmail } = await registerAndVerifyUser(
        page,
        'us2d',
        nameD,
        'NonMember'
      ));
    });

    test('US2-AS1: group G (A,B,C) default settings — A sends, B+C get a push emit each, zero email', async ({
      page,
    }) => {
      test.setTimeout(digestTestTimeoutMs([groupPush, groupEmail]));

      await signIn(page, userAEmail);
      await openChatPanel(page);
      await page.getByRole('button', { name: 'New message' }).click();
      const search = page.getByRole('textbox', { name: 'Search people…' });
      await search.fill(`${nameB} Member`);
      await page
        .getByRole('button', { name: `${nameB} Member` })
        .first()
        .click();
      await search.fill(`${nameC} Member`);
      await page
        .getByRole('button', { name: `${nameC} Member` })
        .first()
        .click();
      await page.getByRole('button', { name: 'Start group chat' }).click();

      // Rename the group to a unique, findable name via the group-settings dialog.
      await page.getByRole('button', { name: 'Group settings' }).click();
      await page.getByLabel('Group name').fill(groupName);
      await page.getByRole('button', { name: 'Save' }).click();
      await expect(page.getByText(groupName).first()).toBeVisible({
        timeout: 10_000,
      });

      const mailboxes = await markMailboxes(everyone());
      const baseline = await pushPublishedTotal();

      await sendMessage(page, 'US2-AS1 default-settings group message from A');

      // B and C each have their own `push:group` track, but the same message
      // armed both, so both flush within one quiet period. Poll bound covers
      // `push:group` quiet + sweep + settle — the pushes are debounced, not
      // immediate. The settle then covers `email:group` at its MAX-DELAY bound,
      // the slowest of the four tracks, so ONE wait serves both halves: the
      // delta is asserted to be EXACTLY 2 against a stable counter (read at the
      // moment it first reached 2, a third publish — an over-broad recipient
      // set, or A wrongly notified about her own message — would never be
      // observed), and "zero email" is measured past the point at which a
      // default-on email would provably have been dispatched.
      const delta = await settledPushDelta(baseline, 2, {
        pollTimeoutMs: groupPush.quietGraceMs,
        settleMs: groupEmail.maxDelayGraceMs,
      });
      await snap(page, 'US2-AS1-after-send');
      expect(delta).toBe(2);

      const newMail = await newMailsOf(mailboxes);
      for (const who of ['a', 'b', 'c', 'd']) {
        expect(newMail[who], `email to ${who.toUpperCase()}`).toHaveLength(0);
      }
    });

    test('US2-AS2: B enables group email — A sends, B receives exactly one email naming G, no content, deep link', async ({
      browser,
    }) => {
      test.setTimeout(digestTestTimeoutMs(groupEmail));

      const { context: bContext, page: bPage } = await newContextPage(browser);
      await signIn(bPage, userBEmail);
      await bPage.goto(`${baseUrl}/user/me/settings/notifications`);
      // Rows sit in collapsed groups (client-web#10437); messaging is under User Notifications.
      await openSettingsSection(bPage, /^User Notifications/);
      const emailToggle = groupEmailToggle(bPage);
      await expect(emailToggle).toHaveAttribute('aria-checked', 'false');
      await emailToggle.click();
      await expect(emailToggle).toHaveAttribute('aria-checked', 'true');
      await snap(bPage, 'US2-AS2-B-enables-group-email');
      await bContext.close();

      const { context: aContext, page: aPage } = await newContextPage(browser);
      await signIn(aPage, userAEmail);
      await openConversationByName(aPage, groupName);
      const mailboxes = await markMailboxes(everyone());
      await sendMessage(
        aPage,
        'US2-AS2 group message after B enabled group email'
      );

      // Poll bound covers `email:group` quiet + sweep + settle; the settle then
      // re-reads at the MAX-DELAY bound so "exactly one" is read from a stable
      // inbox. Without it this would prove only "at least one, sampled at the
      // first poll that saw it" — a second, wrongly-addressed digest (C, or A
      // for her own message) sits on that recipient's own track and can land
      // long after B's.
      const toB = await waitForNewMails(mailboxes.b, 1, {
        timeout: groupEmail.quietGraceMs,
        settleMs: groupEmail.maxDelayGraceMs,
      });
      expect(toB, 'digests to B').toHaveLength(1);
      const others = await newMailsOf(mailboxes);
      for (const who of ['a', 'c', 'd']) {
        expect(others[who], `email to ${who.toUpperCase()}`).toHaveLength(0);
      }

      const mail = toB[0];
      await snap(aPage, 'US2-AS2-after-send');
      expect(mail).toBeDefined();
      // R4 group digests report CONVERSATIONS, not senders — a digest can span
      // several groups, so there is no single sender to name (data-model 9.1).
      // The count is not pinned: nobody reads the group during this serial walk,
      // so B's unread total also carries AS1's message, and a digest reports
      // what is still unread at fire time. What US2-AS2 claims is that the
      // subject names G.
      expect(mail!.subject).toMatch(
        new RegExp(
          `^(New message in ${groupName}|\\d+ new messages in ${groupName})$`
        )
      );
      expect(mail!.body).not.toContain(
        'US2-AS2 group message after B enabled group email'
      );
      expect(mail!.body).toContain('/settings/notifications');
      await aContext.close();
    });

    test('US2-AS3: D (never invited, email enabled) receives nothing while B (a real member) does', async ({
      browser,
    }) => {
      test.setTimeout(digestTestTimeoutMs(groupEmail, { cycles: 3 }));

      // D has the channel enabled too — proves absence is membership-driven,
      // not merely "D never opted in" (mirrors test-suites:T004 negative matrix).
      const { context: dContext, page: dPage } = await newContextPage(browser);
      await signIn(dPage, userDEmail);
      await dPage.goto(`${baseUrl}/user/me/settings/notifications`);
      // Rows sit in collapsed groups (client-web#10437); messaging is under User Notifications.
      await openSettingsSection(dPage, /^User Notifications/);
      const dEmailToggle = groupEmailToggle(dPage);
      await expect(dEmailToggle).toHaveAttribute('aria-checked', 'false');
      await dEmailToggle.click();
      await expect(dEmailToggle).toHaveAttribute('aria-checked', 'true');
      // D never received an invite — confirm the group conversation is absent
      // from D's own chat list.
      await openChatPanel(dPage);
      await expect(dPage.getByRole('button', { name: groupName })).toHaveCount(
        0
      );
      await snap(dPage, 'US2-AS3-D-chat-panel-no-group');
      await dContext.close();

      // The `delay(31_000)` that used to sit here waited out a 30s email
      // suppression window that R4 deleted (D-8). The reason to wait now is
      // different and derived, not literal: AS2's send armed B's `email:group`
      // track, and if that digest were still pending, this scenario's send would
      // simply reset the same debounce and produce ONE email covering both — an
      // outcome the count assertion below could not distinguish from a genuine
      // failure. Grace covers `email:group` at its MAX-DELAY bound, so AS2's
      // digest has provably flushed and this scenario starts from a clean track.
      // eslint-disable-next-line no-restricted-syntax -- drains the previous scenario's track to its MAX-DELAY bound before a clean slate
      await delay(groupEmail.maxDelayGraceMs);

      const { context: aContext, page: aPage } = await newContextPage(browser);
      await signIn(aPage, userAEmail);
      await openConversationByName(aPage, groupName);
      const mailboxes = await markMailboxes(everyone());
      await sendMessage(aPage, 'US2-AS3 D is not a member of this group');

      // Poll bound covers `email:group` quiet + sweep + settle for B's digest.
      const toB = await waitForNewMails(mailboxes.b, 1, {
        timeout: groupEmail.quietGraceMs,
      });
      expect(toB, 'digests to B').toHaveLength(1);

      // NEGATIVE — D's absence is the point of this scenario. If D were wrongly
      // armed, D's digest would be on D's OWN track and could land well after
      // B's. Grace covers `email:group` at its MAX-DELAY bound before the
      // address list is read; reading it at B's arrival would have proven
      // nothing about D.
      // eslint-disable-next-line no-restricted-syntax -- negative settle window at the digest MAX-DELAY bound (digestWindow constant)
      await delay(groupEmail.maxDelayGraceMs);
      const settled = await newMailsOf(mailboxes);
      await snap(aPage, 'US2-AS3-after-send');
      expect(settled.b, 'digests to B once settled').toHaveLength(1);
      expect(settled.d, 'email to D (never a member)').toHaveLength(0);
      expect(settled.a, 'email to A (the sender)').toHaveLength(0);
      expect(settled.c, 'email to C (email off)').toHaveLength(0);
      await aContext.close();
    });

    // Previously BLOCKED BY alkem-io/server#6329 (test.fixme) — group member
    // removal used to be non-functional for two independent reasons: (1) the
    // Matrix kick was rejected with M_FORBIDDEN, and (2)
    // ConversationAuthorizationService.applyAuthorizationPolicy appended the
    // participant rule to the persisted policy without reset(), so stale rules
    // naming removed members kept granting READ + CONTRIBUTE.
    //
    // Both are FIXED: the adapter now has the member leave through their own
    // account (matrix-adapter#82, shipped in v0.8.23), the policy is reset on
    // every apply (server#6525), and server#6573 makes the local fallback always
    // complete. Removal is therefore ASYNCHRONOUS: the server waits for the
    // member's Matrix leave event before it persists the removal, so this test
    // polls C's own `me.conversations` for the signal instead of sleeping.
    //
    // SCOPE: this test still proves only that we stopped NOTIFYING C — push
    // recipients are re-read from the membership table at send time. It does NOT
    // prove that removal revokes access. That is covered by
    // server-api/src/functional-api/communications/conversations/
    // conversation-member-removal*.it-spec.ts (plan:
    // conversations-test-plan.md, server#6329). Do not cite this test as
    // evidence that removal revokes access.
    test('US2-AS4: C removed from G — a message afterwards must reach nobody but current members', async ({
      browser,
    }) => {
      test.setTimeout(digestTestTimeoutMs(groupPush, { cycles: 3 }));

      const { context: aContext, page: aPage } = await newContextPage(browser);
      await signIn(aPage, userAEmail);
      await openConversationByName(aPage, groupName);

      const baselineBeforeRemoval = await pushPublishedTotal();
      await sendMessage(aPage, 'US2-AS4 baseline before removing C');
      // Poll bound covers `push:group` quiet + sweep + settle. Each recipient
      // has their own track but the same message armed both, so they flush on
      // the same sweep tick — the settle is what turns "at least one arrived"
      // into a STABLE recipient count. Without it the baseline could be read as
      // 1 while a second publish was still pending, and the assertion at the end
      // of this test would then compare against a count that is too low and fail
      // even though removal worked. The settle is the `push:group` MAX-DELAY
      // bound, not the shorter pipeline slack: a recipient whose track happened
      // to be armed earlier flushes on their own cap, not on this message's
      // quiet period.
      const memberCountBeforeRemoval = await settledPushDelta(
        baselineBeforeRemoval,
        1,
        {
          pollTimeoutMs: groupPush.quietGraceMs,
          settleMs: groupPush.maxDelayGraceMs,
        }
      );
      // Sanity: with defaults from AS1-AS3 (B email-only, C untouched default
      // push-on), C should still be a current push recipient.
      expect(memberCountBeforeRemoval).toBeGreaterThanOrEqual(1);

      // Control: before the removal C really has the group, so the "C no longer
      // has it" poll below cannot pass on a wrong name or a failed read.
      await expect
        .poll(() => conversationNamesOf(userCEmail), {
          message: `C lists "${groupName}" before the removal`,
          timeout: 30_000,
        })
        .toContain(groupName);

      // Remove C via the real Group settings UI (Remove -> confirm).
      await aPage.getByRole('button', { name: 'Group settings' }).click();
      await aPage
        .getByRole('button', { name: `Remove ${nameC} Member` })
        .click();
      await aPage.getByRole('button', { name: 'Remove', exact: true }).click();
      await snap(aPage, 'US2-AS4-after-remove-confirm');
      await expect(aPage.getByText(`${nameC} Member`)).toHaveCount(0);
      await aPage.getByRole('button', { name: 'Save' }).click();

      // The removal lands asynchronously (C's Matrix leave, then the server
      // persists it), so wait for the product's own signal: the group drops out
      // of C's chat list. Bounded; the next send re-reads membership, so it must
      // not run before this.
      await expect
        .poll(() => conversationNamesOf(userCEmail), {
          message: `C's chat list must drop "${groupName}" after the removal`,
          timeout: 30_000,
        })
        .not.toContain(groupName);

      const baselineAfterRemoval = await pushPublishedTotal();
      await sendMessage(aPage, 'US2-AS4 after removing C from the group');
      // Wait out a grace period rather than polling for an increase — the
      // acceptance criterion is that C's removal REDUCES the recipient count
      // by one; polling for "any increase" would pass even if C incorrectly
      // stayed a recipient. Grace covers `push:group` at its MAX-DELAY bound:
      // a push for C would be debounced before it ever reached the queue, so
      // the previous literal 6s could have read the counter while C's wrongly
      // armed dispatch was still comfortably pending.
      // eslint-disable-next-line no-restricted-syntax -- negative settle window at the push digest MAX-DELAY bound
      await delay(groupPush.maxDelayGraceMs);
      const deltaAfterRemoval =
        (await pushPublishedTotal()) - baselineAfterRemoval;

      // Acceptance criterion (US2-AS4): removing C must reduce the recipient
      // count for subsequent messages by exactly one (C stops receiving
      // anything, membership re-read at send time).
      await snap(aPage, 'US2-AS4-after-second-send');
      expect(deltaAfterRemoval).toBe(memberCountBeforeRemoval - 1);

      await aContext.close();
    });

    test('US2-AS5: B disables group push — B gets no push emit (the comparative half lives in the server-api negative matrix)', async ({
      browser,
    }) => {
      test.setTimeout(digestTestTimeoutMs(groupPush, { cycles: 3 }));

      // SCOPE NOTE (pre-existing, made explicit while retiming). By this point
      // AS4 has removed C, so the group's only non-sender member is B. The
      // "while others still do" half of US2-AS5 therefore cannot be shown here
      // — there is no other member left to receive anything, and the baseline
      // delta below is expected to be 0. What this step genuinely proves is
      // that B, having disabled group push, receives nothing. The comparative
      // half (B disabled gets 0 while C on defaults still gets 1, asserted as
      // an EXACT delta of 1 rather than 2) lives in the server-api negative
      // matrix, which keeps two members precisely so the comparison is real.
      const { context: bContext, page: bPage } = await newContextPage(browser);
      await signIn(bPage, userBEmail);
      await bPage.goto(`${baseUrl}/user/me/settings/notifications`);
      // Rows sit in collapsed groups (client-web#10437); messaging is under User Notifications.
      await openSettingsSection(bPage, /^User Notifications/);
      const pushToggle = groupPushToggle(bPage);
      await expect(pushToggle).toHaveAttribute('aria-checked', 'true');
      await pushToggle.click();
      await expect(pushToggle).toHaveAttribute('aria-checked', 'false');
      await snap(bPage, 'US2-AS5-B-disables-group-push');
      await bContext.close();

      const { context: aContext, page: aPage } = await newContextPage(browser);
      await signIn(aPage, userAEmail);
      await openConversationByName(aPage, groupName);

      const baselineBefore = await pushPublishedTotal();
      await sendMessage(
        aPage,
        'US2-AS5 first send after B disabled group push'
      );
      // Grace covers `push:group` at its MAX-DELAY bound. This is a NEGATIVE
      // measurement — the expectation is that no push is produced at all — so a
      // poll would have nothing to wait for, and the previous code's
      // `waitForQueuePublishIncrease(..., 0, { timeout: 8_000 })` returned
      // immediately without waiting at all (an increase of 0 is satisfied by
      // the baseline itself). It therefore reported "no push" before the
      // pipeline had even had a chance to debounce one.
      // eslint-disable-next-line no-restricted-syntax -- negative settle window at the push digest MAX-DELAY bound
      await delay(groupPush.maxDelayGraceMs);
      const totalFirst = await pushPublishedTotal();
      const deltaFirst = totalFirst - baselineBefore;

      await sendMessage(aPage, 'US2-AS5 second send, B still disabled');
      // eslint-disable-next-line no-restricted-syntax -- negative settle window at the push digest MAX-DELAY bound
      await delay(groupPush.maxDelayGraceMs);
      const deltaSecond = (await pushPublishedTotal()) - totalFirst;

      await snap(aPage, 'US2-AS5-after-second-send');
      // B is the only non-sender member left (see the scope note above), and B
      // has group push disabled — so BOTH sends must produce exactly zero push
      // publishes, measured past the point at which a debounced push would have
      // been dispatched.
      expect(deltaFirst).toBe(0);
      expect(deltaSecond).toBe(0);

      await aContext.close();
    });
  }
);
