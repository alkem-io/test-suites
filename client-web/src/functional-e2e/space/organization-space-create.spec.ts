// spec: space/space-crud.spec.md
// seed: client-web/src/functional-e2e/seed-minimal.spec.ts

import { expect } from '@playwright/test';
import { TestUser, TestUserManager } from '@alkemio/tests-lib';
import { readOrganization } from '@alkemio/tests-lib/domain/organizations';
import {
  OrganizationAccountPage,
  CreateSpaceDialog,
  SpacePage,
  SpaceSettingsPage,
} from './pages';
import { createAuthenticatedSessionFixture } from '../fixtures/authenticated-session.fixture';
import { deleteSpaceByNameId } from '../helpers/space-cleanup.helper';
import { must } from '../helpers/lib-actor.helper';
import {
  addOrganizationAssociate,
  createTestOrganization,
  grantHarnessPlanTo,
  OrganizationRole,
  orgRunSuffix,
  type TestOrganization,
} from '../helpers/organization.helper';
import { spaceTitle } from '../helpers/space-access.helper';
import {
  expectCreatedSpaceRecord,
  expectSpaceGone,
  expectTutorialCalloutsRendered,
  hostedSpaceCardLink,
} from './space-create.helpers';

// Create the authenticated fixture with a unique storage state name for this test suite
const { test, setupAuthentication, teardownAuthentication } =
  createAuthenticatedSessionFixture({
    storageStateName: 'my-feature-test.json',
    cleanupAfterTests: process.env.cleanupAfterTests === 'true',
  });

const baseUrl = process.env.ALKEMIO_BASE_URL || 'http://localhost:3400';
/** The run-owned organization whose Account tab the walks start from (`nameId` is its handle). */
let baseScenario: { organization: TestOrganization & { nameId: string } };
/** The account a Space created from the organization's settings must land on. */
let orgAccountId: string;

test.describe('CREATE Space Operations (Organization Account)', () => {
  // PHOENIX DEFECT (DEFECT-1): every case starts on /organization/<handle>/settings/account (OrganizationAccountPage),
  // and every organization page and settings tab shows "Oops! Looks like something went wrong: unavailable":
  // NativeOrganizationProfile selects `can.invite`, which Phoenix answers UNAVAILABLE for an organization (walked on
  // the local stack 2026-12-07 as an admin of a fresh organization, Phoenix 78226a9, client 60a2f211f).
  //
  // What is behind the defect (probed over the API, same day): organizations can be created now, and a new
  // organization gets its own account, but that account has no Space entitlement ("Hosted Spaces 0/0"):
  // `createSpace(account: <organization account>)` as the organization's admin answered ENTITLEMENT until a plan is
  // assigned. The set-up below therefore gives the account the harness plan. The set-up's calls are the ones the
  // other organization suites run today; the ten walks themselves have NOT been run on Phoenix (the Account tab
  // cannot be opened), and `expectCreatedSpaceRecord` / `expectSpaceGone` (space-create.helpers.ts) still read the
  // platform admin's own hosted Spaces, which must become the organization's when the walks are switched on.
  test.skip(true, 'PHOENIX DEFECT (DEFECT-1): organization pages show the error page — Organization.can.invite is answered UNAVAILABLE');

  test.beforeAll(async ({ browser }) => {
    // Server-side set-up can approach the default 30s hook budget;
    // give it headroom so a slow setup doesn't time out and cascade the file.
    test.setTimeout(60_000);
    await TestUserManager.ensure();
    const organization = await createTestOrganization({ displayName: `org-space-create ${orgRunSuffix()}` });
    baseScenario = { organization: { ...organization, nameId: organization.handle } };
    const orgAdmin = TestUserManager.users.organizationAdmin;
    await addOrganizationAssociate(
      organization.id,
      { id: orgAdmin.id, actor: TestUser.ORGANIZATION_ADMIN },
      [OrganizationRole.ADMIN]
    );
    orgAccountId = must(
      await readOrganization(organization.id, TestUser.GLOBAL_ADMIN),
      'readOrganization'
    ).node!.account!.id;
    await grantHarnessPlanTo(orgAccountId);
    await setupAuthentication(browser, orgAdmin.email);
  });
  test.afterAll(async () => {
    // Clean up authentication. PHOENIX GAP: the organization cannot be deleted while it hosts a Space; it stays.
    await teardownAuthentication();
  });
  test.beforeEach(async ({ page }) => {
    await page.goto(baseUrl);
  });

  /** nameID of the Space the running test created through the UI; cleared
   * once the test deleted it itself. */
  let createdSpaceNameId: string | undefined;

  // A walk that creates a Space and fails before its own UI deletion leaves
  // the Space behind; three such leaks exhaust the account's free allowance
  // and every later create shows "Capacity reached". Sweep through the API.
  test.afterEach(async () => {
    if (!createdSpaceNameId) return;
    const nameId = createdSpaceNameId;
    createdSpaceNameId = undefined;
    await deleteSpaceByNameId(nameId);
  });

  test('1.1 Create Space from Organization - Happy Path (Valid Data)', async ({
    page,
  }) => {
    const orgAccountPage = new OrganizationAccountPage(page, baseUrl);
    const createSpaceDialog = new CreateSpaceDialog(page);

    // 1. Navigate to Organization Account page using the created organization's nameId
    await orgAccountPage.goto(baseScenario.organization.nameId);

    // 2. Verify Hosted Spaces section is visible
    await orgAccountPage.verifyHostedSpacesVisible();

    // 3. Click the Add button next to Hosted Spaces to open Create Space dialog
    await orgAccountPage.openCreateSpaceDialog();

    // 4. Verify Create a new Space dialog appears
    await createSpaceDialog.waitForVisible();

    // 5. Fill in the required fields
    await createSpaceDialog.fillBasicInfo(
      'Test Space Alpha',
      'test-space-alpha',
      'A collaborative space for testing'
    );

    // Verify Create button is disabled before accepting terms
    await createSpaceDialog.verifyCreateButtonDisabled();

    // 6. Check the terms and agreements checkbox
    await createSpaceDialog.acceptTermsAndConditions();

    // 7. Verify Create button becomes enabled
    await createSpaceDialog.verifyCreateButtonEnabled();

    // Close dialog without creating (to not affect other tests)
    await createSpaceDialog.clickCancel();
    await createSpaceDialog.waitForHidden();
  });

  test('1.4 Create Space from Organization - With Tutorials Enabled', async ({
    page,
  }) => {
    const orgAccountPage = new OrganizationAccountPage(page, baseUrl);
    const createSpaceDialog = new CreateSpaceDialog(page);
    const spacePage = new SpacePage(page, baseUrl);
    const spaceSettingsPage = new SpaceSettingsPage(page);

    // Use short unique identifier to stay within 25 char URL limit
    const uniqueId = Date.now().toString().slice(-6);
    const spaceName = `Tutorial Space ${uniqueId}`;
    const spaceUrl = `tutor-${uniqueId}`;
    createdSpaceNameId = spaceUrl;

    // 1. Navigate to Organization Account
    await orgAccountPage.goto(baseScenario.organization.nameId);

    // 2. Open Create Space dialog
    await orgAccountPage.openCreateSpaceDialog();

    // Verify dialog appears
    await createSpaceDialog.waitForVisible();

    // 3. Fill in required fields
    await createSpaceDialog.fillTitle(spaceName);
    await createSpaceDialog.fillUrl(spaceUrl);

    // 4. Verify tutorials checkbox is initially unchecked
    await createSpaceDialog.verifyTutorialsUnchecked();

    // 5. Check the tutorials checkbox
    await createSpaceDialog.checkTutorials();
    await createSpaceDialog.verifyTutorialsChecked();

    // 6. Check terms
    await createSpaceDialog.acceptTermsAndConditions();

    // 7. Verify Create button is enabled and click it
    await createSpaceDialog.verifyCreateButtonEnabled();
    await createSpaceDialog.clickCreate();

    // 8. The new Space is open (CRD routes straight to it; a success dialog,
    // when shown, is dismissed).
    await page.waitForURL(new RegExp(`.*/${spaceUrl}.*`));
    await spacePage.waitForSpaceReady();
    await spacePage.dismissSuccessDialog();

    // 10. Verify tutorials are present on the Space page
    await spacePage.verifyTutorialsPresent(2);

    // 10a. The page shows exactly the typed name, and the server stored it:
    // an L0 on the ORGANIZATION's account (not the admin's own), whose
    // tutorial callouts (read back, not hard-coded) are the ones on the page.
    await expect(spaceTitle(page, spaceName)).toBeVisible();
    const spaceId = await expectCreatedSpaceRecord(spaceUrl, {
      displayName: spaceName,
      accountId: orgAccountId,
    });
    await expectTutorialCalloutsRendered(page, spaceId, 2);

    // 11. Cleanup: Navigate to Settings and delete the Space
    await spacePage.navigateToSettings();
    await spaceSettingsPage.deleteSpace();
    createdSpaceNameId = undefined;

    // 12. The delete took: gone on the server, and its About route no longer resolves.
    await expectSpaceGone(page, spaceUrl, {
      spaceId,
      accountId: orgAccountId,
    });
  });

  test('1.5 Create Space from Organization - Validation: Missing Required Fields (Title)', async ({
    page,
  }) => {
    const orgAccountPage = new OrganizationAccountPage(page, baseUrl);
    const createSpaceDialog = new CreateSpaceDialog(page);

    // Navigate to Organization Account
    await orgAccountPage.goto(baseScenario.organization.nameId);

    // Open Create Space dialog
    await orgAccountPage.openCreateSpaceDialog();

    // Verify dialog appears
    await createSpaceDialog.waitForVisible();

    // Leave Title empty, fill only URL
    await createSpaceDialog.fillUrl('test-space-no-title');

    // Check terms
    await createSpaceDialog.acceptTermsAndConditions();

    // Verify Create button is still disabled (Title is required)
    await createSpaceDialog.verifyCreateButtonDisabled();

    // Close dialog
    await createSpaceDialog.clickClose();
  });

  test('1.6 Create Space from Organization - Validation: URL Length Exceeded', async ({
    page,
  }) => {
    const orgAccountPage = new OrganizationAccountPage(page, baseUrl);
    const createSpaceDialog = new CreateSpaceDialog(page);

    // Navigate to Organization Account
    await orgAccountPage.goto(baseScenario.organization.nameId);

    // Open Create Space dialog
    await orgAccountPage.openCreateSpaceDialog();

    // Verify dialog appears
    await createSpaceDialog.waitForVisible();

    // Fill in Title (this will auto-generate a long URL)
    await createSpaceDialog.fillTitle(
      'This Is A Very Long Space Title That Exceeds Limit'
    );

    // Try to enter a URL longer than 25 characters
    await createSpaceDialog.fillUrl('this-url-is-way-too-long-for-validation');

    // CRD no longer renders an "N / 25" URL character-count indicator
    // (gap logged); the URL-length rule is enforced by keeping the Create
    // button disabled. Check terms, then assert that gating.
    await createSpaceDialog.acceptTermsAndConditions();

    // Verify Create button remains disabled due to URL length validation
    await createSpaceDialog.verifyCreateButtonDisabled();

    // Close dialog
    await createSpaceDialog.clickClose();
  });

  test('1.8 Create Space from Organization - Validation: Terms Not Accepted', async ({
    page,
  }) => {
    const orgAccountPage = new OrganizationAccountPage(page, baseUrl);
    const createSpaceDialog = new CreateSpaceDialog(page);

    // Navigate to Organization Account
    await orgAccountPage.goto(baseScenario.organization.nameId);

    // Open Create Space dialog
    await orgAccountPage.openCreateSpaceDialog();

    // Verify dialog appears
    await createSpaceDialog.waitForVisible();

    // Fill in required fields
    await createSpaceDialog.fillTitle('Test Space');
    await createSpaceDialog.fillUrl('test-space');

    // Verify terms checkbox is unchecked
    await createSpaceDialog.verifyTermsUnchecked();

    // Verify Create button remains disabled
    await createSpaceDialog.verifyCreateButtonDisabled();

    // Close dialog
    await createSpaceDialog.clickClose();
  });

  test('1.10 Create Space from Organization - Dialog Form Elements Verification', async ({
    page,
  }) => {
    const orgAccountPage = new OrganizationAccountPage(page, baseUrl);
    const createSpaceDialog = new CreateSpaceDialog(page);

    // Navigate to Organization Account
    await orgAccountPage.goto(baseScenario.organization.nameId);

    // Open Create Space dialog
    await orgAccountPage.openCreateSpaceDialog();

    // Verify dialog appears with correct title
    await createSpaceDialog.waitForVisible();

    // Verify all form elements are present
    await createSpaceDialog.verifyAllFormElementsPresent();

    // Close dialog
    await createSpaceDialog.clickClose();
  });

  test('1.11 Create Space from Organization - URL Auto-generation from Title', async ({
    page,
  }) => {
    const orgAccountPage = new OrganizationAccountPage(page, baseUrl);
    const createSpaceDialog = new CreateSpaceDialog(page);

    // Navigate to Organization Account
    await orgAccountPage.goto(baseScenario.organization.nameId);

    // Open Create Space dialog
    await orgAccountPage.openCreateSpaceDialog();

    // Verify dialog appears
    await createSpaceDialog.waitForVisible();

    // Fill in Title
    await createSpaceDialog.fillTitle('My New Space');

    // Verify URL is auto-generated (lowercase, no spaces)
    await createSpaceDialog.verifyUrlAutoGenerated(/mynewspace/i);

    // Close dialog
    await createSpaceDialog.clickClose();
  });

  test('1.12 Create Space from Organization - Cancel Closes Dialog Without Changes', async ({
    page,
  }) => {
    const orgAccountPage = new OrganizationAccountPage(page, baseUrl);
    const createSpaceDialog = new CreateSpaceDialog(page);

    // Navigate to Organization Account
    await orgAccountPage.goto(baseScenario.organization.nameId);

    // Verify Hosted Spaces section is visible
    await orgAccountPage.verifyHostedSpacesVisible();

    // Open Create Space dialog
    await orgAccountPage.openCreateSpaceDialog();

    // Verify dialog appears
    await createSpaceDialog.waitForVisible();

    // Fill in some data
    await createSpaceDialog.fillTitle('Cancelled Space');

    // Click Cancel
    await createSpaceDialog.clickCancel();

    // Verify dialog is closed
    await createSpaceDialog.waitForHidden();

    // Verify we're still on the Organization Account page
    await orgAccountPage.verifyHostedSpacesVisible();
  });

  test('1.13 Create Space from Organization - Close Button Closes Dialog', async ({
    page,
  }) => {
    const orgAccountPage = new OrganizationAccountPage(page, baseUrl);
    const createSpaceDialog = new CreateSpaceDialog(page);

    // Navigate to Organization Account
    await orgAccountPage.goto(baseScenario.organization.nameId);

    // Open Create Space dialog
    await orgAccountPage.openCreateSpaceDialog();

    // Verify dialog appears
    await createSpaceDialog.waitForVisible();

    // Fill in some data
    await createSpaceDialog.fillTitle('To Be Closed');

    // Click Close button (X)
    await createSpaceDialog.clickClose();

    // Verify dialog is closed
    await createSpaceDialog.waitForHidden();
  });

  test('1.14 Create Space from Organization - Successfully Creates New Space', async ({
    page,
  }) => {
    const orgAccountPage = new OrganizationAccountPage(page, baseUrl);
    const createSpaceDialog = new CreateSpaceDialog(page);
    const spacePage = new SpacePage(page, baseUrl);
    const spaceSettingsPage = new SpaceSettingsPage(page);

    // Use short unique identifier to stay within 25 char URL limit
    const uniqueId = Date.now().toString().slice(-6);
    const spaceName = `Test Space ${uniqueId}`;
    const spaceUrl = `test-${uniqueId}`;
    createdSpaceNameId = spaceUrl;

    // Navigate to Organization Account
    await orgAccountPage.goto(baseScenario.organization.nameId);

    // Verify Hosted Spaces section is visible
    await orgAccountPage.verifyHostedSpacesVisible();

    // Open Create Space dialog
    await orgAccountPage.openCreateSpaceDialog();

    // Verify dialog appears
    await createSpaceDialog.waitForVisible();

    // Create Space with all required info
    await createSpaceDialog.createSpace(spaceName, spaceUrl, {
      tagline: 'E2E test space for automated testing',
    });

    // Wait for create dialog to close
    await createSpaceDialog.waitForHidden();

    // Verify redirect to the new Space page
    await page.waitForURL(new RegExp(`.*/${spaceUrl}.*`));

    // Verify success dialog and dismiss it
    await spacePage.waitForSpaceReady();
    await spacePage.dismissSuccessDialog();

    // Verify Space was created - check Space title is visible
    await spacePage.verifySpaceTitle(spaceName);
    await expect(spaceTitle(page, spaceName)).toBeVisible();

    // The server stored exactly what was typed (name AND tagline), as an L0
    // on the organization's account.
    const spaceId = await expectCreatedSpaceRecord(spaceUrl, {
      displayName: spaceName,
      accountId: orgAccountId,
      tagline: 'E2E test space for automated testing',
    });

    // The organization's Account › Hosted Spaces lists it, linking to its URL.
    await orgAccountPage.goto(baseScenario.organization.nameId);
    await orgAccountPage.verifyHostedSpacesVisible();
    await expect(await hostedSpaceCardLink(page, spaceName)).toHaveAttribute(
      'href',
      new RegExp(`/${spaceUrl}$`)
    );

    // Cleanup: Delete the created Space
    await spacePage.goto(spaceUrl);
    await spacePage.navigateToSettings();
    await spaceSettingsPage.deleteSpace();
    createdSpaceNameId = undefined;

    // The delete took: gone on the server, and its About route no longer resolves.
    await expectSpaceGone(page, spaceUrl, {
      spaceId,
      accountId: orgAccountId,
    });
  });
});
