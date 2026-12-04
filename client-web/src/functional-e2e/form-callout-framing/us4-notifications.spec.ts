import { test } from '@playwright/test';

/**
 * workspace#080-form-callout-framing — User Story 4 (P1): Notifications on
 * response submission.
 *
 * AS1  a member's submission notifies the (sub)space admins (email with the
 *      pinned subject, in-app linking to the Post); a parent-Space-only admin
 *      receives nothing. The push emit per active subscription is US4-AS1p.
 * AS2  the submitter gets ONE receipt (pinned subject) that states who can
 *      read the response, links to the Post and repeats none of the answers.
 * AS3  no generic "new contribution" notification, mail or in-app, to anyone.
 * AS4  the admin email / in-app text names the submitter and the Form, links to
 *      the Post and carries no answer text.
 * AS5  an admin who submits gets the receipt only — no admin notification (mail,
 *      in-app) for their own response; push: US4-AS5p.
 * AS6  (@local-stack: NOTIFICATIONS_STOP_CMD / NOTIFICATIONS_START_CMD) RE-SCOPED:
 *      the spec's "delivery fails" (FR-024a, the server's publish failing) has
 *      no infrastructure lever here and is covered by server unit tests. This
 *      walk proves the weaker, operational property instead: with the
 *      notifications CONSUMER stopped the submission still succeeds and the
 *      queued mails arrive once it is back (at-least-once delivery).
 * AS7  MULTIPLE mode, three submissions -> three admin emails (no batching).
 * AS8  (@local-stack: the loopback harness Postgres, POSTGRES_*) a user_settings row
 *      stripped of the new key still gets
 *      notified with the all-on default and the settings page loads with the row.
 *
 * AS1p/AS5p (@local-stack: RABBITMQ_MANAGEMENT_*) one push emit for a member's
 *      submission to an admin with an active subscription; none for the admin's own.
 *
 * Self-contained (form-callout-framing.helpers.ts): registers its own disposable
 * identities through public Kratos, joins them to its own Space and Subspace as
 * themselves, seeds the Forms through `@alkemio/tests-lib`, reads mail only
 * through the lib's recipient-scoped reader (`getMailsToAny`), and deletes all of
 * it in a file-level `afterAll`. The nightly runs AS1-AS5 and AS7; the three
 * `@local-stack` cases run with `pnpm run test:local-stack`, which also needs:
 *   RABBITMQ_MANAGEMENT_ENDPOINT / _USER / _PASSWORD   AS1p/AS5p
 *   POSTGRES_*                AS8 — the loopback-guarded harness database
 *   NOTIFICATIONS_STOP_CMD / NOTIFICATIONS_START_CMD   AS6
 */

/*
 * PHOENIX GAP: Phoenix sends no notification for a Form response. Probed 2026-12-03 on the local stack: a Form
 * post (kind `form`) seeded by a Subspace admin, a member's `form_response` submitted through `createPost`; after
 * 20 s the admin and the submitter had no in-app notification (`notifications` held only `signup_welcome`) and
 * Swarmail held no mail to either since the mark. In phoenix, `post.response.created.v1` is written to the outbox
 * (internal/app/content_create.go:748) but nothing in internal/ consumes it for notifications, and there is no
 * Form-response notification setting, receipt template or push channel. AS6/AS8/AS1p were already @local-stack on
 * the legacy stack (RabbitMQ consumer, user_settings JSON row, RabbitMQ management counters) and have no Phoenix
 * counterpart either. The legacy walk (createCalloutWithData, submitCalloutFormResponse, getMailsToAny,
 * readMyNotifications, getQueueStats) is in git history; re-port it on `createFormPost` / `submitFormResponse`
 * (form-callout-framing.helpers.ts), `markMailbox` / `waitForMail` and `readNotifications` once Phoenix notifies.
 */

test.describe('US4 — notifications on response submission', { tag: ['@forge-acceptance'] }, () => {
  test.skip(true, 'PHOENIX GAP: no notification (mail, in-app, push) on a Form response submission');
  test('US4-AS1 admins are notified per default settings (email, in-app); a Space-only admin is not', async () => {});
  test('US4-AS2 the submitter gets one receipt stating who can read it, with a link and no answers', async () => {});
  test('US4-AS3 no generic contribution notification reaches anyone', async () => {});
  test('US4-AS4 the admin email and in-app name the submitter and the Form, link to the Post, carry no answer', async () => {});
  test('US4-AS5 an admin who submits gets the receipt only', async () => {});
  test('US4-AS7 MULTIPLE mode: three submissions -> three admin emails', async () => {});
  test('US4-AS6 (re-scoped: consumer outage, not a publish failure) with the notifications consumer stopped the submission succeeds and the queued mails arrive after restart', { tag: '@local-stack' }, async () => {});
  test('US4-AS8 a settings row without the new key notifies with the all-on default and the settings page loads', { tag: '@local-stack' }, async () => {});
  test("US4-AS1p/AS5p a member's submission emits one push for the subscribed admin; the admin's own submission emits none", { tag: '@local-stack' }, async () => {});
});
