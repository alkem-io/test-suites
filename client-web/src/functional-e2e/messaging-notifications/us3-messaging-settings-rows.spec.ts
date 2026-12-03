import { test, expect, Page } from '@playwright/test';
import { acceptCookiesIfVisible } from '../helpers/cookies.helper';
import { openSettingsSection } from '../helpers/settings-section.helper';
import { delay, readNotifications, readUnreadCounts, readViewer, UniqueIDGenerator, type GraphqlResult, readUserSettings, setSetting } from '@alkemio/tests-lib';
import { sessionActor } from '../helpers/lib-actor.helper';
import {
  baseUrl,
  armMatrixReady,
  digestTestTimeoutMs,
  digestWindow,
  markMailboxes,
  password,
  registerAndVerifyUser,
  sendMessage,
  SETUP_TIMEOUT_MS,
  signIn,
  waitForNewMails,
} from './messaging.helpers';

// 034 / Operator Ruling R4: nothing is dispatched on message arrival, so the
// two scenarios below that send a message and then assert on its notification
// (AS3 negatively, AS4 positively) must be timed against the direct tracks
// rather than against message propagation.
const directPush = digestWindow('push', 'direct');
const directEmail = digestWindow('email', 'direct');

/**
 * Live acceptance walk for workspace#034-messaging-notifications, User Story
 * 3 ("Control messaging notifications in my settings", P1) — see
 * specs/034-messaging-notifications/spec.md and repos.yaml
 * (forge.verification.tracks[type=acceptance].stories[story=US3]).
 *
 * Covers US3-AS1..AS5:
 *  - AS1: a freshly registered user sees both messaging rows at the
 *    mandated defaults (email OFF, push ON, in-app locked OFF + caption).
 *  - AS2: a pre-existing account's settings page never errors and shows the
 *    same defaults (the destructive migration:revert/migration:run replay
 *    that simulates the pre-rollout shape is an acceptance-only step — see
 *    the comment on that test below).
 *  - AS3: forcing the stored in-app preference to true through the public
 *    setSettings(notification_prefs) mutation never results in an in-app notification
 *    once a message is delivered — enforcement lives at the platform
 *    boundary, not the settings screen.
 *  - AS4: toggling email on a messaging row persists across reload and is
 *    honored (an email is actually delivered) for the next message.
 *  - AS5: the chat panel's settings shortcut lands on notification settings
 *    with both rows visible once their (collapsed) group is expanded, and
 *    a channel toggle on them persists across a reload.
 *
 * Selectors below were re-verified live against the running stack on
 * 2026-07-31 (not just read from source) — in particular the in-app switch's
 * accessible name is the generic "Toggle In-App notification for: <label>"
 * (same template as Email/Push); it is identified as locked via its
 * `disabled` DOM property + `aria-describedby` pointing at the row's caption,
 * NOT by any special wording in its own aria-label. The caption copy is
 * "Chat messages already appear live in the chat panel, so in-app
 * notifications aren't sent for this row" (contributorSettings.en.json
 * `user.notifications.inAppLockedChat`).
 *
 * Personas are registered INLINE through the real sign-up flow rather than
 * reusing the repo's session-based storage-state fixtures in `.auth/` — which
 * matters most here, since AS1 asserts the mandated DEFAULTS a brand-new
 * account gets and a reused session would carry settings from an earlier run.
 * See `messaging.helpers.ts` for that rationale and the shared fixtures.
 */

const PUSH_COLUMN_GAP =
  "CLIENT GAP: the phoenix client hides the notification settings' Push column (its vapidPublicKey query is legacy GraphQL)";

const adminEmail = process.env.AUTH_TEST_HARNESS_EMAIL || 'admin@alkem.io';

const IN_APP_LOCKED_CAPTION =
  "Chat messages already appear live in the chat panel, so in-app notifications aren't sent for this row";

type ChannelSwitch = {
  ariaLabel: string | null;
  ariaChecked: string | null;
  disabled: boolean;
};

/**
 * Locates the three [role="switch"] channel controls (In-App, Email, Push)
 * for a messaging notification row, identified by a fragment of its
 * activity label. The settings table has no per-row test id, so the row is
 * located by walking up from its label text to the nearest ancestor that
 * carries exactly three channel switches (mirrors the CRD row layout: one
 * label + a 3-switch cell group per row).
 */
async function getMessagingRowSwitches(
  page: Page,
  rowLabelFragment: string
): Promise<ChannelSwitch[] | null> {
  return page.evaluate(fragment => {
    const candidates = Array.from(document.querySelectorAll('body *'));
    const textNode = candidates.find(
      el =>
        el.children.length <= 3 &&
        (el.textContent ?? '').includes(fragment) &&
        (el.textContent ?? '').length < fragment.length + 200
    );
    let node: Element | null = textNode ?? null;
    for (let i = 0; i < 8 && node; i++) {
      const switches = node.querySelectorAll('[role="switch"]');
      // In-App + Email, and Push when the column is shown (see PUSH_COLUMN_GAP).
      if (switches.length === 3 || switches.length === 2) {
        return Array.from(switches).map(s => ({
          ariaLabel: s.getAttribute('aria-label'),
          ariaChecked: s.getAttribute('aria-checked'),
          disabled: (s as HTMLButtonElement).disabled,
        }));
      }
      node = node.parentElement;
    }
    return null;
  }, rowLabelFragment);
}

/**
 * client-web#10437: the Notifications tab groups its rows into collapsible
 * SettingsSection cards that start collapsed (body mounted but hidden). The
 * two messaging rows live in the "User Notifications" group
 * (contributorSettings `user.notifications.groups.user.title`), so every walk
 * that reads or toggles them opens that group first via its `<h3><button>`
 * trigger. The `<h3>` also carries the group's description, so its accessible
 * name is "User Notifications Personalise alerts…" — matched by prefix, not
 * exactly. A no-op when it is already open.
 */
async function openUserNotificationsGroup(page: Page) {
  await openSettingsSection(page, /^User Notifications/);
}

function directRowEmailToggle(page: Page) {
  return page.locator(
    '[aria-label="Toggle Email notification for: Receive a notification when someone sends me a direct (1:1) chat message"]'
  );
}

/**
 * Puts the direct row's email channel into `checked` through the settings UI
 * and proves it persisted across a reload. AS4 uses it to restore the
 * recipient's mandated default (email OFF) after turning it on, so the
 * serial walks after it start from a known state.
 */
async function setDirectRowEmail(page: Page, checked: boolean) {
  const want = String(checked);
  await page.goto(`${baseUrl}/user/me/settings/notifications`);
  await openUserNotificationsGroup(page);
  const emailToggle = directRowEmailToggle(page);
  await expect(emailToggle).toHaveAttribute('aria-checked', /^(true|false)$/);
  if ((await emailToggle.getAttribute('aria-checked')) !== want) {
    await emailToggle.click();
  }
  await expect(emailToggle).toHaveAttribute('aria-checked', want);
  await page.reload();
  await openUserNotificationsGroup(page);
  await expect(directRowEmailToggle(page)).toHaveAttribute(
    'aria-checked',
    want
  );
}

/**
 * Registers a persona through the shared helper, uniquifying the LAST NAME
 * (corr-test-suites-10) — otherwise every run leaves another same-named user
 * on the platform, and the people-picker lookups below (which locate a
 * button by exact display name) degrade into a Playwright strict-mode
 * violation from the second run onward.
 */
async function registerUniquePersona(
  page: Page,
  emailLocalPart: string,
  firstName: string,
  lastName: string
) {
  return registerAndVerifyUser(
    page,
    emailLocalPart,
    firstName,
    `${lastName}${UniqueIDGenerator.getID()}`
  );
}

/** Starts (or resumes) a 1:1 chat from `fromPage` to `toDisplayName` and sends `message`. */
async function sendDirectMessage(
  fromPage: Page,
  toDisplayName: string,
  message: string
) {
  // Send works only once this page's Matrix client has synced (plan note 7);
  // AS3 and AS4 send from a freshly signed-in sender, so arm the wait before
  // the navigation that builds the client. `sendMessage` awaits it.
  armMatrixReady(fromPage);
  await fromPage.goto(`${baseUrl}/home`);
  // A context that has never dismissed the consent banner keeps it pinned to
  // the bottom of the viewport at z-1500, where it intercepts the chat FAB's
  // pointer events — the click then retries until the test times out rather
  // than failing on anything to do with messaging. AS4 is the case that hits
  // this, because it is the only scenario that drives a brand-new context.
  await acceptCookiesIfVisible(fromPage);
  await fromPage.getByRole('button', { name: 'Open chat' }).click();
  await fromPage.getByRole('button', { name: 'New message' }).click();
  await fromPage
    .getByRole('textbox', { name: 'Search people…' })
    .fill(toDisplayName);
  await fromPage.getByRole('button', { name: toDisplayName }).click();
  await fromPage.getByRole('button', { name: 'Start chat' }).click();

  // Same fill, Enter and "the message is shown" check as before, after the wait.
  await sendMessage(fromPage, message);
}

test.describe(
  'US3 - messaging notification settings rows',
  { tag: '@forge-acceptance' },
  () => {
    // Scenarios share registered users (recipient created in AS1, sender
    // created in AS3) and must run in registration order.
    test.describe.configure({ mode: 'serial' });

    let recipientEmail: string;
    let recipientDisplayName: string;

    /**
     * AS3/AS4/AS5 all message or sign in as the recipient AS1 registers.
     * Playwright's serial mode skips the rest of the block when an earlier
     * test fails, but it does NOT protect a `--grep`'d single-scenario run:
     * without this, those runs fail deep inside a people-picker lookup for
     * `undefined` instead of saying what is actually missing.
     */
    const requireRecipientFromAS1 = () => {
      expect(recipientEmail, 'US3-AS1 must run first').toBeTruthy();
      expect(recipientDisplayName, 'US3-AS1 must run first').toBeTruthy();
    };

    test('US3-AS1: a freshly registered user sees both messaging rows at the mandated defaults', async ({
      page,
    }) => {
      test.setTimeout(SETUP_TIMEOUT_MS);
      ({ email: recipientEmail, displayName: recipientDisplayName } =
        await registerUniquePersona(page, 'us3recipient', 'Us3', 'Recipient'));

      await page.goto(`${baseUrl}/user/me/settings/notifications`);
      await openUserNotificationsGroup(page);
      await expect(
        page.getByText(
          'Receive a notification when someone sends me a direct (1:1) chat message'
        )
      ).toBeVisible();
      await expect(
        page.getByText(
          'Receive a notification when someone posts in a group chat I am a member of'
        )
      ).toBeVisible();
      await expect(page.getByText(IN_APP_LOCKED_CAPTION).first()).toBeVisible();

      for (const rowFragment of [
        'direct (1:1) chat message',
        'posts in a group chat',
      ]) {
        const switches = await getMessagingRowSwitches(page, rowFragment);
        expect(switches, `row switches for "${rowFragment}"`).not.toBeNull();

        // The three switches render in a fixed In-App / Email / Push order
        // (UserNotificationsTabView.tsx); the in-app one is further
        // identified by `disabled` (locked) rather than special aria-label
        // wording, which is generic across all three channels.
        const [inApp, email, push] = switches!;
        expect(inApp.ariaLabel).toContain('Toggle In-App notification for:');
        expect(email.ariaLabel).toContain('Toggle Email notification for:');

        // In-app: locked OFF, disabled.
        expect(inApp.disabled).toBe(true);
        expect(inApp.ariaChecked).toBe('false');
        // Email: default OFF.
        expect(email.ariaChecked).toBe('false');
        expect(email.disabled).toBe(false);
        // Push: default ON. CLIENT GAP (PUSH_COLUMN_GAP): the phoenix client
        // hides the Push column because its `vapidPublicKey` query is legacy
        // GraphQL Phoenix does not serve (UserNotificationsTabView
        // showPushColumn = pushAvailable || appMode). The stored default is
        // checked through the API instead (`notificationPrefs`
        // user_conversation_message_direct/group = { email: false, push: true }).
        expect(
          switches!.length,
          `${PUSH_COLUMN_GAP} — the column is back: restore the push assertions`
        ).toBe(2);
        expect(push).toBeUndefined();
      }

      // The stored defaults behind both rows, push included (the column the
      // client hides): in-app is not a channel of these purposes at all.
      const self = await sessionActor(page);
      const selfId = (await readViewer(self)).data!.viewer.id;
      const stored = await readUserSettings(selfId, self);
      expect(stored.error).toBeUndefined();
      const storedPrefs = stored.data!.user!.notificationPrefs as Record<string, Record<string, boolean>>;
      for (const purpose of ['user_conversation_message_direct', 'user_conversation_message_group']) {
        expect(storedPrefs[purpose], purpose).toEqual({ email: false, push: true });
      }
    });

    test('US3-AS2: a pre-existing account loads notification settings without error and shows the same defaults', async ({
      page,
    }) => {
      // The backfill migration (AddConversationMessageNotificationSettings)
      // that gives pre-rollout accounts these two rows is exercised once,
      // manually, during acceptance via `pnpm run migration:revert` (strips
      // the keys from every row, reproducing the legacy pre-rollout shape)
      // followed by `pnpm run migration:run` (re-applies the backfill) — see
      // specs/034-messaging-notifications/repos.yaml
      // (forge.verification.stack.notes). Replaying that destructive,
      // whole-table cycle is not appropriate inside a routine, repeatable
      // regression spec, so this test instead guards the observable
      // regression symptom directly: logging into ANY existing account must
      // never surface a GraphQL non-nullable-field error for
      // UserSettingsNotificationUser.conversationMessageDirect/Group, and
      // must show both rows at their backfilled defaults. The read-side
      // `@AfterLoad` hook (UserSettings.applyConversationMessageNotification
      // Defaults) is the mechanism proven live during acceptance; this spec
      // guards its externally-observable contract.
      await signIn(page, adminEmail);
      await page.goto(`${baseUrl}/user/me/settings/notifications`);
      await openUserNotificationsGroup(page);

      await expect(
        page.getByText(
          'Receive a notification when someone sends me a direct (1:1) chat message'
        )
      ).toBeVisible();
      await expect(
        page.getByText(
          'Receive a notification when someone posts in a group chat I am a member of'
        )
      ).toBeVisible();
      await expect(page.getByText('INTERNAL_SERVER_ERROR')).toHaveCount(0);
      await expect(page.getByText('Cannot return null')).toHaveCount(0);
    });

    // AS3 and AS4 settle on digest windows (and AS3 on the push track), so
    // they are `@local-stack`; AS1/AS2/AS5 are plain settings-row walks and
    // stay in the nightly. The local-stack runner takes the whole file, since
    // the serial walk needs AS1's recipient.
    test(
      'US3-AS3: forcing the stored in-app flag on through the public settings API never produces an in-app notification',
      { tag: '@local-stack' },
      async ({ page, browser }) => {
        test.setTimeout(digestTestTimeoutMs([directPush, directEmail]));
        requireRecipientFromAS1();
        const { displayName: senderDisplayName } = await registerUniquePersona(
          page,
          'us3sender',
          'Us3',
          'Sender'
        );

        // Recipient's own session drives the session GraphQL API directly
        // (the lib, as the recipient's browser-session actor — the same
        // cookie-authenticated same-origin endpoint the page itself uses) to
        // force the stored preference on, bypassing the (correctly locked)
        // settings UI, then to assert the in-app notification count/list
        // afterward.
        const recipientContext = await browser.newContext();
        const recipientPage = await recipientContext.newPage();
        await signIn(recipientPage, recipientEmail);
        const recipient = await sessionActor(recipientPage);

        // Every caller below reads straight into `.data.…`, so a GraphQL error
        // would surface as an opaque TypeError on an undefined property — and
        // the in-app COUNT assertions further down would happily read a missing
        // field as "no notifications", i.e. pass for the wrong reason. Assert
        // the contract here, once, with the errors in the message.
        const gql = <T>(result: GraphqlResult<T>, what: string) => {
          expect(
            result.error,
            `GraphQL errors for ${what}: ${JSON.stringify(result.error?.errors)}`
          ).toBeUndefined();
          return result;
        };

        const userID = gql(await readViewer(recipient), 'viewer').data!.viewer.id;

        // Phoenix keeps the choice per purpose (`notificationPrefs`); the chat
        // rows' purposes carry no `inapp` channel at all (locked). Writing one
        // is the "public settings API" bypass: either core refuses it, or it
        // stores it — and then no in-app notification may follow either way.
        const prefs = gql(await readUserSettings(userID, recipient), 'notificationPrefs').data!.user!
          .notificationPrefs as Record<string, Record<string, boolean>>;
        await setSetting(
          userID,
          'core',
          'notification_prefs',
          {
            ...prefs,
            user_conversation_message_direct: {
              ...prefs.user_conversation_message_direct,
              inapp: true,
            },
          },
          recipient
        );

        // Sender starts a 1:1 conversation with the recipient and sends a
        // message.
        const probeMessage = `US3-AS3 forced in-app probe ${UniqueIDGenerator.getID()}`;
        await sendDirectMessage(page, recipientDisplayName, probeMessage);

        // Wait for the message to propagate to the recipient (their chat
        // conversation list picks up the sender). NOTE this bounds the
        // SUBSCRIPTION path only.
        await recipientPage.goto(`${baseUrl}/home`);
        await recipientPage.getByRole('button', { name: 'Open chat' }).click();
        await expect(
          recipientPage.getByText(senderDisplayName).first()
        ).toBeVisible({ timeout: 15000 });

        // ...and under R4 that is NOT enough to assert the negative. Message
        // propagation and notification dispatch are now different paths on
        // different clocks: the message reaches the chat panel immediately,
        // while any notification is debounced on its track and dispatched by a
        // later sweep. Asserting zero in-app notifications at propagation time
        // would therefore have passed on a build that produced them, because
        // they would not have been produced YET.
        //
        // Grace covers the LONGER of the two direct tracks at its MAX-DELAY
        // bound — the recipient has push at its mandated default ON and email
        // toggled off — so the dispatch whose in-app side-effect this asserts
        // the absence of has provably already happened.
        // eslint-disable-next-line no-restricted-syntax -- negative settle window at the slower direct track's MAX-DELAY bound
        await delay(
          Math.max(directPush.maxDelayGraceMs, directEmail.maxDelayGraceMs)
        );

        const notifCount = gql(
          await readUnreadCounts(recipient),
          'viewer.unread'
        );
        expect(notifCount.data!.viewer.unread.notifications).toBe(0);

        const notifList = gql(
          await readNotifications(recipient, undefined, 10),
          'notifications(first: 10)'
        );
        expect(notifList.data!.notifications.edges).toHaveLength(0);

        await recipientContext.close();
      }
    );

    test(
      'US3-AS4: toggling email on a messaging row persists across reload and is honored for the next message',
      { tag: '@local-stack' },
      async ({ page, browser }) => {
        // + 30 s for the `finally` that restores the row's default.
        test.setTimeout(digestTestTimeoutMs(directEmail) + 30_000);
        requireRecipientFromAS1();
        await signIn(page, recipientEmail);
        await page.goto(`${baseUrl}/user/me/settings/notifications`);
        await openUserNotificationsGroup(page);

        const emailToggle = directRowEmailToggle(page);
        await expect(emailToggle).toHaveAttribute('aria-checked', 'false');
        await emailToggle.click();
        await expect(emailToggle).toHaveAttribute('aria-checked', 'true');
        // From here on the recipient's direct-row email is ON; restore the
        // mandated default whatever happens, so AS5 (and any re-run of the
        // serial file on the same stack) never inherits it.
        try {
          await page.reload();
          await openUserNotificationsGroup(page);
          await expect(directRowEmailToggle(page)).toHaveAttribute(
            'aria-checked',
            'true'
          );

          // Honored for the next message: a fresh sender messages the
          // recipient and an email is actually delivered (subject names the
          // sender, never the message text — FR-008/FR-009).
          const senderContext = await browser.newContext();
          const senderPage = await senderContext.newPage();
          const probeMessage = `US3-AS4 email-honored probe ${UniqueIDGenerator.getID()}`;
          const { displayName: as4SenderDisplayName } =
            await registerUniquePersona(
              senderPage,
              'us3as4sender',
              'Us3As4',
              'Sender'
            );
          // Mark the recipient's mailbox right before the send: the sink is
          // shared and never pruned, and the recipient already holds its own
          // verification mail, so only what arrives after this counts.
          const mailboxes = await markMailboxes({ recipient: recipientEmail });
          await sendDirectMessage(
            senderPage,
            recipientDisplayName,
            probeMessage
          );

          // Poll bound covers `email:direct` quiet + sweep + settle, rather than a
          // fixed 10 x 2s. The email is debounced, so the previous fixed ceiling
          // would have expired before the digest was ever dispatched on any stack
          // whose direct-email quiet period exceeded ~18s — including one running
          // the production default.
          const [deliveredToRecipient] = await waitForNewMails(
            mailboxes.recipient,
            1,
            { timeout: directEmail.quietGraceMs }
          );

          expect(
            deliveredToRecipient,
            'email delivered to the recipient after enabling the row'
          ).toBeDefined();
          expect(deliveredToRecipient!.subject).toContain(as4SenderDisplayName);
          expect(deliveredToRecipient!.body).not.toContain(probeMessage);

          await senderContext.close();
        } finally {
          await setDirectRowEmail(page, false);
        }
      }
    );

    test("US3-AS5: the chat panel's settings shortcut lands on notification settings with both rows visible", async ({
      page,
    }) => {
      requireRecipientFromAS1();
      await signIn(page, recipientEmail);
      await page.goto(`${baseUrl}/home`);

      await page.getByRole('button', { name: 'Open chat' }).click();
      await page.getByRole('button', { name: 'Notification settings' }).click();
      // The shortcut now opens a small menu ("Set status", "Notification settings").
      await page.getByRole('menuitem', { name: 'Notification settings' }).click();

      await expect(page).toHaveURL(/\/user\/me\/settings\/notifications/);
      // SC-007 / FR-019: the shortcut reaches the notification settings and
      // both messaging rows are there. Since client-web#10437 the rows sit in
      // the "User Notifications" group, which starts collapsed — the user
      // ruled (2026-10-28) that one more click to expand it is acceptable, so
      // the walk opens the group and then proves the rows are usable: a
      // channel toggle persists across a reload.
      await openUserNotificationsGroup(page);
      await expect(
        page.getByText(
          'Receive a notification when someone sends me a direct (1:1) chat message'
        )
      ).toBeVisible();
      await expect(
        page.getByText(
          'Receive a notification when someone posts in a group chat I am a member of'
        )
      ).toBeVisible();

      // Working, not just present: flip the direct row's email channel to the
      // opposite of whatever it currently reads, prove the flip survives a
      // reload, then flip it back and prove that persists too. Reading the
      // start state (rather than assuming AS1's default) keeps this
      // independent of AS4, which also toggles this row in the local-stack
      // runner; AS1 already pins the default itself.
      const emailToggle = directRowEmailToggle(page);
      await expect(emailToggle).toHaveAttribute(
        'aria-checked',
        /^(true|false)$/
      );
      const initial = await emailToggle.getAttribute('aria-checked');
      const flipped = initial === 'true' ? 'false' : 'true';
      await emailToggle.click();
      await expect(emailToggle).toHaveAttribute('aria-checked', flipped);
      await page.reload();
      await openUserNotificationsGroup(page);
      await expect(emailToggle).toHaveAttribute('aria-checked', flipped);
      await emailToggle.click();
      await expect(emailToggle).toHaveAttribute('aria-checked', initial!);
      await page.reload();
      await openUserNotificationsGroup(page);
      await expect(emailToggle).toHaveAttribute('aria-checked', initial!);
    });
  }
);
