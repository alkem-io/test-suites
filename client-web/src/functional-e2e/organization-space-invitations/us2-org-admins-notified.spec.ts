// Live acceptance walk for User Story 2 ("Organization admins are told their
// organization was invited", P1) — scenarios AS1..AS7.
//
// Ported to Phoenix (2026-12-07). Inviting an organization to a Space raises the `organization_invited_to_space`
// notification (category ORGANIZATION) for the organization's admins: an email "Invitation for <organisation> to
// join <Space>" with a "Review the invitation" link to the organization's Invitations tab, and an in-app
// notification whose payload refs carry the organization, the Space and the request. An organization without any
// admin escalates to the platform support address instead.
//
// Every organization+user pairing is purpose-built per scenario, and every notified user is a throwaway
// registration (never a shared persona): AS5 mutes its admin, and each walk reads one user's own mailbox and inbox.
//
// What cannot run today, with the evidence beside each skip:
// - AS1/AS2: an organization admin who cannot read the inviting Space is not notified at all (DEFECT-13);
// - AS2's bell click-through ends on an organization page (DEFECT-1);
// - AS6's settings row is not rendered for an organization admin (DEFECT-9).
// AS3, AS4, AS5 and AS7 run.

import { expect, Page, test as baseTest } from '@playwright/test';
import {
  addToSpaceByInvitation,
  expectNoMail,
  markMailbox,
  NotificationCategory,
  readNotifications,
  readRolesOf,
  registerTestUser,
  SpaceRole,
  waitForMail,
  waitForMails,
  type GraphqlActor,
  type MailFilter,
  type TestUserAccount,
} from '@alkemio/tests-lib';
import { createPersonaTest, ensurePersonaState } from '../fixtures/authenticated-session.fixture';
import { must } from '../helpers/lib-actor.helper';
import { writeNotificationPrefs } from '../helpers/notification-settings.helper';
import { addOrganizationAssociate, OrganizationRole, setOrganizationRoles } from '../helpers/organization.helper';
import { TestScenarioFactory, type OrganizationWithSpaceModel, type TestScenarioConfig } from '../helpers/scenario.helper';
import {
  baseUrl,
  createTestOrganization,
  OrgFixture,
  removeCreatorFromOrganization,
  runSuffix,
  TestUser,
} from './organization-space-invitations.helpers';

/**
 * @forge-acceptance
 */

/** The Phoenix notification purpose behind the legacy `organization.adminSpaceCommunityInvitation` setting. */
const ORGANIZATION_INVITED = 'organization_invited_to_space';
/** How long a negative ("no mail, no notification") claim watches before it counts as proven. */
const NEGATIVE_WINDOW_MS = 20_000;
/** Upper bound on waiting for a mail or an in-app notification that is expected to arrive. */
const DELIVERY_TIMEOUT_MS = 30_000;

// This file's `describe` blocks share one beforeAll-created scenario (and its
// own set of purpose-built organization fixtures and users), so force one worker:
// `fullyParallel` running two of them in separate workers would trigger
// `beforeAll` twice.
baseTest.describe.configure({ mode: 'serial' });

// ─── API reads as the notified users ──────────────────────────────────────

type OrgInvitedNotification = {
  id: string;
  type: string;
  state: string;
  refs: { organizations?: string[]; spaces?: string[]; requests?: string[] };
};

/** The user's in-app "organisation invited to a Space" notifications, newest first. */
async function getOrgInvitedNotifications(actor: GraphqlActor): Promise<OrgInvitedNotification[]> {
  const data = must(await readNotifications(actor, [NotificationCategory.Organization]), 'notifications');
  return data.notifications.edges
    .map(e => e.node)
    .filter(n => n.type === ORGANIZATION_INVITED)
    .map(n => ({
      id: n.id,
      type: n.type,
      state: String(n.state),
      refs: (n.payload as { refs?: OrgInvitedNotification['refs'] } | null)?.refs ?? {},
    }));
}

const notifiedAbout = (notifications: OrgInvitedNotification[], org: OrgFixture) =>
  notifications.find(n => n.refs.organizations?.includes(org.id));

/** Exactly `expected` mails match once nothing more has arrived for the negative window; returns them. */
async function exactlyMails(filter: MailFilter, expected: number) {
  const mails = await waitForMails(filter, { count: expected, timeoutMs: DELIVERY_TIMEOUT_MS });
  try {
    return await waitForMails(filter, { count: expected + 1, timeoutMs: NEGATIVE_WINDOW_MS });
  } catch (e) {
    if (String(e).includes('did not arrive (408)')) return mails;
    throw e;
  }
}

// ─── Fixtures ─────────────────────────────────────────────────────────────

const spaceAdminTest = createPersonaTest('space.admin@alkem.io');

let baseScenario: OrganizationWithSpaceModel;
let communityUrl: string;

let orgAS1: OrgFixture; // admin A (default settings) — email/in-app facts
let orgAS2Click: OrgFixture; // dedicated fixture for the bell click-through walk
let orgAS3: OrgFixture; // admin B, NOT an associate — notified exactly like an associate admin
let orgAS4Zero: OrgFixture; // no ADMINS at all — support fallback
let orgAS5Muted: OrgFixture; // sole admin muted every channel
let orgAS7: OrgFixture; // plain associate — nothing on any channel

let adminA: TestUserAccount; // admin of orgAS1 and orgAS2Click, default notification settings
let adminB: TestUserAccount; // admin of orgAS3 who is not an associate
let mutedAdmin: TestUserAccount; // the sole admin of orgAS5Muted
let plainAssociate: TestUserAccount; // associate (never admin) of orgAS7

const actorOf = (user: TestUserAccount): GraphqlActor => ({ session: user.session });
const asMember = (user: TestUserAccount) => ({ id: user.id, actor: actorOf(user) });

const scenarioConfig: TestScenarioConfig = {
  name: `org-invite-us2-${runSuffix}`,
  space: {
    collaboration: { addTutorialCallouts: false },
    community: {
      admins: [TestUser.SPACE_ADMIN],
      members: [TestUser.SPACE_ADMIN],
    },
  },
};

baseTest.beforeAll(async () => {
  baseTest.setTimeout(300_000);
  baseScenario = await TestScenarioFactory.createBaseScenario(scenarioConfig);
  communityUrl = `${baseUrl}/${baseScenario.space.nameId}/settings/community`;

  [orgAS1, orgAS2Click, orgAS3, orgAS4Zero, orgAS5Muted, orgAS7] = await Promise.all([
    createTestOrganization('US2 AS1 Default Admin Org'),
    createTestOrganization('US2 AS2 Click Org'),
    createTestOrganization('US2 AS3 Nonassociate Admin Org'),
    createTestOrganization('US2 AS4 Zero Admin Org'),
    createTestOrganization('US2 AS5 Muted Admin Org'),
    createTestOrganization('US2 AS7 Associate Org'),
  ]);
  const register = (label: string) => registerTestUser({ name: { first: `${label}${runSuffix}`, last: 'US2' } });
  adminA = await register('OrgAdminA');
  adminB = await register('OrgAdminB');
  mutedAdmin = await register('OrgAdminMuted');
  plainAssociate = await register('OrgAssociate');

  // AS1/AS2: A administers both organizations and keeps the default settings of a fresh account (all channels on).
  await addOrganizationAssociate(orgAS1.id, asMember(adminA), [OrganizationRole.ADMIN]);
  await addOrganizationAssociate(orgAS2Click.id, asMember(adminA), [OrganizationRole.ADMIN]);

  // AS3: B is ADMIN only, never ASSOCIATE. Phoenix admits a user to an organization only through the entry role,
  // so B becomes Associate + Admin first and the Associate role is then taken away (`setRoles` straight from
  // ['associate'] to ['admin'] answers VALIDATION; from ['associate', 'admin'] to ['admin'] it is accepted).
  await addOrganizationAssociate(orgAS3.id, asMember(adminB), [OrganizationRole.ADMIN]);
  await setOrganizationRoles(orgAS3.id, adminB.id, [OrganizationRole.ADMIN]);
  expect(await readRolesOf(orgAS3.id, adminB.id, TestUser.GLOBAL_ADMIN)).toEqual([OrganizationRole.ADMIN]);

  // AS4: zero ADMINS — the creator (the platform admin persona) is the only role holder and leaves.
  await removeCreatorFromOrganization(orgAS4Zero.id);

  // AS5: the muted user is the SOLE admin (the creator leaves), with every channel of this notification off.
  await addOrganizationAssociate(orgAS5Muted.id, asMember(mutedAdmin), [OrganizationRole.ADMIN]);
  await removeCreatorFromOrganization(orgAS5Muted.id);
  await writeNotificationPrefs(mutedAdmin.id, { [ORGANIZATION_INVITED]: { email: false, inapp: false, push: false } });

  // AS7: a plain ASSOCIATE — never admin/owner.
  await addOrganizationAssociate(orgAS7.id, asMember(plainAssociate));

  // Admin B and the two users whose walks assert "nothing arrives" are also made Members of the inviting Space. On
  // Phoenix an organization admin who cannot read the Space gets no notification whatever their settings or role
  // (DEFECT-13, see US2-AS1). That is US2-AS1's subject, not AS3's — whose point is that an admin WITHOUT the
  // Associate role is notified like one with it — and it would make both negatives pass for the wrong reason; a
  // Space member who administers the invited organization IS notified by default (probed 2026-12-07), so what is
  // left to silence the other two is exactly the mute (AS5) and the missing Admin role (AS7).
  for (const user of [adminB, mutedAdmin, plainAssociate]) {
    await addToSpaceByInvitation(baseScenario.space.id, asMember(user), [SpaceRole.MEMBER], TestUser.GLOBAL_ADMIN);
  }
});

baseTest.afterAll(async () => {
  // PHOENIX GAP: organizations, users and spaces cannot be deleted from here — every name is run-unique and the
  // muted user is a throwaway registration, so nothing needs restoring.
  if (baseScenario) {
    await TestScenarioFactory.cleanUpBaseScenario(baseScenario);
  }
});

// ─── Page-level helper (mirrors us1-invite-organization.spec.ts) ─────────

async function inviteOrganizationViaDialog(page: Page, org: OrgFixture, message: string): Promise<string> {
  await page.goto(communityUrl);
  const toggle = page.getByRole('button', { name: /Member Organisations/ });
  await expect(toggle).toBeVisible();
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') {
    await toggle.click();
  }
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');

  await page.getByRole('button', { name: 'Invite Organisation' }).click();
  // Scoped to the dialog: the Member Organisations SECTION DESCRIPTION behind it
  // also reads "…Invite an organisation to join…".
  await expect(page.getByRole('dialog').getByText(/Invite an organisation to join/)).toBeVisible();

  const search = page.getByRole('textbox', { name: 'Search for organisations by name' });
  await search.fill(org.displayName);
  await page.getByRole('button', { name: org.displayName }).click();

  const messageBox = page.getByRole('textbox', { name: /message/i });
  await expect(messageBox).toBeVisible();
  await messageBox.fill(message);

  await page.getByRole('button', { name: 'Send' }).click();

  const dialog = page.getByRole('dialog');
  // Wait for the RESULTS view before reading any <li>: `Back` exists only in
  // the results view, so its appearance is the transition signal.
  await expect(dialog.getByRole('button', { name: 'Back' })).toBeVisible();
  const resultRow = dialog.locator('li').filter({ hasText: org.displayName });
  await expect(resultRow).toBeVisible();
  const resultText = (await resultRow.textContent()) ?? '';

  // Exact match: the dialog's own dismiss control is labelled "Close invite dialog".
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  return resultText;
}

// ─── US2-AS1 / US2-AS2: default-settings admin A — email, in-app ──────────

spaceAdminTest.describe('US2-AS1/AS2 — org admin A (default settings) is notified on every channel', () => {
  // PHOENIX DEFECT (DEFECT-13): an organization admin who cannot read the inviting Space is not notified that the
  // organization was invited. A is Associate + Admin of the organization with the default settings of a fresh
  // account (organization_invited_to_space: email, inapp and push on) and — like the legacy walk's admin — is not a
  // member of the inviting Space, which is RESTRICTED (the default of a new Space, as PRIVATE was on the legacy
  // server). Run with the skip lifted (2026-12-07) the dialog reads "Invitation sent" and the walk stops at the
  // email: the only mail "Invitation for <organisation> to join <Space>" went to admin@alkem.io (the organization's
  // creator, a platform admin who can read every Space); A got no mail and no in-app notification, although the
  // invitation is in A's `viewer.pendingInvitations` with accept / reject. Narrowed by probes the same day: the
  // same admin IS notified (mail + in-app) once a Member of the Space, or when the Space is PUBLIC; an organization
  // whose only admin cannot read the Space gets no mail to anyone (no support fallback either). The ported walk is
  // kept below.
  spaceAdminTest.skip(
    'US2-AS1/AS2: A receives an email (inviter/org/Space/role/message, CTA to Invitations tab), an in-app notification with the same facts, and a push is emitted (PHOENIX DEFECT (DEFECT-13): an organization admin who cannot read the inviting Space gets no email and no in-app notification)',
    async ({ page }) => {
      spaceAdminTest.setTimeout(120_000);
      const message = `US2-AS1 message ${runSuffix} <b>bold</b> "quoted"`;
      const since = await markMailbox();

      const resultText = await inviteOrganizationViaDialog(page, orgAS1, message);
      expect(resultText).toContain('Invitation sent');

      // AS1 — email.
      const mail = await waitForMail({ to: adminA.email, subject: invitationSubject(orgAS1), since }, DELIVERY_TIMEOUT_MS);
      const spaceName = baseScenario.space.about.profile.displayName;
      expect(mail.subject).toContain(spaceName);
      const body = mail.html ?? mail.text ?? '';
      // Inviter, organization, Space and the offered role named; message HTML-escaped literally
      // (never rendered as markup — spec.md Edge Cases).
      expect(body).toContain(orgAS1.displayName);
      expect(body).toContain(spaceName);
      expect(body).toContain('/user/space-admin');
      expect(body).toContain('as Member');
      expect(body).toContain('&lt;b&gt;bold&lt;/b&gt;');
      expect(body).not.toContain('<b>bold</b>');
      expect(body).toContain(`/organization/${orgAS1.nameID}/settings/invitations`);
      // The message must never leak into the subject line (spec.md Edge Cases).
      expect(mail.subject).not.toContain('US2-AS1 message');

      // AS2 — in-app, same facts (API level; the UI click-through to the
      // Invitations tab is a separate, self-contained test below).
      await expect
        .poll(async () => notifiedAbout(await getOrgInvitedNotifications(actorOf(adminA)), orgAS1)?.id, {
          timeout: DELIVERY_TIMEOUT_MS,
        })
        .toBeTruthy();
      const match = notifiedAbout(await getOrgInvitedNotifications(actorOf(adminA)), orgAS1);
      expect(match?.refs.spaces).toContain(baseScenario.space.id);
      expect(match?.refs.requests?.[0]).toBeTruthy();

      // PHOENIX GAP: the push emit cannot be observed. The legacy walk read the publish counter of the
      // `alkemio-push-notifications` RabbitMQ queue, and only where the RabbitMQ management API was configured
      // (never on the nightly); Phoenix has no such queue and exposes no per-channel delivery read.
    }
  );
});

// PHOENIX DEFECT (DEFECT-1): the walk ends on /organization/<nameID>/settings/invitations and asserts its
// "Space Invitations" heading, and every organization page shows the error page ("Oops! … unavailable":
// NativeOrganizationProfile is answered UNAVAILABLE because it selects Organization.can.invite; walked as the
// organization's admin on /organization/<handle>/settings/invitations, 2026-12-07). Before that, DEFECT-13 (above)
// leaves admin A — who is not a member of the inviting Space — without the bell item to click.
baseTest.skip(
  'US2-AS2: clicking the bell then the invitation item navigates to /organization/<nameID>/settings/invitations (PHOENIX DEFECT (DEFECT-1): organization pages show the error page — Organization.can.invite is answered UNAVAILABLE)',
  async ({ browser }) => {
    const spaceAdminState = await ensurePersonaState(browser, 'space.admin@alkem.io');
    const spaceAdminContext = await browser.newContext({ storageState: spaceAdminState });
    const spaceAdminPage = await spaceAdminContext.newPage();
    const message = `US2-AS2-click message ${runSuffix}`;
    const resultText = await inviteOrganizationViaDialog(spaceAdminPage, orgAS2Click, message);
    expect(resultText).toContain('Invitation sent');
    await spaceAdminContext.close();

    const orgAdminState = await ensurePersonaState(browser, adminA.email);
    const orgAdminContext = await browser.newContext({ storageState: orgAdminState });
    const page = await orgAdminContext.newPage();
    await page.goto(baseUrl);
    await page.getByRole('button', { name: 'Notifications' }).click();

    // Scoped to THIS test's organization, not just the Space: the organization name is
    // unique per scenario and per run.
    const item = page.getByText(new RegExp(`Your organisation ${escapeRegex(orgAS2Click.displayName)}`));
    await expect(item).toBeVisible({ timeout: 15_000 });
    await item.click();

    await expect(page).toHaveURL(new RegExp(`/organization/${orgAS2Click.nameID}/settings/invitations$`));
    await expect(page.getByText('Space Invitations')).toBeVisible();
    await orgAdminContext.close();
  }
);

/**
 * The start of the Space-invitation mail's subject ("Invitation for <organisation> to join <Space>"). The
 * organisation's name alone also matches its other mails — "… accepted the invitation to associate with
 * <organisation>" is delivered to its admins moments after the set-up and was once picked up here instead.
 */
function invitationSubject(organization: { displayName: string }): string {
  return `Invitation for ${organization.displayName}`;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// ─── US2-AS3: admin B, not an associate ──────────────────────────────────

spaceAdminTest.describe('US2-AS3 — org admin B (not an associate) is notified exactly like A', () => {
  spaceAdminTest('B receives an email and an in-app notification', async ({ page }) => {
    spaceAdminTest.setTimeout(120_000);
    const since = await markMailbox();
    const resultText = await inviteOrganizationViaDialog(page, orgAS3, `US2-AS3 message ${runSuffix}`);
    expect(resultText).toContain('Invitation sent');
    // B holds Admin and nothing else on the organization at the moment of the invitation.
    expect(await readRolesOf(orgAS3.id, adminB.id, TestUser.GLOBAL_ADMIN)).toEqual([OrganizationRole.ADMIN]);

    const mail = await waitForMail({ to: adminB.email, subject: invitationSubject(orgAS3), since }, DELIVERY_TIMEOUT_MS);
    expect(mail.html ?? mail.text ?? '').toContain(`/organization/${orgAS3.nameID}/settings/invitations`);

    await expect
      .poll(async () => notifiedAbout(await getOrgInvitedNotifications(actorOf(adminB)), orgAS3)?.id, {
        timeout: DELIVERY_TIMEOUT_MS,
      })
      .toBeTruthy();
  });
});

// ─── US2-AS4: zero-admin organization — support fallback ─────────────────

spaceAdminTest.describe('US2-AS4 — an organization with no admins still gets an invitation, via the support fallback', () => {
  spaceAdminTest(
    'the invite outcome carries the no-administrators notice and support@alkem.io receives exactly one email greeting "Hello,"',
    async ({ page }) => {
      spaceAdminTest.setTimeout(120_000);
      const since = await markMailbox();
      const resultText = await inviteOrganizationViaDialog(page, orgAS4Zero, `US2-AS4 message ${runSuffix}`);
      expect(resultText).toContain('Invitation sent');
      expect(resultText).toContain('this organisation currently has no administrators to notify');

      // Exactly one mail about this organization's invitation, and it went to platform support. The support
      // address is stack configuration (Phoenix NOTIFICATIONS_ORGANIZATION_INVITATION_SUPPORT_EMAIL:
      // support@dev.alkem.io on the local stack, support@alkem.io in production), so the walk reads who the one
      // mail went to instead of naming the address.
      const mails = await exactlyMails({ subject: orgAS4Zero.displayName, since }, 1);
      expect(mails).toHaveLength(1);
      const [mail] = mails;
      const recipients = [...new Set([...mail.to, ...mail.recipients])];
      expect(recipients).toHaveLength(1);
      expect(recipients[0]).toMatch(/^support@([a-z0-9-]+\.)*alkem\.io$/);
      const body = mail.html ?? mail.text ?? '';
      expect(body).toContain('Hello,');
      expect(body).toContain(orgAS4Zero.displayName);
      expect(body).toContain(baseScenario.space.about.profile.displayName);
    }
  );
});

// ─── US2-AS5: sole admin muted every channel — nothing to them, no fallback ───

spaceAdminTest.describe('US2-AS5 — a sole admin who muted every channel gets nothing, and the support fallback does NOT fire', () => {
  spaceAdminTest(
    'the muted admin receives no in-app notification and no email reaches support@alkem.io for this org',
    async ({ page }) => {
      // A full SPA invite walk plus the negative mail window below.
      spaceAdminTest.setTimeout(120_000);
      const since = await markMailbox();
      const resultText = await inviteOrganizationViaDialog(page, orgAS5Muted, `US2-AS5 message ${runSuffix}`);
      // The organization HAS an admin, so the outcome carries no "no administrators" notice either.
      expect(resultText).toContain('Invitation sent');
      expect(resultText).not.toContain('no administrators');

      // No mail about this organization's invitation reaches anyone: not the muted admin (a Member of the Space,
      // so the mute is the only thing that silences them), and — the org HAS an admin — not platform support, so
      // the zero-admin escalation did not fire.
      await expectNoMail({ subject: orgAS5Muted.displayName, since }, NEGATIVE_WINDOW_MS);

      const notifications = await getOrgInvitedNotifications(actorOf(mutedAdmin));
      expect(notifiedAbout(notifications, orgAS5Muted)).toBeUndefined();
    }
  );
});

// ─── US2-AS6: settings row — render, persist, honored ────────────────────

baseTest.describe('US2-AS6 — the organization notification settings row renders, persists, and is honored', () => {
  // CLIENT DEFECT (DEFECT-9): the Notifications tab (/user/me/settings/notifications) does not render the
  // "Organisation Notifications" group for an organization admin, so the row "Receive a notification when an
  // organisation I administer is invited to join a Space, and when it joins" and its switches are not on the page.
  // The client shows the group only to a viewer whose platform privileges hold PLATFORM_USERS_ADMIN or
  // RECEIVE_NOTIFICATIONS_ORGANIZATION_ADMIN (client-web CrdUserNotificationsTab.tsx › isOrganizationAdmin), and
  // Phoenix serves no RECEIVE_NOTIFICATIONS* privilege: an Associate + Admin of an organization reads
  // viewer.platformPrivileges = [ACCESS_INTERACTIVE_GUIDANCE, FILE_UPLOAD, READ_USERS], and its tab lists
  // Notification Sounds, Space, User, Forum and Virtual Contributor Notifications only (walked 2026-12-07).
  // Behind it the preference is served and honoured through the API: with every channel of
  // `organization_invited_to_space` off, the admin gets neither mail nor in-app notification (US2-AS5 above).
  baseTest.skip(
    true,
    'CLIENT DEFECT (DEFECT-9): the Notifications tab does not render "Organisation Notifications" for an organisation admin — the client gates the group on RECEIVE_NOTIFICATIONS_ORGANIZATION_ADMIN, which Phoenix does not serve'
  );
  baseTest(
    'the "organisation invited to a Space" row shows with all three channels on; toggling email off persists across reload and suppresses the next email',
    async () => {}
  );
});

// ─── US2-AS7: plain associate — nothing on any channel ────────────────────

spaceAdminTest.describe('US2-AS7 — a plain associate receives nothing on any channel (an owner who is not an admin likewise — R17b, covered in the it-spec)', () => {
  spaceAdminTest('the associate has zero org-invited emails and zero in-app notifications', async ({ page }) => {
    // A full SPA invite walk plus the negative mail window below.
    spaceAdminTest.setTimeout(120_000);
    const since = await markMailbox();
    const resultText = await inviteOrganizationViaDialog(page, orgAS7, `US2-AS7 message ${runSuffix}`);
    expect(resultText).toContain('Invitation sent');

    // The organization's admin (its creator) IS mailed — so the invitation notification was dispatched — and the
    // associate is a Member of the Space, as an admin would have to be to get it; what the associate lacks is the
    // Admin role.
    await waitForMail({ to: 'admin@alkem.io', subject: invitationSubject(orgAS7), since }, DELIVERY_TIMEOUT_MS);
    await expectNoMail({ to: plainAssociate.email, subject: orgAS7.displayName, since }, NEGATIVE_WINDOW_MS);

    const notifications = await getOrgInvitedNotifications(actorOf(plainAssociate));
    expect(notifiedAbout(notifications, orgAS7)).toBeUndefined();
  });
});
