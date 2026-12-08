import { Locator, Page, expect } from '@playwright/test';
import { readSpacePosts } from '@alkemio/tests-lib';
import {
  must,
  sessionActor,
} from '@src/functional-e2e/helpers/lib-actor.helper';
import { CalloutTemplateForm } from '../forms/callout/callout-template-form.models';

/**
 * The callout-level comments setting of a callout made from a template, from
 * two angles. Without it a "Comments: Enabled" case asserts exactly what its
 * "Comments: Disabled" twin asserts (the contribution-settings check, which
 * also reads this switch, returns early when there is no response type).
 *
 * 1. Feed — the card offers its comments thread ("Expand comments") exactly
 *    when comments are on (client-web `PostCard`: a card with comments off
 *    and no messages renders no comments footer at all).
 * 2. UI — the callout's Edit dialog, once its saved values are bound (the
 *    title holds the callout's title), shows "Allow comments" in the state
 *    the template set.
 * 3. API — the stored callout's `settings.framing.commentsEnabled`.
 */
export const verifyCalloutCommentsSetting = async (
  page: Page,
  calloutContainer: Locator,
  templateData: CalloutTemplateForm,
  calloutsSetId: string
): Promise<void> => {
  // The card rendered (its Settings menu is there), so a missing thread is
  // the setting, not a card that never drew.
  const settingsMenu = calloutContainer.getByRole('button', {
    name: 'Settings',
  });
  await expect(settingsMenu).toBeVisible();
  await expect(
    calloutContainer.getByRole('button', { name: 'Expand comments' })
  ).toHaveCount(templateData.commentsEnabled ? 1 : 0);

  await settingsMenu.click();
  await page.getByRole('menuitem', { name: 'Edit' }).click();

  const editDialog = page.getByRole('dialog', { name: 'Edit Post' }).last();
  await expect(editDialog).toBeVisible();
  await expect(
    editDialog.getByRole('textbox', { name: 'Title', exact: true })
  ).toHaveValue(templateData.calloutTitle);

  const moreOptions = editDialog.getByRole('button', { name: 'More options' });
  await expect(moreOptions).toBeVisible();
  await moreOptions.click();
  await expect(
    editDialog.getByRole('switch', { name: 'Allow comments' })
  ).toBeChecked({ checked: templateData.commentsEnabled });

  // Leave without saving (CRD dialogs close on Escape).
  await page.keyboard.press('Escape');
  await expect(editDialog).toBeHidden();

  // Phoenix: the callouts set is the space (calloutsSetId = space id); a callout is a top-level post and its
  // comments setting is `Post.commentsEnabled`.
  const set = must(
    await readSpacePosts({ space: calloutsSetId, first: 100 }, await sessionActor(page)),
    'read back the space posts'
  );
  const stored = set.spacePosts.edges
    .map(e => e.node)
    .filter(post => post.about.displayName === templateData.calloutTitle);
  expect(stored, 'one stored callout made from the template').toHaveLength(1);
  expect(stored[0].commentsEnabled, 'stored commentsEnabled').toBe(templateData.commentsEnabled);
};
