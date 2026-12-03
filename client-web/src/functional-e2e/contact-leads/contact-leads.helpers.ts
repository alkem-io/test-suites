import { expect, type Locator, type Page } from '@playwright/test';
import { UniqueIDGenerator } from '@alkemio/tests-lib';
import {
  baseUrl,
  expectMutationAnswered,
  openPersonaPage,
  spaceSidebar,
  type PersonaPage,
} from '../helpers/space-access.helper';
import {
  deleteDisposableUser,
  registerDisposableUser,
  runCleanup,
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
 * PHOENIX GAP: organisations cannot be created on Phoenix, so the organisation
 * seeding (createOrganization + organisation roles) and the organisation
 * settings read-back are gone with us1/us2. CLIENT GAP: the Phoenix client's
 * Contact Leads still sends the legacy `sendDirectMessageToUsers`, which
 * Phoenix rejects (VALIDATION), so us3's conversation read-back
 * (`me.conversations`) and digest-mail readers are gone too. The pre-port file
 * is in git history
 * (git show HEAD:client-web/src/functional-e2e/contact-leads/contact-leads.helpers.ts).
 */

export {
  baseUrl,
  deleteDisposableUser,
  expectMutationAnswered,
  openPersonaPage,
  registerDisposableUser,
  runCleanup,
  type DisposableUser,
  type PersonaPage,
};

/** A fresh run id; each spec takes one at module scope. */
export const uid = (): string => UniqueIDGenerator.getID();

// ----------------------------------------------------------- organisation

export type MessageOrganisation = {
  id: string;
  nameId: string;
  roleSetId: string;
  displayName: string;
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
 * `sendMessageToOrganization` answer is awaited so a server refusal fails
 * here, with its message.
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
  const answered = expectMutationAnswered(page, 'sendMessageToOrganization');
  await composer.getByRole('button', { name: 'Send', exact: true }).click();
  await answered();
  await expect(
    page.getByText('Your message has been sent.', { exact: true })
  ).toBeVisible();
  await expect(composer).toBeHidden();
};

// -------------------------------------------------------------- settings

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
