import { expect, type Page } from '@playwright/test';

/**
 * What a visitor gets for a route they may not see (client-web #10762, workspace#141-not-found-redirect-dialog):
 * "Page not found" with the redirect dialog on top. The dialog counts down ten seconds and then leaves for the
 * closest Space the visitor can read, or for /home when there is none. It is modal, so the page behind it is out
 * of the accessibility tree: the heading is read with `includeHidden`. The countdown is cancelled here, so the
 * page stays put for the caller's next checks; "Go now" stays available.
 */
export async function expectNotFoundWithRedirect(page: Page): Promise<void> {
  const dialog = page.getByRole('dialog', { name: 'We are redirecting you...' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: '[Click to cancel]' }).click();
  await expect(dialog.getByRole('button', { name: 'Go now' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Page not found', includeHidden: true })).toHaveCount(1);
}
