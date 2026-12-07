import { expect, type Browser, type BrowserContext, type Page, test } from '@playwright/test';
import { markMailbox, readPost, SpaceRole, TestUserManager } from '@alkemio/tests-lib';
import { must } from '../helpers/lib-actor.helper';
import {
  addSpaceMember,
  addSubspaceMember,
  BASE,
  createFormPost,
  createFormSpaces,
  FormFixtureLedger,
  formRunId,
  signIn as signInAs,
  submitFormResponse,
  type FormQuestionInit,
  type FormUser,
  type SeededForm,
} from './form-callout-framing.helpers';
import {
  createMultipleResponseForm,
  FORM_RESPONSE_PURPOSE,
  inAppRows,
  isGenericContributionPurpose,
  mailHtml,
  mailsAddressedTo,
  mailsToAny,
  mailsWith,
  mailText,
  staysAt,
} from './us4-notifications.helpers';

/**
 * workspace#080-form-callout-framing — User Story 4 (P1): Notifications on
 * response submission.
 *
 * AS1  a member's submission notifies the (sub)space admins (email with the
 *      pinned subject, in-app referencing the response under the Form's Post);
 *      a parent-Space-only admin receives nothing. The push emit per active
 *      subscription is US4-AS1p.
 * AS1b (split out of AS1, skipped) the in-app row, in the bell panel, names
 *      the submitter and the Form and opens the Post.
 * AS2  (skipped) the submitter gets ONE receipt (pinned subject) that states
 *      who can read the response, links to the Post and repeats none of the
 *      answers.
 * AS3  no generic "new contribution" notification, mail or in-app, to anyone.
 * AS4  the admin email / in-app text names the submitter and the Form, links to
 *      the Post and carries no answer text.
 * AS5  (skipped) an admin who submits gets the receipt only — no admin
 *      notification (mail, in-app) for their own response; push: US4-AS5p.
 * AS5b (the half of AS5 that Phoenix serves) an admin's own response notifies
 *      the other Subspace admin and never the admin who submitted it.
 * AS6  (@local-stack) with the notifications consumer stopped the submission
 *      still succeeds and the queued mails arrive once it is back.
 * AS7  MULTIPLE mode, three submissions -> three admin emails (no batching).
 * AS8  (@local-stack) a settings row stripped of the new key still gets
 *      notified with the all-on default and the settings page loads.
 * AS1p/AS5p (@local-stack) one push emit for a member's submission to an admin
 *      with an active subscription; none for the admin's own.
 *
 * Phoenix port (probed on the local stack, phoenix 78226a9 / client 60a2f211f, 2026-12-07). A Form response is a
 * `form_response` child post created with `createPost`; core consumes its `post.response.created.v1` for the purpose
 * `space_admin_collaboration_callout_form_response_received` and tells the admins of the Form's own space — in-app,
 * email and push on by default, the author excluded (phoenix internal/kind/notification_content.go:38,81-83 and
 * `contentNotice`). The mail subject and body are the legacy ones word for word
 * (internal/kind/notification_templates.go `form`; notifications
 * service/src/email-templates/space.admin.collaboration.callout.form.response.js).
 *
 * What Phoenix does not serve, and so stays skipped:
 * - PHOENIX GAP: there is no submitter receipt. No notification purpose sends one (nothing in internal/kind, no
 *   template, no catalogue row); Phoenix's specs list the legacy `USER_COLLABORATION_CALLOUT_FORM_RESPONSE_RECEIPT`
 *   only as a legacy email-only event (specs/000-domain-model/map/cards/notifications.md:46) and plan "private
 *   receipts" under L171 (specs/000-domain-model/legacy-delta-2026-10.md:104). Observed: after a member's and an
 *   admin's submission neither had a mail or an in-app row for it (US4-AS2, US4-AS5).
 * - PHOENIX DEFECT + CLIENT GAP: the in-app row cannot be followed to the Post and does not name the Form
 *   (US4-AS1b, see there).
 *
 * Self-contained (form-callout-framing.helpers.ts, us4-notifications.helpers.ts): registers its own disposable
 * identities, brings them into its own Space and Subspace, seeds the Forms as `form` posts and submits through
 * `@alkemio/tests-lib`. The "other Subspace admin" is a second disposable admin (A3), not the Global Admin persona
 * that created the Subspace: the legacy walk pinned that shared persona's notification settings, which a spec must
 * not do on Phoenix (lib/README.md › Personas). Mail is read from Swarmail by exact recipient, since this file's
 * own mark and by a subject that carries one of its unique names; the inbox is shared and never wiped.
 * PHOENIX GAP: spaces and users cannot be deleted; the file-level `afterAll` removes the Kratos identities only.
 */

const RUN = formRunId();
/** How long a poll waits for a notification mail (observed: about a second). */
const MAIL_WAIT_MS = 60_000;
/** A case's own budget: its mail waits and the settle windows. */
const CASE_TIMEOUT_MS = 180_000;

type Persona = 'a2' | 'a3' | 'm1' | 'sa';
const users = {} as Record<Persona, FormUser>;
const submitterName = `Mia Member${RUN}`;

/** Disposable identities this file registers; their Kratos side is removed by the file-level afterAll. */
const ledger = new FormFixtureLedger();

const fixture = { subId: '', subName: '', since: 0 };

const QUESTIONS: FormQuestionInit[] = [
  { prompt: 'What is your name?', type: 'short_text', required: true },
  { prompt: 'Tell us more', type: 'long_text' },
  { prompt: 'Pick one', type: 'single_choice', options: ['Alpha', 'Beta'] },
];

/** An Admins-only Form seeded by A2 on the Subspace. */
const createForm = (name: string, mode: 'SINGLE' | 'MULTIPLE') =>
  mode === 'MULTIPLE'
    ? createMultipleResponseForm(fixture.subId, name, QUESTIONS, users.a2.actor, 'US4 form')
    : createFormPost(fixture.subId, name, QUESTIONS, { visibility: 'ADMINS', mode }, users.a2.actor, 'US4 form');

/** Submits all three answers as `persona`; returns the response post id. */
function submit(persona: Persona, form: SeededForm, marker: string): Promise<string> {
  const [name, more, pick] = form.questions;
  return submitFormResponse(
    form.id,
    [
      { questionID: name.id, text: marker },
      { questionID: more.id, text: `more ${marker}` },
      { questionID: pick.id, selectedOptionIDs: [pick.options[0].id] },
    ],
    users[persona].actor
  );
}

// ---------------------------------------------------------------------------
// Mail
// ---------------------------------------------------------------------------

/**
 * Everyone this file's Forms can notify: the Space and Subspace members and admins it seeded, and the Global Admin
 * persona, who created both spaces and so administers the Subspace. Nobody else is a member, so "no mail to
 * anyone" is "no mail to these addresses".
 */
const fixtureAddresses = () => [
  users.a2.email,
  users.a3.email,
  users.m1.email,
  users.sa.email,
  TestUserManager.users.globalAdmin.email,
];

const adminSubject = (form: SeededForm) => `${fixture.subName} - New Form response to "${form.displayName}"`;
/** The legacy receipt subject (notifications …/user.collaboration.callout.form.response.receipt.js). */
const receiptSubject = (form: SeededForm) => `${fixture.subName} - Your response to "${form.displayName}" was received`;

/** Mails about one Form (the subject carries the unique Form name) to the fixture's addresses since the mark. */
const mailsAbout = async (form: SeededForm) =>
  (await mailsToAny(fixtureAddresses(), fixture.since, form.displayName)).filter(m =>
    m.subject.includes(`"${form.displayName}"`)
  );

const adminMailsTo = async (persona: Persona, form: SeededForm) =>
  mailsWith(await mailsAbout(form), adminSubject(form), users[persona].email);

// ---------------------------------------------------------------------------
// In-app
// ---------------------------------------------------------------------------

/** `persona`'s Form-response rows about the given response posts (a duplicate row counts twice). */
const formInApp = async (persona: Persona, responseIds: string[]) =>
  (await inAppRows(users[persona].actor)).filter(
    n => n.type === FORM_RESPONSE_PURPOSE && n.posts.some(id => responseIds.includes(id))
  );

const contexts: BrowserContext[] = [];
const signIn = (browser: Browser, who: Persona) => signInAs(browser, users[who].email, contexts);

/** Opens the bell panel on the home page. */
async function openNotifications(page: Page) {
  await page.goto(`${BASE}/home`);
  await page.getByRole('button', { name: 'Notifications' }).first().click();
  const panel = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: 'Notifications' }) });
  await expect(panel).toBeVisible();
  return panel;
}

let one: SeededForm; // SINGLE
let multi: SeededForm; // MULTIPLE
let own: SeededForm; // US4-AS5b's own Form
/** The response posts of `one`, in submission order. */
const oneResponses: string[] = [];

test.describe.configure({ mode: 'serial' });

// File level, so it also runs when a failure retires the worker mid-file.
test.afterAll(async () => {
  await Promise.all(contexts.splice(0).map(c => c.close()));
  await ledger.teardown();
});

test.describe('US4 — notifications on response submission', { tag: ['@forge-acceptance'] }, () => {
  test.describe.configure({ timeout: CASE_TIMEOUT_MS });

  test.beforeAll(async () => {
    // Four self-registrations, each a verification-mail round trip.
    test.setTimeout(300_000);
    const { space, subspace } = await createFormSpaces(`us4-${RUN}`);
    fixture.subId = subspace.id;
    fixture.subName = subspace.about.profile.displayName;
    users.a2 = await ledger.registerUser('us4-a2', RUN, 'Ada', `Subadmin${RUN}`);
    users.a3 = await ledger.registerUser('us4-a3', RUN, 'Abe', `Othersubadmin${RUN}`);
    users.m1 = await ledger.registerUser('us4-m1', RUN, 'Mia', `Member${RUN}`);
    users.sa = await ledger.registerUser('us4-sa', RUN, 'Sam', `Spaceadmin${RUN}`);
    // SA administers the parent Space only; A2 and A3 administer the Subspace; M1 is a member of both.
    await addSpaceMember(space.id, users.sa, [SpaceRole.ADMIN]);
    for (const who of ['a2', 'a3', 'm1'] as Persona[]) await addSpaceMember(space.id, users[who]);
    await addSubspaceMember(subspace.id, users.a2, [SpaceRole.ADMIN]);
    await addSubspaceMember(subspace.id, users.a3, [SpaceRole.ADMIN]);
    await addSubspaceMember(subspace.id, users.m1);

    // Every mail read below starts here: after the membership mails, before the first Form exists.
    fixture.since = await markMailbox();
    one = await createForm(`US4 Form One ${RUN}`, 'SINGLE');
    multi = await createForm(`US4 Form Multi ${RUN}`, 'MULTIPLE');
    own = await createForm(`US4 Form Own ${RUN}`, 'SINGLE');
  });

  test('US4-AS1 admins are notified per default settings (email, in-app); a Space-only admin is not', async ({
    browser,
  }) => {
    const marker = `US4-SECRET-ANSWER-${RUN}`;
    oneResponses.push(await submit('m1', one, marker));

    await expect.poll(async () => (await adminMailsTo('a2', one)).length, { timeout: MAIL_WAIT_MS }).toBe(1);
    await expect.poll(async () => (await formInApp('a2', oneResponses)).length, { timeout: 30_000 }).toBe(1);

    // The row names the submitter and the Subspace by id and points at the response, a child of the Form's Post
    // at a URL under the Form's (legacy: `payload.callout.framing.profile.url` was the Form's URL).
    const [note] = await formInApp('a2', oneResponses);
    expect(note.actors).toEqual([users.m1.id]);
    expect(note.spaces).toEqual([fixture.subId]);
    expect(note.posts).toEqual([oneResponses[0]]);
    const response = must(await readPost(note.posts[0], users.a2.actor), 'read the response').post;
    expect(response?.parentPost?.id).toBe(one.id);
    expect(new URL(response?.url ?? '', BASE).toString().startsWith(`${one.url}/`)).toBe(true);

    // The parent-Space-only admin hears nothing: deliveries are asynchronous, so hold both negatives over the
    // settle window.
    await Promise.all([
      staysAt(
        async () => mailsAddressedTo(await mailsAbout(one), users.sa.email).length,
        0
      ),
      staysAt(
        async () => (await inAppRows(users.sa.actor)).filter(n => n.type === FORM_RESPONSE_PURPOSE).length,
        0
      ),
    ]);

    // In-app is reachable in the UI: the bell panel lists one row attributed to the submitter. What the row says
    // and where it leads is US4-AS1b.
    const page = await signIn(browser, 'a2');
    const panel = await openNotifications(page);
    await expect(panel.getByText(submitterName)).toHaveCount(1);
    await page.context().close();
  });

  // Split out of the legacy US4-AS1, whose last step this was, so that the delivery checks above keep running.
  //
  // PHOENIX DEFECT: `node(id) { ... on Post { url } }` answers `url: null` for a response post (a child post)
  // unless `parentPost` is selected beside it; `post(id) { url }` answers the URL for the same viewer. The client's
  // click handler reads the destination exactly so (client src/main/inAppNotifications/native/V2Inbox.v2.graphql
  // `V2InboxDestination`, NativeInboxProvider.tsx `onNotificationClick`), gets null and navigates nowhere.
  // Observed 2026-12-07 as the Subspace admin: the click on the row closed the panel and the page stayed on /home
  // for 10 s; the captured request was `V2InboxDestination {id: <response post id>}` and the answer
  // `{"node":{"url":null,"__typename":"Post"}}`. Through the lib, same viewer and id: `{url}` → null,
  // `{url handle}` → null, `{url parentPost{id}}` → ".../collaboration/<form>/posts/response"; a text response
  // under a text post behaves the same. The mail's link (the Form's URL) is right.
  //
  // CLIENT GAP: the native inbox renders a row as "<purpose label> · <actor name>" and has no label for this
  // purpose (client src/crd/i18n/notifications/notifications.en.json › `notifications.purposes`), so the row
  // reads "space admin collaboration callout form response received · Mia Member<run>": the raw type, and no Form
  // name. The legacy wording asserted below is still in the client's own catalogue
  // (src/crd/i18n/common/common.en.json › SPACE_ADMIN_COLLABORATION_CALLOUT_FORM_RESPONSE.subject) but the native
  // inbox does not use it. Re-pin the text to what the client decides to show when it gets a label.
  test('US4-AS1b the in-app row names the submitter and the Form and opens the Post', async ({ browser }) => {
    test.skip(
      true,
      'PHOENIX DEFECT: node(id).url of a response post is null unless parentPost is selected, so the in-app row opens nothing; CLIENT GAP: the row shows the raw purpose and no Form name'
    );
    const page = await signIn(browser, 'a2');
    const panel = await openNotifications(page);
    const item = panel.getByText(`${submitterName} responded to the form "${one.displayName}"`).first();
    await expect(item).toBeVisible();
    await item.click();
    await expect(page).toHaveURL(new RegExp(`${one.url.split('/').pop()}(/posts/[^/]+)?$`));
    await page.context().close();
  });

  test('US4-AS2 the submitter gets one receipt stating who can read it, with a link and no answers', async () => {
    test.skip(
      true,
      'PHOENIX GAP: no submitter receipt notification type — a Form response notifies the admins only (observed: no mail and no in-app row for the submitter)'
    );
    const receipts = mailsWith(await mailsAbout(one), receiptSubject(one), users.m1.email);
    expect(receipts).toHaveLength(1);
    const body = mailText(receipts[0]);
    expect(body).toContain(`Only the admins of ${fixture.subName} can read your response`);
    expect(mailHtml(receipts[0])).toContain(one.url);
    expect(body).not.toContain('US4-SECRET-ANSWER');
    expect(body).not.toContain('more US4-SECRET');
  });

  test('US4-AS3 no generic contribution notification reaches anyone', async () => {
    // Positive control: this is read after the Form notification of US4-AS1 arrived.
    expect((await adminMailsTo('a2', one)).length).toBe(1);
    // Phoenix's generic contribution mails carry the Subspace name, not the Form's
    // ("<space>: New <type> contribution created by <first name>"), so the read is by "contribution" for the
    // disposable identities and narrowed to this Subspace for the shared Global Admin address.
    const disposable = [users.a2.email, users.a3.email, users.m1.email, users.sa.email];
    const genericMails = async () =>
      (await mailsToAny(disposable, fixture.since, 'contribution')).length +
      (await mailsToAny([TestUserManager.users.globalAdmin.email], fixture.since, fixture.subName)).filter(m =>
        m.subject.toLowerCase().includes('contribution')
      ).length;
    // Held over the settle window so a late generic notification is caught.
    await Promise.all([
      staysAt(genericMails, 0),
      ...(['a2', 'a3', 'm1', 'sa'] as Persona[]).map(p =>
        staysAt(
          async () => (await inAppRows(users[p].actor)).filter(n => isGenericContributionPurpose(n.type)).length,
          0
        )
      ),
    ]);
  });

  test('US4-AS4 the admin email and in-app name the submitter and the Form, link to the Post, carry no answer', async () => {
    const [mail] = await adminMailsTo('a2', one);
    const body = mailText(mail);
    expect(body).toContain(submitterName);
    expect(body).toContain(one.displayName);
    expect(mailHtml(mail)).toContain(one.url);
    expect(body).not.toContain('US4-SECRET-ANSWER');
    expect(body).not.toContain('Alpha');
    // The in-app row carries ids only (US4-AS1 reads them): no answer text, no option label.
    const [note] = await formInApp('a2', oneResponses);
    expect(note.raw).not.toContain('US4-SECRET-ANSWER');
    expect(note.raw).not.toContain('Alpha');
  });

  test('US4-AS5 an admin who submits gets the receipt only', async () => {
    test.skip(
      true,
      'PHOENIX GAP: no submitter receipt notification type — the half Phoenix serves (the submitting admin gets no admin notification) runs as US4-AS5b'
    );
    const inAppBefore = (await formInApp('a2', oneResponses)).length;
    oneResponses.push(await submit('a2', one, `US4-A2-OWN-ANSWER-${RUN}`));

    await expect
      .poll(async () => mailsWith(await mailsAbout(one), receiptSubject(one), users.a2.email).length, {
        timeout: MAIL_WAIT_MS,
      })
      .toBe(1);
    // The other Subspace admin is told; A2 is not.
    await expect.poll(async () => (await adminMailsTo('a3', one)).length, { timeout: MAIL_WAIT_MS }).toBe(2);
    // Read after the poll so a late admin mail to A2 is not missed.
    expect(await adminMailsTo('a2', one)).toHaveLength(1);
    // In-app is asynchronous: hold the negative check over a settle window.
    await staysAt(async () => (await formInApp('a2', oneResponses)).length, inAppBefore);
  });

  // The half of US4-AS5 that does not need the receipt, on its own Form so that US4-AS5 can be switched on later
  // without colliding with it (the Forms are SINGLE). Fold it back into US4-AS5 when the receipt exists.
  test("US4-AS5b an admin's own response notifies the other Subspace admin, never the admin who submitted it", async () => {
    const ownResponse = await submit('a2', own, `US4-A2-OWN-ANSWER-${RUN}`);

    // The other Subspace admin is told, by mail and in-app, and the row names A2 as the submitter.
    await expect.poll(async () => (await adminMailsTo('a3', own)).length, { timeout: MAIL_WAIT_MS }).toBe(1);
    await expect.poll(async () => (await formInApp('a3', [ownResponse])).length, { timeout: 30_000 }).toBe(1);
    expect((await formInApp('a3', [ownResponse]))[0].actors).toEqual([users.a2.id]);

    // A2 is not: no mail about this Form at all (admin notification or anything else) and no in-app row,
    // held over the settle window.
    await Promise.all([
      staysAt(
        async () => mailsAddressedTo(await mailsAbout(own), users.a2.email).length,
        0
      ),
      staysAt(async () => (await formInApp('a2', [ownResponse])).length, 0),
    ]);
  });

  test('US4-AS7 MULTIPLE mode: three submissions -> three admin emails', async () => {
    const multiResponses: string[] = [];
    for (let i = 0; i < 3; i++) {
      multiResponses.push(await submit('m1', multi, `US4-MULTI-SECRET-${RUN}-${i}`));
    }
    await expect.poll(async () => (await adminMailsTo('a2', multi)).length, { timeout: MAIL_WAIT_MS }).toBe(3);
    await expect.poll(async () => (await formInApp('a2', multiResponses)).length, { timeout: 30_000 }).toBe(3);
    // One row per response, none twice.
    expect((await formInApp('a2', multiResponses)).map(n => n.posts[0]).sort()).toEqual([...multiResponses].sort());
    // No fourth (duplicate) delivery lands late on either channel.
    await Promise.all([
      staysAt(async () => (await adminMailsTo('a2', multi)).length, 3),
      staysAt(async () => (await formInApp('a2', multiResponses)).length, 3),
    ]);
    const about = await mailsAbout(multi);
    expect(about.some(m => mailHtml(m).includes('US4-MULTI-SECRET'))).toBe(false);
  });

  // The three @local-stack cases below were outside the nightly on the legacy stack too. Their legacy bodies
  // (git history) drove levers that Phoenix does not have; none is ported.

  test('US4-AS6 (re-scoped: consumer outage, not a publish failure) with the notifications consumer stopped the submission succeeds and the queued mails arrive after restart', { tag: '@local-stack' }, async () => {
    test.skip(
      true,
      'PHOENIX GAP: no separately stoppable notifications consumer — core both accepts the submission and delivers from its own outbox (phoenix cmd/: core, collaboration, file), so NOTIFICATIONS_STOP_CMD / NOTIFICATIONS_START_CMD have no counterpart; not ported'
    );
  });

  test('US4-AS8 a settings row without the new key notifies with the all-on default and the settings page loads', { tag: '@local-stack' }, async () => {
    test.skip(
      true,
      'PHOENIX GAP: no counterpart of the legacy precondition (a user_settings.notification JSON row without the key) — Phoenix keeps per-purpose choices over catalogue defaults, and an identity with no stored choice is what US4-AS1 notifies; the settings-page half is not ported'
    );
  });

  test("US4-AS1p/AS5p a member's submission emits one push for the subscribed admin; the admin's own submission emits none", { tag: '@local-stack' }, async () => {
    test.skip(
      true,
      'PHOENIX GAP: no RabbitMQ push queue whose publish counter the legacy walk read — core sends push itself (phoenix internal/adapter/push) and the harness has no emit counter; not ported'
    );
  });
});
