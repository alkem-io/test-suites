import { expect, type Locator, type Page } from '@playwright/test';

/**
 * Mentions in a composer and in a rendered message (workspace#145-unified-mentions).
 *
 * The comment box and the chat composer are one component (client-web CRD `CommentInput`, a `react-mentions`
 * textarea): typing `@` plus a few letters opens a listbox of the room's readers, and picking one writes `@Name `
 * into the box.
 *
 * A mention the client recognises is rendered as a chip (CRD `MentionChip`): a link whose text is `@` plus the
 * actor's CURRENT display name, to the actor's profile. A plain-text `@Name` is not a link, and an anchor the client
 * does not treat as a mention keeps its own text (Element writes the name without `@`), so a link named exactly
 * `@Name` is the chip and nothing else.
 */

/**
 * One suggestion of the composer's "@" list, by the display name it shows. The option's accessible name starts with
 * the avatar's fallback initial when the actor has no avatar, so it is found by its name text, not by a name prefix.
 */
export const mentionOption = (page: Page, displayName: string): Locator =>
  page
    .getByRole('listbox')
    .getByRole('option')
    .filter({ has: page.getByText(displayName, { exact: true }) });

/**
 * Types `@<search>` into `composer` and picks the one suggestion showing `displayName`. The server matches `search`
 * as a case-insensitive PREFIX of the display name (server-go `RoomMentionCandidates`), so it is the start of the
 * name, and it must hold a run-unique part so the list has exactly that one option whatever else the stack has
 * collected: by default the whole display name. Leaves the composer holding `@<displayName> ` for the caller to go
 * on typing.
 */
export const pickMention = async (
  page: Page,
  composer: Locator,
  displayName: string,
  search: string = displayName
): Promise<void> => {
  await composer.click();
  await composer.pressSequentially(`@${search}`);
  const option = mentionOption(page, displayName);
  await expect(option, `the "@" list offers ${displayName}`).toBeVisible();
  await expect(
    page.getByRole('listbox').getByRole('option'),
    'the run-unique search offers one person'
  ).toHaveCount(1);
  await option.click();
  await expect(composer).toHaveValue(`@${displayName} `);
};

/** The rendered mention chip of `displayName` inside `scope` (a comment, a chat thread). */
export const mentionChip = (
  scope: Page | Locator,
  displayName: string
): Locator => scope.getByRole('link', { name: `@${displayName}`, exact: true });
