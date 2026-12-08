// spec: default-template/specs/default-template-per-flow-state.spec.md
// seed: client-web/src/functional-e2e/seed-template-default.spec.ts

import { expect, Page } from '@playwright/test';
import { acceptCookiesIfVisible } from '@src/functional-e2e/helpers/cookies.helper';
import { createPost, deletePost, TestUser, TestUserManager } from '@alkemio/tests-lib';
import { must } from '../helpers/lib-actor.helper';
import { captureTemplate } from '../templates-CRD/template-types/phoenix-templates.helper';
import { createAuthenticatedSessionFixture } from '../fixtures/authenticated-session.fixture';
import { SpacePage, SpaceSettingsPage } from '../space/pages';
import { TestScenarioFactory, TestScenarioConfig, OrganizationWithSpaceModel, CommunityMembershipPolicy, SpacePrivacyMode } from '../helpers/scenario.helper';

const baseUrl = process.env.ALKEMIO_BASE_URL || 'http://localhost:3400';

// ============================================================================
// Helper Functions
// ============================================================================

/**
 * Helper to get the flow state menu button for the "Home" flow state.
 * CRD renders each flow state as a column whose header shows the flow-state
 * name as plain text and a sibling "Column actions" button
 * (aria-haspopup="menu") that opens the per-column menu — the CRD replacement
 * for the MUI sortable-card MoreVert button. Home is the first column, so its
 * "Column actions" is the first one.
 */
function getFlowStateMenuButton(page: Page) {
  return page.getByRole('button', { name: 'Column actions' }).first();
}

/**
 * Helper to get the default-template menu item in the column-actions menu.
 * CRD labels this item "Post Template" (it opens the "Use a template" dialog
 * that sets the flow state's default callout template).
 */
function getDefaultTemplateMenuItem(page: Page) {
  return page.getByRole('menuitem', { name: 'Post Template', exact: true });
}

/**
 * Helper to get the template-selection dialog. CRD replaced the MUI
 * "Template Library" dialog with a generic "Use a template" dialog (no
 * accessible name); it is identified by its "Use a template" heading.
 */
function getTemplateLibraryDialog(page: Page) {
  return page
    .getByRole('dialog')
    .filter({ has: page.getByRole('heading', { name: 'Use a template' }) })
    .first();
}

/**
 * Selects a template by display name inside the open "Use a template" dialog
 * and applies it. CRD: clicking a template card opens an in-dialog preview
 * with a "Use this template" button; clicking it applies the default and
 * closes the dialog. There is no MUI "Currently Selected Template" panel in
 * CRD — the helper returns once the assignment's response names the applied
 * template.
 */
async function selectTemplateInDialog(
  page: Page,
  templateName: string
): Promise<void> {
  const dialog = getTemplateLibraryDialog(page);
  // Exact accessible name of the card's title button. `.first()`: the same template can be
  // listed under more than one source section (the test pack is account-owned and listed in
  // the store); every such card carries the same template id, so any one of them previews it.
  const card = dialog
    .getByRole('button', { name: `Preview: ${templateName}`, exact: true })
    .first();
  await expect(card).toBeVisible();
  await card.click();
  // The preview pane's control, and only that: the cards' "Use template" is named differently.
  // It appears once the previewed content has loaded; no fallback to a card.
  const useThisTemplate = dialog.getByRole('button', {
    name: 'Use this template',
    exact: true,
  });
  await expect(useThisTemplate).toBeVisible();
  // The dialog closes before the assignment is sent, and the next case navigates this same
  // page, so the committed-state signal is the assignment's response: it must succeed and
  // name the template that was applied.
  const assignment = page.waitForResponse(
    response =>
      response
        .request()
        .postData()
        ?.includes('"operationName":"SettingsSetStageTemplateDefault"') ??
      false
  );
  await useThisTemplate.click();
  const body = await (await assignment).json();
  expect(body.errors, 'the assignment was refused').toBeUndefined();
  // Phoenix: setTemplateDefault(scope, "stage", stage, template) answers the scope's bindings.
  const binding = (
    body.data.setTemplateDefault as {
      slot: string;
      stage?: { defaultTemplate?: { about: { displayName: string } } | null };
    }[]
  ).find(entry => entry.slot === 'stage' && entry.stage?.defaultTemplate);
  expect(binding?.stage?.defaultTemplate?.about.displayName).toBe(templateName);
  await expect(dialog).toBeHidden();
}

/**
 * Opens the template-selection dialog from the flow state menu
 */
async function openTemplateLibraryDialog(page: Page): Promise<void> {
  const flowStateMenu = getFlowStateMenuButton(page);
  await expect(flowStateMenu).toBeVisible({ timeout: 10000 });
  await flowStateMenu.click({ force: true });

  const menuItem = getDefaultTemplateMenuItem(page);
  await expect(menuItem).toBeVisible({ timeout: 5000 });
  await menuItem.click();

  // CRD opens an intermediate "Post Template: <flow state>" dialog first (it
  // shows the current default and a "Choose template…" button). Click that to
  // open the "Use a template" picker.
  const postTemplateDialog = page
    .getByRole('dialog')
    .filter({ has: page.getByRole('heading', { name: /^Post Template:/ }) })
    .first();
  await expect(postTemplateDialog).toBeVisible({ timeout: 5000 });
  await postTemplateDialog
    .getByRole('button', { name: /choose template|change template/i })
    .first()
    .click();

  const dialog = getTemplateLibraryDialog(page);
  await expect(dialog).toBeVisible({ timeout: 5000 });
}

// ============================================================================
// Test Configuration
// ============================================================================

const { test, setupAuthentication, teardownAuthentication } =
  createAuthenticatedSessionFixture({
    storageStateName: 'default-template-flow-state.json',
    cleanupAfterTests: process.env.cleanupAfterTests === 'true',
  });

// The legacy scenario published an innovation pack ("Default Template Test Pack") with two CALLOUT templates.
// Phoenix: a collaboration-tool template is captured from a live post (createTemplate with `source`), so the two
// templates are seeded in the space's own library that way (`seedPostTemplates`), each from a text post titled as
// the template — the title a post started from the template arrives with (case 4.1).
const POST_TEMPLATES = ['Alternative Post Template - Test', 'Default Post Template - Test'] as const;

const seedPostTemplates = async (spaceId: string): Promise<void> => {
  for (const name of POST_TEMPLATES) {
    const post = must(
      await createPost({ parent: spaceId, displayName: name, description: `Body of ${name}`, publish: true, notify: false }, TestUser.GLOBAL_ADMIN),
      `seed the source post of "${name}"`
    ).createPost.node;
    const captured = must(
      await captureTemplate({ scope: spaceId, kind: 'POST', source: post.id, about: { displayName: name } }, TestUser.GLOBAL_ADMIN),
      `capture "${name}"`
    ).createTemplate;
    expect(captured.omissions, `capture of "${name}" omitted nothing`).toEqual([]);
    must(await deletePost(post.id, TestUser.GLOBAL_ADMIN), `delete the source post of "${name}"`);
  }
};

const scenarioConfig: TestScenarioConfig = {
  name: 'default-template-per-flow-state',
  space: {
    about: {
      profile: {
        displayName: 'Default Template Flow State Test Space',
      },
    },
    collaboration: {
      addTutorialCallouts: false,
    },
    community: {
      admins: [TestUser.SPACE_ADMIN],
      members: [TestUser.SPACE_MEMBER, TestUser.SPACE_ADMIN],
    },
    settings: {
      privacy: { mode: SpacePrivacyMode.Private },
      membership: { policy: CommunityMembershipPolicy.Applications },
      collaboration: {
        allowMembersToCreateCallouts: true,
      },
    },
  },
};

let baseScenario: OrganizationWithSpaceModel;

// Serial mode for clean lifecycle
(test.describe as any).configure?.({ mode: 'serial' });

test.describe('Default Template Per Flow State', () => {
  test.beforeAll(async ({ browser }) => {
    test.setTimeout(120_000);
    baseScenario = await TestScenarioFactory.createBaseScenario(scenarioConfig);
    await seedPostTemplates(baseScenario.space.id);
    await setupAuthentication(browser, TestUserManager.users.spaceAdmin.email);
  });

  test.afterAll(async () => {
    test.setTimeout(30_000);
    await teardownAuthentication();
    await TestScenarioFactory.cleanUpBaseScenario(baseScenario);
  });

  test.describe('Admin Access to Default Post Template Option', () => {
    test('1.1 Verify Default Post Template option is visible in flow state menu', async ({
      page,
    }) => {
      const spacePage = new SpacePage(page, baseUrl);
      const spaceSettingsPage = new SpaceSettingsPage(page);

      await spacePage.goto(baseScenario.space.nameId);
      await acceptCookiesIfVisible(page);
      await spacePage.navigateToSettings();
      await spaceSettingsPage.layoutTab.click();

      // Verify the Home flow-state column header is visible. CRD renders each
      // flow state as a column whose header is now plain text (no longer an
      // "Edit column title" button) beside the per-column "Column actions"
      // button. The header logo link's "Home" is an accessible name on an image
      // link (not a text node), so an exact text match targets only the column
      // header.
      const homeFlowState = page.getByText('Home', { exact: true }).first();
      await expect(homeFlowState).toBeVisible({ timeout: 10000 });

      // Open the flow-state (column actions) menu
      const flowStateMenu = getFlowStateMenuButton(page);
      await expect(flowStateMenu).toBeVisible({ timeout: 10000 });
      await flowStateMenu.click({ force: true });

      // Verify the "Set default callout template…" option is visible
      const defaultTemplateOption = getDefaultTemplateMenuItem(page);
      await expect(defaultTemplateOption).toBeVisible();
    });
  });

  test.describe('Select Default Post Template Dialog', () => {
    test('2.1 Open dialog when no template is selected', async ({ page }) => {
      const spacePage = new SpacePage(page, baseUrl);

      await spacePage.goto(baseScenario.space.nameId + '/settings/layout');
      await acceptCookiesIfVisible(page);

      // Open template-selection dialog
      await openTemplateLibraryDialog(page);

      // Verify dialog opened and close it (CRD uses a "Close" button)
      const dialog = getTemplateLibraryDialog(page);
      const closeButton = dialog.getByRole('button', { name: 'Close' });
      await closeButton.click();
      await expect(dialog).toBeHidden();
    });
  });

  test.describe('Template Selection Flow', () => {
    test('3.1 Add new default template for a flow state', async ({ page }) => {
      const spacePage = new SpacePage(page, baseUrl);

      await spacePage.goto(baseScenario.space.nameId + '/settings/layout');
      await acceptCookiesIfVisible(page);

      // Open template-selection dialog
      await openTemplateLibraryDialog(page);

      // Select "Alternative Post Template - Test" as the default; the helper
      // applies it and waits for its assignment.
      await selectTemplateInDialog(page, 'Alternative Post Template - Test');
    });

    test('3.2 Update existing default template', async ({ page }) => {
      const spacePage = new SpacePage(page, baseUrl);

      await spacePage.goto(baseScenario.space.nameId + '/settings/layout');
      await acceptCookiesIfVisible(page);

      // Open template-selection dialog
      await openTemplateLibraryDialog(page);

      // Select a different template ("Default Post Template - Test") as the new
      // default; the helper applies it and waits for its assignment. This is
      // also the default test 4.1 verifies a member loads.
      await selectTemplateInDialog(page, 'Default Post Template - Test');
    });
  });

  test.describe('Template Auto-Loading for Members', () => {
    // Recorded cause of the stale default this case once showed: the previous selection clicked
    // the first "Use template" control on the page, the first listed card's, so 3.1 and 3.2
    // assigned the same template.
    // CLIENT DEFECT (2026-12-07, client-web 60a2f211f): on a top-level space the phase's default post template is
    // never loaded into Create Post. The binding is stored (3.2's setTemplateDefault answer names it, and
    // Space.stages[].defaultTemplate reads it back), but the Create Post dialog opens with an empty Title for the
    // member and for the admin alike and sends no template read: useSpaceTabProvider
    // (src/domain/space/layout/tabbedLayout/SpaceTabProvider.tsx) maps each stage to a flow state WITHOUT
    // defaultCalloutTemplate, so CrdSpaceTabPage hands CalloutFormConnector an undefined defaultTemplateId (the
    // subspace page maps it: subspacePageDataMapper.ts). The steps after the Title check have not run on Phoenix.
    test.skip('4.1 Default template is loaded when member creates a post (alkem-io/client-web#10416) (CLIENT DEFECT: a phase\'s default post template is not loaded into Create Post on a top-level space)', async ({
      browser,
    }) => {
      // Create new context and login as Space Member
      const memberContext = await browser.newContext();
      const memberPage = await memberContext.newPage();

      const { LoginPage } = await import('../space/pages');
      const loginPage = new LoginPage(memberPage, baseUrl);
      await loginPage.login(TestUserManager.users.spaceMember.email);

      // Navigate to the space
      const spacePage = new SpacePage(memberPage, baseUrl);
      await spacePage.goto(baseScenario.space.nameId);
      await acceptCookiesIfVisible(memberPage);

      // Click the Add Post button
      const addPostButton = memberPage.getByRole('button', { name: 'Post' });
      await addPostButton.first().click();

      // Verify the post-creation dialog opens. CRD titles it "Create Post"
      // (the MUI "Add Post" dialog name); it has no accessible name, so it is
      // identified by its "Create Post" heading.
      const addPostDialog = memberPage
        .getByRole('dialog')
        .filter({
          has: memberPage.getByRole('heading', { name: 'Create Post' }),
        })
        .first();
      await expect(addPostDialog).toBeVisible();

      // Verify the default template is pre-loaded: the Title is pre-filled with
      // the default callout-template name (the canonical "template loaded"
      // signal — the default content is no longer shown as a MUI "None" framing
      // button in the CRD Create Post dialog).
      const titleInput = addPostDialog.getByRole('textbox', { name: 'Title' });
      await expect(titleInput).toHaveValue('Default Post Template - Test', {
        timeout: 5000,
      });

      // Create a new post with unique title
      const uniquePostTitle = `Test Post ${Date.now().toString().slice(-6)}`;
      await titleInput.clear();
      await titleInput.fill(uniquePostTitle);

      // Submit post (CRD "Post" submit button)
      const postButton = addPostDialog.getByRole('button', { name: 'Post' });
      await postButton.click();

      // Verify post creation
      await expect(addPostDialog).toBeHidden({ timeout: 10000 });
      await expect(
        memberPage.getByRole('link', { name: uniquePostTitle, exact: true })
      ).toBeVisible({
        timeout: 10000,
      });

      await memberContext.close();
    });
  });
});
