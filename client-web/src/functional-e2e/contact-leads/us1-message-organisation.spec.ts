// spec: client-web/src/functional-e2e/contact-leads/contact-leads-test-plan.md
// W2 journey 10 (docs/qa/server-rebuild/plan.md § W2; audit row F3): a user
// messages an organisation from its public page; every admin gets exactly one
// mail, an associate who is not an admin gets none, and the sender gets one
// confirmation copy.
//
// PHOENIX DEFECT (DEFECT-1): the sender's walk starts on the organisation's
// public page (/organization/<name ID> › Message), and every organisation
// page shows the error page today: NativeOrganizationProfile selects
// `can.invite`, which Phoenix answers UNAVAILABLE for an organisation. M1-2
// reads the mailbox of M1-1's send, so it shares that block.
//
// What is behind the defect (probed over the API on the local stack,
// 2026-12-07, Phoenix 78226a9): the set-up below works (a disposable creator,
// invited associates, Admin by setRoles, an Admin without Associate), and
// `sendContactMessage(<organisation>, <text>)` as a fifth user mailed
// "<sender> sent a message to your organization" to both admins — including
// the one holding Admin WITHOUT Associate (legacy defect J10-D1 does not
// reproduce over the API) — nothing to the plain associate, and "You have sent
// a message to <organisation>!" to the sender. Only the page is missing.

import { test, expect } from '@playwright/test';
import { TestUserManager } from '@alkemio/tests-lib';
import {
  deleteDisposableUser,
  awaitMailSince,
  deleteMessageOrganisation,
  mailsSince,
  markMailboxOf,
  messageOrganisationInUi,
  openPersonaPage,
  orgMessageChannels,
  organisationMessageSenderSubject,
  organisationMessageSubject,
  registerDisposableUser,
  runCleanup,
  seedMessageOrganisation,
  settleImmediateMail,
  uid,
  type MailboxMark,
  type DisposableUser,
  type MessageOrganisation,
  type PersonaPage,
} from './contact-leads.helpers';

/**
 *   sender     disposable — signed in, messages the organisation from its page
 *   adminA     disposable — creates the organisation (so Associate + Admin)
 *   adminB     disposable — made Associate, then Admin, by adminA
 *   adminOnly  disposable — Admin but NOT Associate (legacy defect J10-D1, M1-2)
 *   associate  disposable — Associate, NOT Admin (negative control)
 *
 * The platform admin never joins the organisation, so the role sets are
 * exactly these users (read back in `beforeAll`).
 */
const id = uid();
const text = `W2 J10 hello organisation ${id}`;

const DEFECT_1 =
  'PHOENIX DEFECT (DEFECT-1): organization pages show the error page — Organization.can.invite is answered UNAVAILABLE';

let org: MessageOrganisation | undefined;
let sender: DisposableUser | undefined;
let adminA: DisposableUser | undefined;
let adminB: DisposableUser | undefined;
let adminOnly: DisposableUser | undefined;
let associate: DisposableUser | undefined;
let senderPage: PersonaPage | undefined;

test.describe.configure({ mode: 'serial' });

test.describe('W2 journey 10 — message an organisation', () => {
  // Both cases need the organisation's public page (DEFECT-1). The skip sits at the describe so the set-up (five
  // registrations and an organisation that cannot be deleted while it is skipped) is not paid for nothing.
  test.skip(true, DEFECT_1);

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(180_000);
    await TestUserManager.ensure();
    sender = await registerDisposableUser(`j10s${id}`);
    adminA = await registerDisposableUser(`j10a${id}`);
    adminB = await registerDisposableUser(`j10b${id}`);
    adminOnly = await registerDisposableUser(`j10d${id}`);
    associate = await registerDisposableUser(`j10c${id}`);
    await seedMessageOrganisation(id, {
      onCreated: created => (org = created),
      creator: adminA,
      associates: [adminA, adminB, associate],
      admins: [adminA, adminB, adminOnly],
    });
    senderPage = await openPersonaPage(browser, sender.email);
  });

  test.afterAll(async () => {
    await senderPage?.close();
    await runCleanup([
      ['organisation', () => deleteMessageOrganisation(org)],
      ['sender', () => deleteDisposableUser(sender)],
      ['admin A', () => deleteDisposableUser(adminA)],
      ['admin B', () => deleteDisposableUser(adminB)],
      ['admin-only', () => deleteDisposableUser(adminOnly)],
      ['associate', () => deleteDisposableUser(associate)],
    ]);
  });

  const subject = () => organisationMessageSubject(sender!.displayName);
  const senderSubject = () => organisationMessageSenderSubject(org!.displayName);
  /** Every user's mailbox, marked right before M1-1's send (M1-2 reads adminOnly's). */
  let marks: Record<string, MailboxMark> = {};

  test('M1-1 the sender messages the organisation from its page; each admin gets exactly one mail carrying the text, the sender one copy, the associate none', async () => {
    // Every negative is falsifiable only if that user WOULD be mailed were it
    // a recipient: each one's "message to my organisation" email channel is on
    // (the platform default, read back, not assumed).
    for (const user of [adminA!, adminB!, associate!]) {
      expect(
        (await orgMessageChannels(user.id)).email,
        `${user.displayName} email channel`
      ).toBe(true);
    }

    const users = { adminA, adminB, adminOnly, associate, sender };
    marks = Object.fromEntries(
      await Promise.all(
        Object.entries(users).map(
          async ([who, u]) => [who, await markMailboxOf(u!.email)] as const
        )
      )
    );

    await messageOrganisationInUi(senderPage!.page, org!, text);

    await awaitMailSince(marks.adminA, subject(), 'admin A');
    await awaitMailSince(marks.adminB, subject(), 'admin B');
    await awaitMailSince(marks.sender, senderSubject(), 'the sender');
    await settleImmediateMail();
    for (const who of ['adminA', 'adminB']) {
      const mails = await mailsSince(marks[who], subject());
      expect(mails, `mails "${subject()}" to ${who}`).toHaveLength(1);
      expect(mails[0].html ?? mails[0].text ?? '').toContain(text);
    }
    expect(
      await mailsSince(marks.sender, senderSubject()),
      'the sender copy'
    ).toHaveLength(1);
    // The admins' mails are in and the quiet period has passed, so a mail to
    // the associate (or an admin mail to the sender) would be too.
    expect(
      await mailsSince(marks.associate, subject()),
      'mails to the associate'
    ).toHaveLength(0);
    expect(
      await mailsSince(marks.sender, subject()),
      'admin mail to the sender'
    ).toHaveLength(0);
  });

  // Legacy defect J10-D1 (alkem-io/test-suites#724): the legacy server resolved the recipients from the
  // organisation's ASSOCIATES, so an Admin who was not an Associate got no mail, and this case was skipped for it.
  // Over the Phoenix API the Admin without Associate IS mailed (see the file header), so the case is expected to
  // pass once M1-1's send can be made from the page.
  test('M1-2 an admin who is not an associate also gets exactly one mail (defect J10-D1, alkem-io/test-suites#724)', async () => {
    expect(
      (await orgMessageChannels(adminOnly!.id)).email,
      'admin-only email channel'
    ).toBe(true);
    await awaitMailSince(
      marks.adminOnly,
      subject(),
      'the admin who is not an associate'
    );
    await settleImmediateMail();
    expect(await mailsSince(marks.adminOnly, subject())).toHaveLength(1);
  });
});
