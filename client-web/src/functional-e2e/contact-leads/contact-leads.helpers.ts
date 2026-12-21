import { expect, type Locator, type Page } from '@playwright/test';
import {
  delay,
  invite,
  listMails,
  markMailbox,
  PlatformRole,
  RequestEvent,
  respondToRequest,
  setPlatformRoles,
  setRoles,
  TestUser,
  UniqueIDGenerator,
  type Mail,
} from '@alkemio/tests-lib';
import { createOrganizationOrFail, parkActor, ParkMode } from '@alkemio/tests-lib/domain/organizations';
import { must } from '../helpers/lib-actor.helper';
import { readNotificationPrefs } from '../helpers/notification-settings.helper';
import { OrganizationRole } from '../helpers/organization.helper';
import {
  baseUrl,
  expectMutationAnswered,
  openPersonaPage,
  spaceSidebar,
  type PersonaPage,
} from '../helpers/space-access.helper';
import {
  deleteDisposableUser,
  disposableActor,
  registerDisposableUser,
  runCleanup,
  usersInOrgRole,
  type DisposableUser,
} from '../contributors-crud/contributors-crud.helpers';
import { openSettingsSection } from '../helpers/settings-section.helper';

/**
 * Shared set-up, locators and read-backs for W2 journey 10
 * (docs/qa/server-rebuild/plan.md § W2; client-net audit rows F3, F4):
 * message the leads of an organisation or a Space, and an organisation
 * notification setting that persists across a reload.
 *
 * Every recipient is a disposable identity registered in the file's
 * `beforeAll`, so its mailbox holds only its own sign-up mail and this run's
 * messages, and its notification settings are the platform defaults (read
 * back, never assumed). Mail is read through the lib's recipient-scoped
 * readers (every page of the sink): a recipient's box is marked before the
 * action and only what arrived since the mark, with the run-unique subject,
 * counts. The shared inbox is never pruned.
 *
 * Phoenix: an organisation is created by a disposable user holding Feature
 * Organization Creator (`createOrganization`), its Associates join by
 * invitation + accept and its Admins are set with `setRoles`; the
 * organisation-message channels are the `organization_message` purpose of a
 * user's `notificationPrefs`. Mail is read from Swarmail by recipient, after
 * a mark. The organisation's own pages show the error page today
 * (DEFECT-1), so `messageOrganisationInUi` cannot run and the walks that
 * need it are skipped.
 *
 * CLIENT GAP (us3 only): the Phoenix client's Contact Leads still sends the
 * legacy `sendDirectMessageToUsers`, which Phoenix rejects (VALIDATION), so
 * us3's conversation read-back (`me.conversations`) and digest-mail readers
 * are gone. The pre-port file is in git history
 * (git show d0a79b7:client-web/src/functional-e2e/contact-leads/contact-leads.helpers.ts).
 */

export {
  baseUrl,
  deleteDisposableUser,
  expectMutationAnswered,
  openPersonaPage,
  registerDisposableUser,
  runCleanup,
  usersInOrgRole,
  type DisposableUser,
  type PersonaPage,
};

/** A fresh run id; each spec takes one at module scope. */
export const uid = (): string => UniqueIDGenerator.getID();

// ------------------------------------------------------------------ mail

/** One recipient's mailbox at a moment: only mail that reached `email` after `since` counts. */
export type MailboxMark = { email: string; since: number };

/** Marks one recipient's mailbox right before the action whose mail is asserted. */
export const markMailboxOf = async (email: string): Promise<MailboxMark> => ({
  email,
  since: await markMailbox(),
});

/** Mails with exactly `subject` that reached the mark's recipient since the mark. */
export const mailsSince = async (mark: MailboxMark, subject: string): Promise<Mail[]> =>
  (await listMails({ to: mark.email, subject, since: mark.since }, 250)).filter(m => m.subject === subject);

/** Upper bound on waiting for mail that is expected to arrive at all. */
const MAIL_DELIVERY_TIMEOUT_MS = 45_000;
/** Delivery is fire-and-forget: "none" and "exactly N" only mean something once this long has passed quietly. */
const MAIL_QUIET_MS = 4_000;

/**
 * Waits until at least one mail with `subject` has reached the mark's
 * recipient since the mark. Other suites mail these users too (platform-wide
 * notifications), so the wait is on the subject, never on "any new mail".
 */
export const awaitMailSince = async (
  mark: MailboxMark,
  subject: string,
  who: string,
  timeout: number = MAIL_DELIVERY_TIMEOUT_MS
): Promise<void> =>
  expect
    .poll(async () => (await mailsSince(mark, subject)).length, {
      timeout,
      message: `"${subject}" never reached ${who}`,
    })
    .toBeGreaterThan(0);

/**
 * The settle behind every "exactly one" and "none" for an immediate
 * (non-digest) notification: one event is fanned out to all its recipients
 * at once, so once the expected mails are in, a further or misaddressed one
 * would land within the same quiet period.
 */
export const settleImmediateMail = async (): Promise<void> => {
  // eslint-disable-next-line no-restricted-syntax -- negative settle window: MAIL_QUIET_MS, the quiet period for immediate notifications
  await delay(MAIL_QUIET_MS);
};

// ----------------------------------------------------------- organisation

export type MessageOrganisation = {
  id: string;
  /** The organisation's handle (`/organization/<nameId>`). */
  nameId: string;
  displayName: string;
};

/**
 * An organisation built the way the product builds one, with its Associates
 * and Admins EXACTLY the given users:
 *
 * 1. `creator` (a disposable user) is granted Feature Organization Creator and
 *    creates the organisation with its own session, so the server makes it
 *    the first Associate + Admin (`profile-editing` H1-2 pins this).
 * 2. As that admin it invites every other user (Phoenix has no direct grant
 *    of Associate; each invitee accepts with its own session), then sets
 *    Admin on the ones in `admins`. A user in `admins` but not in
 *    `associates` ends as Admin WITHOUT Associate (`setRoles(['admin'])`
 *    drops the entry role and keeps Admin; probed 2026-12-07).
 *
 * The platform admin only grants the creation role; it never joins the
 * organisation. Both role sets are read back before any walk starts.
 */
export const seedMessageOrganisation = async (
  id: string,
  {
    creator,
    associates,
    admins,
    onCreated,
  }: {
    creator: DisposableUser;
    associates: DisposableUser[];
    admins: DisposableUser[];
    /** Called the moment the organisation exists, so a later failure here still lets `afterAll` remove it. */
    onCreated: (org: MessageOrganisation) => void;
  }
): Promise<MessageOrganisation> => {
  must(
    await setPlatformRoles(creator.id, [PlatformRole.FEATURE_ORGANIZATION_CREATOR], TestUser.GLOBAL_ADMIN),
    'grant Feature Organization Creator'
  );
  const asCreator = disposableActor(creator);
  const nameId = `w2-msg-org-${id}`;
  const displayName = `W2 Message Org ${id}`;
  const created = await createOrganizationOrFail({ displayName }, asCreator, nameId);
  const org: MessageOrganisation = { id: created.id, nameId: created.handle, displayName };
  onCreated(org);

  const others = [...new Map([...associates, ...admins].map(u => [u.id, u])).values()].filter(
    u => u.id !== creator.id
  );
  for (const user of others) {
    const outcome = must(
      await invite(org.id, { actors: [user.id], roles: [OrganizationRole.ASSOCIATE] }, asCreator),
      `invite ${user.displayName}`
    ).invite[0];
    const requestId = outcome?.request?.id;
    if (outcome?.outcome !== 'SENT' || !requestId) {
      throw new Error(`seedMessageOrganisation: invite outcome ${outcome?.outcome} for ${user.displayName}`);
    }
    must(
      await respondToRequest(requestId, RequestEvent.ACCEPT, disposableActor(user)),
      `${user.displayName} accepts`
    );
    const isAssociate = associates.some(u => u.id === user.id);
    const isAdmin = admins.some(u => u.id === user.id);
    if (isAdmin) {
      must(
        await setRoles(org.id, user.id, [OrganizationRole.ASSOCIATE, OrganizationRole.ADMIN], asCreator),
        `make ${user.displayName} Admin`
      );
    }
    if (!isAssociate) {
      must(
        await setRoles(org.id, user.id, [OrganizationRole.ADMIN], asCreator),
        `leave ${user.displayName} Admin without Associate`
      );
    }
  }
  const wanted: Array<[OrganizationRole, DisposableUser[]]> = [
    [OrganizationRole.ASSOCIATE, associates],
    [OrganizationRole.ADMIN, admins],
  ];
  for (const [role, users] of wanted) {
    expect(
      [...(await usersInOrgRole(org.id, role))].sort(),
      `the organisation's ${role} set is exactly the run-owned users`
    ).toEqual([...new Set([creator.id, ...users.map(u => u.id)])].sort());
  }
  return org;
};

/** Removes the organisation the Phoenix way (parked, SCRUB) as the platform admin; a no-op for undefined. */
export const deleteMessageOrganisation = async (
  org: MessageOrganisation | undefined
): Promise<void> => {
  if (!org) return;
  must(await parkActor(org.id, TestUser.GLOBAL_ADMIN, ParkMode.SCRUB), `parkActor(${org.nameId})`);
};

/** The notifications service's subject for a message to an organisation. */
export const organisationMessageSubject = (senderDisplayName: string): string =>
  `${senderDisplayName} sent a message to your organization`;

/** The sender's own confirmation copy of a message to an organisation. */
export const organisationMessageSenderSubject = (
  orgDisplayName: string
): string => `You have sent a message to ${orgDisplayName}!`;

/**
 * Sends `text` from the organisation's public page: the hero's "Message"
 * opens the email composer ("Send an email", delivered to the admins). The
 * `sendContactMessage` answer is awaited so a server refusal fails here,
 * with its message.
 *
 * PHOENIX DEFECT (DEFECT-1): the organisation page shows the error page
 * today, so this cannot run; the steps past the heading are the legacy
 * walk's and are still to be confirmed on the Phoenix client.
 */
export const messageOrganisationInUi = async (
  page: Page,
  org: MessageOrganisation,
  text: string
): Promise<void> => {
  await page.goto(`${baseUrl}/organization/${org.nameId}`);
  await expect(
    page.getByRole('heading', { level: 1, name: org.displayName, exact: true })
  ).toBeVisible();
  await page.getByRole('button', { name: 'Message', exact: true }).click();
  const composer = page.getByRole('dialog', { name: 'Compose message' });
  await expect(
    composer.getByText('Send an email', { exact: true })
  ).toBeVisible();
  await expect(
    composer.getByText("Delivered to the organisation's administrators.", {
      exact: true,
    })
  ).toBeVisible();
  await composer.getByRole('textbox', { name: 'Compose message' }).fill(text);
  const answered = expectMutationAnswered(page, 'sendContactMessage');
  await composer.getByRole('button', { name: 'Send', exact: true }).click();
  await answered();
  await expect(
    page.getByText('Your message has been sent.', { exact: true })
  ).toBeVisible();
  await expect(composer).toBeHidden();
};

// -------------------------------------------------------------- settings

export type Channels = { email: boolean; inApp: boolean; push: boolean };

/** One user's organisation "message received" channels (`notificationPrefs.organization_message`), read by the platform admin. */
export const orgMessageChannels = async (userId: string): Promise<Channels> => {
  const setting = (await readNotificationPrefs(userId)).organization_message;
  if (!setting) throw new Error(`notificationPrefs of ${userId}: no organization_message purpose`);
  return { email: setting.email === true, inApp: setting.inapp === true, push: setting.push === true };
};

export const ORG_MESSAGE_ROW = 'Receive direct messages to my organisation';

export const notificationsSettingsUrl = `${baseUrl}/user/me/settings/notifications`;

/** Opens the signed-in user's Notifications tab with the Organisation group expanded. */
export const openOrganisationNotifications = async (
  page: Page
): Promise<void> => {
  await page.goto(notificationsSettingsUrl);
  await openSettingsSection(page, /^Organisation Notifications/);
  await expect(page.getByText(ORG_MESSAGE_ROW, { exact: true })).toBeVisible();
};

export const orgMessageSwitch = (
  page: Page,
  channel: 'Email' | 'In-App'
): Locator =>
  page.getByRole('switch', {
    name: `Toggle ${channel} notification for: ${ORG_MESSAGE_ROW}`,
    exact: true,
  });

// ------------------------------------------------------------ Space leads

/**
 * Opens a Space's Community tab: the default sidebar layout carries the
 * "Contact Leads" widget there only (sidebar-widgets US1-AS2).
 */
export const openCommunityTab = async (
  page: Page,
  spaceNameId: string
): Promise<void> => {
  await page.goto(`${baseUrl}/${spaceNameId}`);
  const tab = page
    .getByRole('navigation', { name: 'Space navigation tabs' })
    .getByRole('tab', { name: 'Community', exact: true });
  await tab.click();
  await expect(tab).toHaveAttribute('aria-selected', 'true');
};

/** The Space sidebar's "Contact Leads" button (shown when the Space has a user lead). */
export const contactLeadsButton = (page: Page): Locator =>
  spaceSidebar(page).getByRole('button', {
    name: 'Contact Leads',
    exact: true,
  });

export const contactLeadsDialog = (page: Page): Locator =>
  page.getByRole('dialog', { name: 'Contact the leads', exact: true });

/** The recipient chips of the "Contact the leads" dialog, as displayed names. */
export const contactLeadsRecipients = (dialog: Locator): Locator =>
  dialog.getByRole('list').getByRole('listitem');

/** The direct-message digest's subject when one counterpart wrote one message. */
export const directDigestSubject = (senderDisplayName: string): string =>
  `${senderDisplayName} sent you a message`;
