// spec: templates/templates-test-plan.md#11

import { expect, Page } from '@playwright/test';
import { createTemplate, TemplateKind, TestUser, TestUserManager } from '@alkemio/tests-lib';
import { must } from '@src/functional-e2e/helpers/lib-actor.helper';
import { createAuthenticatedSessionFixture } from '@src/functional-e2e/fixtures/authenticated-session.fixture';
import { randomBytes } from 'crypto';
import { CommunityGuidelinesTemplateForm } from './forms/template-form.models';
import { fillCommunityGuidelinesForm } from './forms/community-guidelines-template-form';
import { verifyCommunityGuidelinesTemplate } from './verify/community-guidelines-template-verify';
import { sectionAddNewButton } from './section-helpers';
import {
  deleteTemplateAndVerify,
  seedDeleteControlTemplate,
} from './delete-template';
import { openSettingsSection } from '@src/functional-e2e/helpers/settings-section.helper';
import { TestScenarioConfig, TestScenarioFactory, OrganizationWithSpaceModel } from '../../helpers/scenario.helper';

// Create the authenticated fixture with a unique storage state name for this test suite
const { test, setupAuthentication, teardownAuthentication } =
  createAuthenticatedSessionFixture({
    storageStateName: 'community-guidelines-templates-test.json',
    cleanupAfterTests: process.env.cleanupAfterTests === 'true',
  });
const baseUrl = process.env.ALKEMIO_BASE_URL || 'http://localhost:3400';

let baseScenario: OrganizationWithSpaceModel;
let deleteControlName: string;
const scenarioConfig: TestScenarioConfig = {
  name: 'community-guidelines-template',
  space: {
    collaboration: {
      addTutorialCallouts: false,
    },
    community: {
      admins: [TestUser.SPACE_ADMIN],
      members: [TestUser.SPACE_MEMBER, TestUser.SPACE_ADMIN],
    },
  },
};

const templateData: CommunityGuidelinesTemplateForm = {
  displayName: 'Test Community Guidelines Template',
  description:
    'This is a test template for community guidelines. It defines the expected behavior and conduct within the community.',
  tags: ['template', 'cg'],
  guidelines: {
    displayName: 'Community Code of Conduct',
    description:
      'Be respectful and inclusive. Treat all community members with dignity. Provide constructive feedback. No harassment or discrimination. Follow these guidelines to maintain a positive community environment.',
    references: [
      {
        title: 'Contributor Rules',
        url: 'https://alkem.io/test',
      },
      {
        title: 'Contributor Participation Policy',
        url: 'https://alkem.io/test2',
      },
    ],
  },
};

/**
 * The Space's persisted guidelines, as the Community settings preview shows
 * them, hold what the template carried: title, body and every reference link.
 */
const expectAppliedGuidelines = async (page: Page): Promise<void> => {
  await expect(
    page.getByRole('heading', {
      name: templateData.guidelines.displayName,
      exact: true,
    })
  ).toBeVisible();
  await expect(
    page.getByText(templateData.guidelines.description, { exact: true })
  ).toBeVisible();
  // 1.1 seeds two references and 1.2 adds a third; an empty list would make
  // the loop below vacuous.
  expect(templateData.guidelines.references?.length ?? 0).toBeGreaterThan(0);
  for (const reference of templateData.guidelines.references ?? []) {
    await expect(
      page.getByRole('link', { name: reference.title, exact: true })
    ).toHaveAttribute('href', reference.url);
  }
};

const seedGuidelinesTemplate = async (scope: string): Promise<void> => {
  must(
    await createTemplate(
      {
        scope,
        kind: TemplateKind.Guidelines,
        about: { displayName: templateData.displayName, description: templateData.description },
        init: {
          section: {
            value: {
              displayName: templateData.guidelines.displayName,
              description: templateData.guidelines.description,
            },
            links: (templateData.guidelines.references ?? []).map(reference => ({
              uri: reference.url,
              title: reference.title,
            })),
          },
        },
      },
      TestUser.SPACE_ADMIN
    ),
    'seed the community guidelines template'
  );
};

test.describe.serial('Community Guidelines Template', () => {
  test.beforeAll(async ({ browser, context }) => {
    baseScenario = await TestScenarioFactory.createBaseScenario(scenarioConfig);
    // The template that must survive the delete case (its positive control).
    deleteControlName = await seedDeleteControlTemplate(
      baseScenario.space.templateSetId
    );
    // Phoenix: 1.1 cannot create the template through the Templates page (CLIENT GAP), so 1.4 applies one seeded
    // here with the same content, the way the Community tab's own "Save as template" writes it (kind GUIDELINES,
    // section value { displayName, description } + its reference links).
    await seedGuidelinesTemplate(baseScenario.space.templateSetId);
    await setupAuthentication(browser, TestUserManager.users.spaceAdmin.email);
  });
  test.afterAll(async () => {
    try {
      // Clean up authentication
      await teardownAuthentication();
    } finally {
      if (baseScenario) {
        await TestScenarioFactory.cleanUpBaseScenario(baseScenario);
      }
    }
  });
  test.beforeEach(async ({ page }) => {
    await page.goto(
      `${baseUrl}/${baseScenario.space.nameId}/settings/templates`
    );

    // Enable CRD feature flag and reload so the redesigned Templates page renders
    await page.evaluate(() => {
      localStorage.setItem('alkemio-crd-enabled', 'true');
    });
    await page.reload();

    // Verify we are on the Templates settings page
    await expect(
      page.getByRole('textbox', { name: 'Search templates…' })
    ).toBeVisible();
  });

  // Phoenix: 1.1–1.3 and 1.5 drive the Templates settings page, a CLIENT GAP (TEMPLATES_PAGE_CLIENT_GAP in
  // phoenix-templates.helper.ts); 1.5 is also a PHOENIX GAP (no deleteTemplate). 1.4 applies a template seeded
  // through the API (see beforeAll).

  test('1.0 Navigate to templates settings', async ({ page }) => {
    // Navigate to the root of the space
    await page.goto(`${baseUrl}/${baseScenario.space.nameId}`);

    // Enable CRD feature flag
    await page.evaluate(() => {
      localStorage.setItem('alkemio-crd-enabled', 'true');
    });
    await page.reload();

    // Open space settings (now a link in the space banner, not a space tab)
    await page.getByRole('link', { name: 'Settings' }).click();

    // Click Templates tab to access template management
    await page.getByRole('tab', { name: 'Templates' }).click();

    // Verify we are on the Templates settings page
    await expect(page.url()).toMatch(/\/settings\/templates$/);
  });

  test.skip('1.1 Create Community Guidelines Template (CLIENT GAP: Templates settings page on legacy GraphQL)', async ({ page }) => {
    // Verify the Community guidelines templates section is visible
    await expect(
      page.getByRole('button', { name: /^Community guidelines templates/ })
    ).toBeVisible();

    // Open the "Add new" menu for the Community guidelines section. Scope by
    // the section's own name instead of a positional nth(): the redesigned
    // settings page inserted a "Classification templates" section, which
    // silently shifted the old nth(4) onto the wrong section.
    await sectionAddNewButton(page, /^Community guidelines templates/).click();
    await page.getByRole('menuitem', { name: 'Create new' }).click();

    // Wait for the Community Guidelines Template creation dialog to appear
    const dialog = page.getByRole('dialog', {
      name: 'Create community-guidelines template',
    });
    await expect(
      dialog.getByRole('heading', { name: 'Create community-guidelines template' })
    ).toBeVisible();

    // Fill the form:
    await fillCommunityGuidelinesForm(page, templateData);

    // Verify the Save button is enabled
    const saveButton = dialog.getByRole('button', { name: 'Save' });
    await expect(saveButton).toBeEnabled();

    // Click the Save button to save the Community Guidelines Template
    await saveButton.click();

    // Verify the dialog closes
    await expect(
      page.getByRole('heading', { name: 'Create community-guidelines template' })
    ).not.toBeVisible();

    await verifyCommunityGuidelinesTemplate(page, templateData);
  });

  test.skip('1.2 Edit Community Guidelines Template (CLIENT GAP: Templates settings page on legacy GraphQL)', async ({ page }) => {
    const EditedTag = ' Edited-' + randomBytes(3).toString('hex');

    // Open the template's preview dialog, then start editing
    await page
      .getByRole('button', {
        name: `Preview: ${templateData.displayName}`,
        exact: true,
      })
      .click();
    await page.getByRole('button', { name: 'Edit template' }).click();

    templateData.displayName = templateData.displayName + EditedTag;
    templateData.description = templateData.description + EditedTag;
    templateData.tags.push(EditedTag);
    templateData.guidelines.displayName =
      templateData.guidelines.displayName + EditedTag;
    templateData.guidelines.description =
      templateData.guidelines.description + EditedTag;
    // Modify the first reference and add a new one
    if (
      templateData.guidelines.references &&
      templateData.guidelines.references.length > 1
    ) {
      templateData.guidelines.references[0].title =
        templateData.guidelines.references[0].title + EditedTag;
      templateData.guidelines.references[0].url =
        templateData.guidelines.references[0].url + '-edited';
    }
    templateData.guidelines.references?.push({
      title: `New Edited Reference ${EditedTag}`,
      url: 'https://alkem.io/edited-reference',
    });

    // Wait for the edit dialog to appear
    const dialog = page.getByRole('dialog', {
      name: 'Edit community-guidelines template',
    });
    await expect(
      dialog.getByRole('heading', { name: 'Edit community-guidelines template' })
    ).toBeVisible();

    await fillCommunityGuidelinesForm(page, templateData);

    // Click the Save button to save the changes
    const saveButton = dialog.getByRole('button', { name: 'Save' });
    await expect(saveButton).toBeEnabled();
    await saveButton.click();

    // Verify the dialog closes
    await expect(
      page.getByRole('heading', { name: 'Edit community-guidelines template' })
    ).not.toBeVisible();

    // Verify the data was updated
    await verifyCommunityGuidelinesTemplate(page, templateData);

    // Reload the page to ensure changes persist
    await page.reload();
    await verifyCommunityGuidelinesTemplate(page, templateData);
  });

  test.skip('1.3 Verify edit and cancel and confirm dialog (CLIENT GAP: Templates settings page on legacy GraphQL)', async ({ page }) => {
    const originalDescription = templateData.guidelines.description;
    templateData.guidelines.description =
      originalDescription + ' This edit will be discarded.';

    await page
      .getByRole('button', {
        name: `Preview: ${templateData.displayName}`,
        exact: true,
      })
      .click();
    await page.getByRole('button', { name: 'Edit template' }).click();

    await fillCommunityGuidelinesForm(page, templateData);

    // Cancel and discard the changes (Cancel triggers the "Discard changes?" dialog)
    await page.getByRole('button', { name: 'Cancel' }).click();
    await page.getByRole('button', { name: 'Yes, Close' }).click();

    // Restore expectations and verify the template was not modified
    templateData.guidelines.description = originalDescription;
    await verifyCommunityGuidelinesTemplate(page, templateData);
  });

  test('1.4 Use Community Guidelines Template', async ({ page }) => {
    // Navigate to the redesigned community settings page (no longer a sub-tab
    // of the space - it's reachable directly via /settings/community).
    await page.goto(
      `${baseUrl}/${baseScenario.space.nameId}/settings/community`
    );

    // Since client-web#10437 the Community tab is built from collapsible
    // SettingsSection cards. "Community Guidelines" starts collapsed and is
    // not even mounted until its `<h3><button>` trigger is clicked.
    await openSettingsSection(page, 'Community Guidelines');

    // The guidelines are previewed inline; editing (and the template actions)
    // moved into a SettingsEditorDialog opened by "Edit Guidelines".
    await page.getByRole('button', { name: 'Edit Guidelines' }).click();
    const editorDialog = page.getByRole('dialog', {
      name: 'Community Guidelines',
      exact: true,
    });
    await expect(editorDialog).toBeVisible();

    // Open the picker. If the block already had data (e.g. a previous run
    // applied a template), an alertdialog asks to confirm overwriting it.
    await editorDialog.getByRole('button', { name: 'Use a template' }).click();
    const replaceAlert = page.getByRole('alertdialog', {
      name: 'Replace the current guidelines?',
    });
    if (await replaceAlert.isVisible({ timeout: 500 }).catch(() => false)) {
      await replaceAlert.getByRole('button', { name: 'Replace' }).click();
    }

    // "Use a template" picker dialog - identical shape to the callout-template
    // picker: list of listitems, each with a "Use template" button.
    const pickerDialog = page.getByRole('dialog', { name: 'Use a template' });
    await expect(pickerDialog).toBeVisible();

    const item = pickerDialog
      .getByRole('listitem')
      .filter({ hasText: templateData.displayName });
    await expect(item).toBeVisible();
    await item.getByRole('button', { name: 'Use template', exact: true }).click();
    await expect(pickerDialog).not.toBeVisible();

    // The picker fills in the editor dialog. Verify the title input and the
    // rich-text body were populated from the template. Target the main title
    // field by its placeholder - the reference rows also expose a "Title"
    // textbox (placeholder "Reference title"), so the role+name match alone is
    // ambiguous once the template's references are applied.
    await expect(
      editorDialog.getByPlaceholder('Name your community guidelines')
    ).toHaveValue(templateData.guidelines.displayName);
    await expect(
      editorDialog.getByText(templateData.guidelines.description, { exact: true })
    ).toBeVisible();

    // Applying a template is itself the write (the picker runs the
    // select-template mutation and clears the dialog's local buffer), so the
    // dialog is not dirty and its Save stays disabled. Close it and read the
    // persisted guidelines back through the inline preview: title, body and
    // the reference links.
    await expect(editorDialog.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
    await editorDialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(editorDialog).not.toBeVisible();
    await expectAppliedGuidelines(page);
  });

  test.skip('1.5 Delete Community Guidelines Template (CLIENT GAP: Templates settings page on legacy GraphQL; PHOENIX GAP: no deleteTemplate)', async ({ page }) => {
    await deleteTemplateAndVerify(
      page,
      baseScenario.space.templateSetId,
      templateData.displayName,
      deleteControlName
    );

    // The guidelines 1.4 applied from this template are unaffected.
    await page.goto(
      `${baseUrl}/${baseScenario.space.nameId}/settings/community`
    );
    await openSettingsSection(page, 'Community Guidelines');
    await expectAppliedGuidelines(page);
  });
});
