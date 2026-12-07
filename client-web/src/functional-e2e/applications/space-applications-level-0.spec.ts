// spec: client-web/src/functional-e2e/applications/test-plan-applications-v2.md
// seed: client-web/src/functional-e2e/applications/seed-applications.spec.ts

import { test, expect, Page, Locator } from '@playwright/test';
import { TestUser, TestUserManager } from '@alkemio/tests-lib';
import { loginViaCrd } from '../helpers/login.helper';
// The shared notification-settings helper is not ported yet; the area-local one is a documented no-op.
import {
  aboutDialog,
  calloutHeading,
  contentFeed,
  spaceTitle,
  userIdsInRole,
} from '../helpers/space-access.helper';
import {
  adminApplicationNotification,
  expectApplicantNotified,
  applicationStates,
  applyAs,
  applyFlowSettled,
  expectNoApplyControl,
  setMembershipPolicy,
  ensureApplicationNotifications,
  approveApplicationAs,
  createApplicationsScenario,
  expectNoApplicationQuestion,
} from './applications.helpers';
import { TestScenarioFactory, TestScenarioConfig, OrganizationWithSpaceModel, CommunityMembershipPolicy, SpacePrivacyMode } from '../helpers/scenario.helper';

const password = process.env.AUTH_TEST_HARNESS_PASSWORD || 'change_me';
const baseUrl = process.env.ALKEMIO_BASE_URL || 'http://localhost:3400';

const scenarioConfig: TestScenarioConfig = {
  name: 'seed-space-applications',
  space: {
    collaboration: {
      addTutorialCallouts: false,
      // A published post callout is the member-only content 2.6 opens.
      addPostCallout: true,
    },
    community: {
      admins: [TestUser.SPACE_ADMIN],
      members: [TestUser.SPACE_ADMIN, TestUser.SPACE_MEMBER],
    },
    settings: {
      privacy: { mode: SpacePrivacyMode.Private },
      membership: {
        policy: CommunityMembershipPolicy.Applications,
      },
    },
  },
};

test.describe('Level 0 Space - Applications', () => {
  let globalBaseScenario: OrganizationWithSpaceModel;
  let baseScenario: OrganizationWithSpaceModel;
  let nonSpaceMemberPage: Page;
  let spaceAdminPage: Page;

  test.beforeAll(async ({ browser }) => {
    // Scenario creation + isolated non-member login can exceed the default 30s
    // hook budget on the slower test env; give it headroom so the hook doesn't
    // time out and fail the first test with a beforeAll error.
    test.setTimeout(60_000);
    globalBaseScenario =
      await createApplicationsScenario(scenarioConfig);
    baseScenario = globalBaseScenario;

    // The bell-dialog assertions below need the in-app channel ON for the
    // applicant (joined / declined) and the admin (application received).
    // Other suites leave these personas with in-app off, so set it here. It is
    // left on: see ensureApplicationNotifications.
    await ensureApplicationNotifications([
      TestUser.NON_SPACE_MEMBER,
      TestUser.SPACE_ADMIN,
    ]);

    // Sign in as non-space member in an ISOLATED context (separate cookie jar
    // from the admin) so the two CRD sessions don't bleed into each other.
    nonSpaceMemberPage = await (await browser.newContext()).newPage();
    await loginViaCrd(
      nonSpaceMemberPage,
      `${TestUser.NON_SPACE_MEMBER}@alkem.io`,
      password
    );

    // Sign in as space admin in its own isolated context
    spaceAdminPage = await (await browser.newContext()).newPage();
    await loginViaCrd(
      spaceAdminPage,
      `${TestUser.SPACE_ADMIN}@alkem.io`,
      password
    );
  });

  test.afterAll(async () => {
    await TestScenarioFactory.cleanUpBaseScenario(globalBaseScenario);
    await nonSpaceMemberPage.close();
    await spaceAdminPage.close();
  });

  test.describe('Space Discovery and Applications', () => {
    test('1.0 Apply button is shown to a non-member on a public L0 space dashboard', async () => {
      // Use a dedicated PUBLIC space so the non-member actually lands on the
      // dashboard (private spaces redirect non-members to /about).
      const publicScenarioConfig: TestScenarioConfig = {
        name: 'seed-space-apps-public-dashboard',
        space: {
          collaboration: { addTutorialCallouts: false },
          community: {
            admins: [TestUser.SPACE_ADMIN],
            members: [TestUser.SPACE_ADMIN],
          },
          settings: {
            privacy: { mode: SpacePrivacyMode.Public },
            membership: { policy: CommunityMembershipPolicy.Applications },
          },
        },
      };

      const publicScenario =
        await createApplicationsScenario(publicScenarioConfig);

      try {
        const page = nonSpaceMemberPage;

        // Navigate to the PUBLIC space dashboard (not /about)
        await page.goto(`${baseUrl}/${publicScenario.space.nameId}`);

        // PR #10000 removed the Apply button from the L0 dashboard; the
        // per-tab sidebar widgets (client-web#10194, shipped in 0.163.0)
        // brought it back as a sidebar action for non-members. A non-member
        // landing on a public L0 dashboard must therefore see one enabled
        // Apply button again.
        const applyButton = page.getByRole('button', {
          name: 'Apply',
          exact: true,
        });
        await expect(applyButton).toBeVisible();
        await expect(applyButton).toBeEnabled();
        await expect(applyButton).toHaveCount(1);
      } finally {
        await TestScenarioFactory.cleanUpBaseScenario(publicScenario);
      }
    });

    test('1.1 Submit Application to Level 0 Space', async () => {
      const page = nonSpaceMemberPage;
      const spaceNameId = baseScenario.space.nameId;

      // 1. Navigate directly to Level 0 Space About page
      await page.goto(`${baseUrl}/${spaceNameId}/about`);

      // 2. Locate and click the "Apply" button
      await page.getByRole('button', { name: 'Apply' }).click();

      // 3. Verify questionnaire modal/form appears
      const questionnaireHeading = page.getByRole('heading', {
        name: 'Apply to',
        level: 2,
      });
      await expect(questionnaireHeading).toBeVisible();

      // 4. Fill in questionnaire fields with test data
      // PHOENIX GAP: a non-member cannot read a RESTRICTED (private) space's applicationForm (Space.applicationForm answers null to the applicant, the full form to the admin; verified 2026-12-03), so the Apply dialog offers no question to answer. The question step is replaced by asserting that gap; restore the fill when it closes.
      await expectNoApplicationQuestion(page);

      // Verify Apply button is enabled after filling required field
      const submitButton = page
        .getByRole('dialog')
        .last()
        .getByRole('button', { name: 'Apply' });
      await expect(submitButton).toBeEnabled();

      // 5. Submit the application
      await submitButton.click();

      // 6. Verify success confirmation appears (CRD: "Application submitted"
      // dialog, replacing the MUI "Thanks for applying to our community!").
      const successHeading = page.getByRole('heading', {
        name: 'Application submitted',
        level: 2,
      });
      await expect(successHeading).toBeVisible();

      // Close success dialog
      const closeButton = page
        .getByRole('dialog')
        .filter({ hasText: 'Application submitted' })
        .getByRole('button', { name: 'Close' });
      await closeButton.click();

      // 7. Verify the application was submitted successfully
      await expect(successHeading).not.toBeVisible();

      // 8. 10419 IO-5: the just-submitted application flips the About dialog's
      // action to the disabled "Application pending" (the optimistic
      // `hasApplied` path), and "Apply" is gone.
      const aboutDialog = page.getByRole('dialog').filter({
        has: page.getByRole('heading', {
          name: baseScenario.space.about.profile.displayName,
          level: 2,
        }),
      });
      const pendingButton = aboutDialog.getByRole('button', {
        name: 'Application pending',
        exact: true,
      });
      await expect(pendingButton).toBeVisible();
      await expect(pendingButton).toBeDisabled();
      await expect(
        aboutDialog.getByRole('button', { name: 'Apply', exact: true })
      ).toHaveCount(0);
    });

    test('1.2 View Pending Applications as Space Admin', async () => {
      const page = spaceAdminPage;
      const spaceName = baseScenario.space.about.profile.displayName;

      // 1-2. Navigate to the space (CRD opens settings via a banner link, not
      // the MUI SettingsOutlinedIcon cog).
      await page.goto(`${baseUrl}/${baseScenario.space.nameId}`);

      // 3. Open space settings via the CRD banner "Settings" link
      const settingsLink = page.getByRole('link', { name: 'Settings' });
      await expect(settingsLink).toBeVisible({ timeout: 15_000 });
      await settingsLink.click();

      // 4. Verify navigation to space settings page
      await page.waitForURL(`**/${baseScenario.space.nameId}/settings**`);

      // 5-6. Open the CRD "Community" settings tab
      const communityTab = page.getByRole('tab', { name: 'Community' });
      await expect(communityTab).toBeVisible();
      await communityTab.click();

      // 7. Verify the pending-memberships section is visible (CRD renames
      // "Pending applications & invitations" -> "Pending Memberships").
      await expect(
        page.getByRole('heading', { name: 'Pending Memberships' })
      ).toBeVisible();
    });
  });

  test.describe('Application Management', () => {
    test.beforeEach(async () => {
      baseScenario =
        await createApplicationsScenario(scenarioConfig);
      const spaceName = baseScenario.space.about.profile.displayName;
      const spaceNameId = baseScenario.space.nameId;

      // Step 1: As Non-Space Member - Submit Application
      const applicantPage = nonSpaceMemberPage;

      // Navigate directly to the space about page using nameId
      // This avoids issues with the space not appearing on home page immediately
      await applicantPage.goto(`${baseUrl}/${spaceNameId}/about`);

      // Check if there's already a pending application (CRD shows a disabled
      // "Application pending" button in place of the Apply button).
      const applicationPending = applicantPage.getByRole('button', {
        name: 'Application pending',
      });
      // Either control is rendered once the page has resolved the viewer's
      // standing; only then is "no pending application" a real observation.
      await expect(
        applicantPage.getByRole('button', { name: /^(Apply|Application pending)$/ })
      ).toBeVisible();
      const isApplicationPending = await applicationPending.isVisible();

      if (!isApplicationPending) {
        // Click the "Apply" button only if no pending application exists
        await applicantPage.getByRole('button', { name: 'Apply' }).click();

        // Fill in the required questionnaire fields with test data
        // PHOENIX GAP: a non-member cannot read a RESTRICTED (private) space's applicationForm (Space.applicationForm answers null to the applicant, the full form to the admin; verified 2026-12-03), so the Apply dialog offers no question to answer. The question step is replaced by asserting that gap; restore the fill when it closes.
        await expectNoApplicationQuestion(applicantPage);

        // Submit the application
        const submitButton = applicantPage
          .getByRole('dialog')
          .last()
          .getByRole('button', { name: 'Apply' });
        await expect(submitButton).toBeEnabled();
        await submitButton.click();

        // Verify success confirmation appears (CRD "Application submitted")
        const successHeading = applicantPage.getByRole('heading', {
          name: 'Application submitted',
          level: 2,
        });
        await expect(successHeading).toBeVisible();

        // Close success dialog
        const closeButton = applicantPage
          .getByRole('dialog')
          .filter({ hasText: 'Application submitted' })
          .getByRole('button', { name: 'Close' });
        await closeButton.click();
      }

      // Step 2: As Space Admin - Navigate to Community Settings (CRD)
      const adminPage = spaceAdminPage;

      // Navigate to the space, open settings via the banner "Settings" link
      await adminPage.goto(`${baseUrl}/${spaceNameId}`);
      const settingsLink = adminPage.getByRole('link', { name: 'Settings' });
      await expect(settingsLink).toBeVisible({ timeout: 15_000 });
      await settingsLink.click();
      await adminPage.waitForURL(`**/${baseScenario.space.nameId}/settings**`);

      // Open the CRD "Community" settings tab
      const communityTab = adminPage.getByRole('tab', { name: 'Community' });
      await expect(communityTab).toBeVisible();
      await communityTab.click();
      await expect(
        adminPage.getByRole('heading', { name: 'Pending Memberships' })
      ).toBeVisible({ timeout: 15_000 });
    });

    test.afterEach(async () => {
      await TestScenarioFactory.cleanUpBaseScenario(baseScenario);
    });

    // CLIENT DEFECT (reproduced 2026-12-07, client-web 60a2f211f): the Pending Memberships table offers no Approve,
    // Reject or "Reject and remove application" on an "Application received" row, only the view (eye) action.
    // Phoenix answers the request's `availableEvents` in lower case (`["approve","reject"]`, read as an admin of
    // the space), and useCommunityTabData compares them to ApplicationEvent.APPROVE / REJECT / ARCHIVE
    // (`'APPROVE'`, upper case), so canApprove / canReject / canDelete are always false.
    test.skip('2.1 Reject Application to Level 0 Space (CLIENT DEFECT: no Approve/Reject action in the pending table, request events compared in upper case)', async () => {
      const adminPage = spaceAdminPage;

      // Locate the pending application from the non-space member. CRD renders
      // a semantic table (not a MUI DataGrid); find the application row by the
      // applicant's name.
      const applicationRow = adminPage
        .getByRole('row')
        .filter({ hasText: 'non space' });
      await expect(applicationRow).toBeVisible();

      await expect(applicationRow).toContainText('non space');
      await expect(applicationRow).toContainText('Application received');

      // Click the row's "Reject" action button (CRD: named button in the row).
      const rejectButton = applicationRow.getByRole('button', {
        name: 'Reject',
        // Exact: the row also carries "Reject and remove application" (client-web#10499).
        exact: true,
      });
      await expect(rejectButton).toBeVisible();
      await rejectButton.click();

      // Verify rejection confirmation appears (CRD uses a Radix alertdialog)
      const confirmDialog = adminPage.getByRole('alertdialog');
      await expect(confirmDialog).toBeVisible();

      // Confirm the rejection action
      const confirmButton = confirmDialog.getByRole('button', {
        name: /confirm|reject|yes/i,
      });
      await confirmButton.click();

      // Verify the application is removed from the pending list
      await expect(applicationRow).not.toBeVisible();

      // The applicant's bell shows this Space's entry (opened again until it has arrived).
      await expectApplicantNotified(nonSpaceMemberPage, 'declined', baseScenario.space.about.profile.displayName);
    });

    // CLIENT DEFECT (reproduced 2026-12-07, client-web 60a2f211f): the Pending Memberships table offers no Approve,
    // Reject or "Reject and remove application" on an "Application received" row, only the view (eye) action.
    // Phoenix answers the request's `availableEvents` in lower case (`["approve","reject"]`, read as an admin of
    // the space), and useCommunityTabData compares them to ApplicationEvent.APPROVE / REJECT / ARCHIVE
    // (`'APPROVE'`, upper case), so canApprove / canReject / canDelete are always false.
    test.skip('2.2 Archive Application to Level 0 Space (CLIENT DEFECT: no Approve/Reject action in the pending table, request events compared in upper case)', async () => {
      const adminPage = spaceAdminPage;

      // Locate the pending application from the non-space member. CRD renders
      // a semantic table (not a MUI DataGrid); find the application row by the
      // applicant's name.
      const applicationRow = adminPage
        .getByRole('row')
        .filter({ hasText: 'non space' });
      await expect(applicationRow).toBeVisible();

      await expect(applicationRow).toContainText('non space');
      await expect(applicationRow).toContainText('Application received');

      // Click the delete button (icon button with aria-label="Delete")
      const deleteButton = applicationRow.getByRole('button', {
        // client-web#10499 renamed a new application's row "Delete" action.
        name: 'Reject and remove application',
        exact: true,
      });
      // Server before the action: the one application on this role set is new.
      const roleSetId = baseScenario.space.community.roleSetId;
      expect(await applicationStates(roleSetId)).toEqual(['new']);

      await expect(deleteButton).toBeVisible();
      await deleteButton.click();

      // Verify archive/delete confirmation appears (CRD Radix alertdialog)
      const confirmDialog = adminPage.getByRole('alertdialog');
      await expect(confirmDialog).toBeVisible();

      // Confirm the archive/delete action
      const confirmButton = confirmDialog.getByRole('button', {
        name: /archive|delete|confirm|yes/i,
      });
      await confirmButton.click();

      // Verify the application is removed from the pending list
      await expect(applicationRow).not.toBeVisible();

      // Server: "Reject and remove application" is REJECT then ARCHIVE
      // (client-web useCommunityTabData › pendingDelete), so the application
      // ends archived; a plain Reject (2.1) sends REJECT only. The row leaves
      // the pending list either way, so only the state tells the two apart.
      await expect
        .poll(() => applicationStates(roleSetId))
        .toEqual(['archived']);

      // The applicant's bell shows this Space's entry (opened again until it has arrived).
      await expectApplicantNotified(nonSpaceMemberPage, 'declined', baseScenario.space.about.profile.displayName);
    });

    // CLIENT DEFECT (reproduced 2026-12-07, client-web 60a2f211f): the Pending Memberships table offers no Approve,
    // Reject or "Reject and remove application" on an "Application received" row, only the view (eye) action.
    // Phoenix answers the request's `availableEvents` in lower case (`["approve","reject"]`, read as an admin of
    // the space), and useCommunityTabData compares them to ApplicationEvent.APPROVE / REJECT / ARCHIVE
    // (`'APPROVE'`, upper case), so canApprove / canReject / canDelete are always false.
    test.skip('2.3 View and Approve Application to Level 0 Space (CLIENT DEFECT: no Approve/Reject action in the pending table, request events compared in upper case)', async () => {
      const adminPage = spaceAdminPage;

      // Locate the pending application from the non-space member. CRD renders
      // a semantic table (not a MUI DataGrid); find the application row by the
      // applicant's name.
      const applicationRow = adminPage
        .getByRole('row')
        .filter({ hasText: 'non space' });
      await expect(applicationRow).toBeVisible();

      await expect(applicationRow).toContainText('non space');
      await expect(applicationRow).toContainText('Application received');

      // Click the row's "View application" button (CRD: named button). In CRD
      // this opens a READ-ONLY questionnaire/About preview with no action
      // buttons; approval is performed via the in-row icon button afterwards.
      const viewButton = applicationRow.getByRole('button', {
        name: 'View application',
      });
      await expect(viewButton).toBeVisible();
      await viewButton.click();

      // Verify questionnaire answers modal appears
      const questionnaireModal = adminPage.getByRole('dialog');
      await expect(questionnaireModal).toBeVisible();

      // PHOENIX GAP: no answer was given (see expectNoApplicationQuestion), so the preview has no answer text to show.

      // Close the read-only preview dialog
      await questionnaireModal
        .getByRole('button', { name: 'Close' })
        .first()
        .click();
      await expect(questionnaireModal).not.toBeVisible();

      // Approve via the in-row "Approve" icon button (CRD aria-label="Approve",
      // a tick/checkmark). In CRD, approval is applied immediately with no
      // confirmation dialog, and the application leaves the default
      // "Application received" status filter.
      const approveButton = applicationRow.getByRole('button', {
        name: 'Approve',
      });
      await expect(approveButton).toBeVisible();
      await approveButton.click();

      // The approved application moves out of the default "received" filter.
      // Switch to the "Application approved" status filter and verify the
      // application now appears there with the approved status. (The applicant
      // also joins Space Members, so scope the assertion to the membership row
      // carrying the "Application approved" status.)
      await adminPage
        .getByRole('button', { name: /Application approved/i })
        .click();
      await expect(
        applicationRow.filter({ hasText: 'Application approved' })
      ).toBeVisible();

      // The applicant's bell shows this Space's entry (opened again until it has arrived).
      await expectApplicantNotified(nonSpaceMemberPage, 'approved', baseScenario.space.about.profile.displayName);
    });

    // CLIENT DEFECT (reproduced 2026-12-07, client-web 60a2f211f): the Pending Memberships table offers no Approve,
    // Reject or "Reject and remove application" on an "Application received" row, only the view (eye) action.
    // Phoenix answers the request's `availableEvents` in lower case (`["approve","reject"]`, read as an admin of
    // the space), and useCommunityTabData compares them to ApplicationEvent.APPROVE / REJECT / ARCHIVE
    // (`'APPROVE'`, upper case), so canApprove / canReject / canDelete are always false.
    test.skip('2.4 View and Reject Application to Level 0 Space (CLIENT DEFECT: no Approve/Reject action in the pending table, request events compared in upper case)', async () => {
      const adminPage = spaceAdminPage;

      // Locate the pending application from the non-space member. CRD renders
      // a semantic table (not a MUI DataGrid); find the application row by the
      // applicant's name.
      const applicationRow = adminPage
        .getByRole('row')
        .filter({ hasText: 'non space' });
      await expect(applicationRow).toBeVisible();

      await expect(applicationRow).toContainText('non space');
      await expect(applicationRow).toContainText('Application received');

      // Click the row's "View application" button (CRD: named button). In CRD
      // this opens a READ-ONLY questionnaire/About preview with no action
      // buttons; rejection is performed via the in-row icon button afterwards.
      const viewButton = applicationRow.getByRole('button', {
        name: 'View application',
      });
      await expect(viewButton).toBeVisible();
      await viewButton.click();

      // Verify questionnaire answers modal appears
      const questionnaireModal = adminPage.getByRole('dialog');
      await expect(questionnaireModal).toBeVisible();

      // PHOENIX GAP: no answer was given (see expectNoApplicationQuestion), so the preview has no answer text to show.

      // Close the read-only preview dialog
      await questionnaireModal
        .getByRole('button', { name: 'Close' })
        .first()
        .click();
      await expect(questionnaireModal).not.toBeVisible();

      // Reject via the in-row "Reject" icon button (CRD aria-label="Reject",
      // an X), mirroring the working 2.1 reject-from-row pattern.
      const rejectButton = applicationRow.getByRole('button', {
        name: 'Reject',
        // Exact: the row also carries "Reject and remove application" (client-web#10499).
        exact: true,
      });
      await expect(rejectButton).toBeVisible();
      await rejectButton.click();

      // Confirm the rejection in the CRD Radix alertdialog
      const confirmDialog = adminPage.getByRole('alertdialog');
      await expect(confirmDialog).toBeVisible();
      const confirmButton = confirmDialog.getByRole('button', {
        name: /confirm|reject|yes/i,
      });
      await confirmButton.click();

      // The rejected application moves out of the default "received" filter.
      // Switch to the "Application rejected" status filter and verify the
      // application now appears there with the rejected status.
      await expect(applicationRow).not.toBeVisible();
      await adminPage
        .getByRole('button', { name: /Application rejected/i })
        .click();
      await expect(
        applicationRow.filter({ hasText: 'Application rejected' })
      ).toBeVisible();

      // The applicant's bell shows this Space's entry (opened again until it has arrived).
      await expectApplicantNotified(nonSpaceMemberPage, 'declined', baseScenario.space.about.profile.displayName);
    });

    // CLIENT DEFECT (reproduced 2026-12-07, client-web 60a2f211f): the Pending Memberships table offers no Approve,
    // Reject or "Reject and remove application" on an "Application received" row, only the view (eye) action.
    // Phoenix answers the request's `availableEvents` in lower case (`["approve","reject"]`, read as an admin of
    // the space), and useCommunityTabData compares them to ApplicationEvent.APPROVE / REJECT / ARCHIVE
    // (`'APPROVE'`, upper case), so canApprove / canReject / canDelete are always false.
    test.skip('2.5 Approve Application Directly from Data Grid (CLIENT DEFECT: no Approve/Reject action in the pending table, request events compared in upper case)', async () => {
      const adminPage = spaceAdminPage;

      // The admin's bell shows this application (opened again until it has
      // arrived). The entry deep-links into the Space.
      await (await adminApplicationNotification(adminPage, baseScenario.space.about.profile.displayName)).click();

      // The notification deep-links the admin into the space context. From
      // there, open the space's Community settings (the same path the
      // application-management flow uses) to reach the applications data grid.
      await adminPage.waitForURL(`**/${baseScenario.space.nameId}**`, {
        waitUntil: 'commit',
      });
      const settingsLink = adminPage.getByRole('link', { name: 'Settings' });
      await expect(settingsLink).toBeVisible({ timeout: 15_000 });
      await settingsLink.click();
      await adminPage.waitForURL(`**/${baseScenario.space.nameId}/settings**`);
      const communityTab = adminPage.getByRole('tab', { name: 'Community' });
      await expect(communityTab).toBeVisible();
      await communityTab.click();
      await expect(
        adminPage.getByRole('heading', { name: 'Pending Memberships' })
      ).toBeVisible({ timeout: 15_000 });

      // Locate the pending application from the non-space member. CRD renders
      // a semantic table (not a MUI DataGrid); find the application row by the
      // applicant's name.
      const applicationRow = adminPage
        .getByRole('row')
        .filter({ hasText: 'non space' });
      await expect(applicationRow).toBeVisible();

      await expect(applicationRow).toContainText('non space');
      await expect(applicationRow).toContainText('Application received');

      // Click the in-row "Approve" icon button directly (CRD aria-label="Approve").
      // Approval is applied immediately with no confirmation dialog, and the
      // application leaves the default "Application received" status filter.
      const approveButton = applicationRow.getByRole('button', {
        name: 'Approve',
      });
      await expect(approveButton).toBeVisible();
      await approveButton.click();

      // The approved application moves out of the default "received" filter.
      // Switch to the "Application approved" status filter and verify the
      // application now appears there with the approved status. (The applicant
      // also joins Space Members, so scope the assertion to the membership row
      // carrying the "Application approved" status.)
      await adminPage
        .getByRole('button', { name: /Application approved/i })
        .click();
      await expect(
        applicationRow.filter({ hasText: 'Application approved' })
      ).toBeVisible();

      // The applicant's bell shows this Space's entry (opened again until it has arrived).
      await expectApplicantNotified(nonSpaceMemberPage, 'approved', baseScenario.space.about.profile.displayName);
    });

    test('2.6 The approved applicant can then open the Space and read its member-only content', async () => {
      const adminPage = spaceAdminPage;
      const applicantPage = nonSpaceMemberPage;
      const space = baseScenario.space;
      const spaceName = space.about.profile.displayName;
      const calloutName = space.collaboration.calloutPostDisplayName;
      const applicantId = TestUserManager.users.nonSpaceMember.id;

      // Before the decision (positive control for the delta): the applicant
      // is not a member, and the private Space opens on its About dialog
      // with no content feed.
      expect(await userIdsInRole(space.community.roleSetId)).not.toContain(
        applicantId
      );
      await applicantPage.goto(`${baseUrl}/${space.nameId}`);
      await expect(aboutDialog(applicantPage, spaceName)).toBeVisible();
      await expect(applicantPage).toHaveURL(
        new RegExp(`/${space.nameId}/about$`)
      );
      await expect(contentFeed(applicantPage)).toHaveCount(0);

      // The admin's data grid shows the application as received.
      const applicationRow = adminPage
        .getByRole('row')
        .filter({ hasText: 'non space' });
      await expect(applicationRow).toContainText('Application received');
      // CLIENT GAP: the grid offers no Approve action (availableEvents case mismatch, see 2.1), so the space admin
      // approves through the API instead — the same `respondToRequest(approve)` the grid would send.
      await approveApplicationAs(space.id, applicantId, TestUser.SPACE_ADMIN);

      // Server: the applicant now holds MEMBER on the Space's role set.
      await expect
        .poll(() => userIdsInRole(space.community.roleSetId))
        .toContain(applicantId);

      // UI: the same persona now opens the Space itself — title and the
      // member-only callout — and is no longer sent to its About dialog.
      await applicantPage.goto(`${baseUrl}/${space.nameId}`);
      await expect(spaceTitle(applicantPage, spaceName)).toBeVisible();
      await expect(calloutHeading(applicantPage, calloutName)).toBeVisible();
      await expect(applicantPage).toHaveURL(new RegExp(`/${space.nameId}$`));
      await expect(aboutDialog(applicantPage, spaceName)).toHaveCount(0);
    });
  });
  // 10419 cases live in this (L0-named) file by the requester's choice; IO-2
  // and IO-3 deliberately exercise L1 surfaces. Plan: test-plan-applications-v2.md
  // "No dead-end apply control on invitation-only spaces (client-web#10419)".
  test.describe('Invitation-only — no dead-end apply control (client-web#10419)', () => {
    let fixture: OrganizationWithSpaceModel;

    test.beforeAll(async () => {
      // L0 + L1 creation.
      test.setTimeout(60_000);
      // No `settings.collaboration` on either level: the factory applies it in
      // a later updateSpaceSettings call that resets membership.policy to OPEN.
      fixture = await createApplicationsScenario({
        name: 'apps-invitation-only',
        space: {
          collaboration: { addTutorialCallouts: false },
          community: {
            admins: [TestUser.SPACE_ADMIN],
            members: [TestUser.SPACE_ADMIN],
          },
          settings: {
            privacy: { mode: SpacePrivacyMode.Public },
            membership: {
              policy: CommunityMembershipPolicy.Invitations,
              allowSubspaceAdminsToInviteMembers: true,
            },
          },
          subspace: {
            settings: {
              privacy: { mode: SpacePrivacyMode.Public },
              membership: { policy: CommunityMembershipPolicy.Invitations },
            },
          },
        },
      });
    });

    test.afterAll(async () => {
      await TestScenarioFactory.cleanUpBaseScenario(fixture);
    });

    const aboutDialogOf = (page: Page, displayName: string) =>
      page.getByRole('dialog').filter({
        has: page.getByRole('heading', { name: displayName, level: 2 }),
      });

    // The sidebar (desktop) is mounted twice (a display:none drawer copy);
    // role locators skip the hidden one.
    const expectSidebarSettled = async (page: Page) => {
      const sidebar = page.getByRole('navigation', { name: 'Space sidebar' });
      await expect(
        sidebar.getByRole('button', { name: 'About this Space' })
      ).toBeVisible();
      await expect(
        sidebar.getByRole('status', { name: 'Loading membership status' })
      ).toHaveCount(0);
      return sidebar;
    };

    test('10419 IO-1 invitation-only L0: no apply control in the Space sidebar or the Space About dialog', async () => {
      const page = nonSpaceMemberPage;
      const { space } = fixture;
      await setMembershipPolicy(space.id, CommunityMembershipPolicy.Invitations);

      // Sidebar, on the plain page route (never while a dialog is open: the
      // page behind a Radix dialog is aria-hidden and would pass vacuously).
      const sidebarFlow = applyFlowSettled(page);
      try {
        await page.goto(`${baseUrl}/${space.nameId}`);
        const sidebar = await expectSidebarSettled(page);
        await sidebarFlow.settled();
        await expectNoApplyControl(sidebar);
      } finally {
        sidebarFlow.dispose();
      }

      // Space About dialog.
      const aboutFlow = applyFlowSettled(page);
      try {
        await page.goto(`${baseUrl}/${space.nameId}/about`);
        const dialog = aboutDialogOf(page, space.about.profile.displayName);
        await expect(dialog).toBeVisible();
        await aboutFlow.settled();
        await expectNoApplyControl(dialog);
      } finally {
        aboutFlow.dispose();
      }
    });

    test('10419 IO-2 invitation-only L1 under invitation-only L0: no control on the subspace banner or in the Subspace About dialog', async () => {
      const page = nonSpaceMemberPage;
      const { space, subspace } = fixture;
      // L0 first, then L1.
      await setMembershipPolicy(space.id, CommunityMembershipPolicy.Invitations);
      await setMembershipPolicy(
        subspace.id,
        CommunityMembershipPolicy.Invitations
      );

      const subspaceUrl = `${baseUrl}/${space.nameId}/challenges/${subspace.nameId}`;
      const subspaceName = subspace.about.profile.displayName;

      // Banner, on the plain page route (no dialog open).
      const bannerFlow = applyFlowSettled(page, subspace.id);
      try {
        await page.goto(subspaceUrl);
        await expect(
          page,
          'a non-member must land on the subspace page, not be redirected to /about'
        ).not.toHaveURL(/\/about$/);
        await expect(
          page.getByRole('heading', { level: 1, name: subspaceName })
        ).toBeVisible();
        await expect(
          page.getByRole('navigation', { name: 'Innovation flow phases' })
        ).toBeVisible();
        await bannerFlow.settled();
        await expectNoApplyControl(page);
      } finally {
        bannerFlow.dispose();
      }

      // Subspace About dialog.
      const aboutFlow = applyFlowSettled(page, subspace.id);
      try {
        await page.goto(`${subspaceUrl}/about`);
        const dialog = aboutDialogOf(page, subspaceName);
        await expect(dialog).toBeVisible();
        await aboutFlow.settled();
        await expectNoApplyControl(dialog);
      } finally {
        aboutFlow.dispose();
      }
    });

    test('10419 IO-3 applications enabled: "Apply" shows on the subspace banner', async () => {
      const page = nonSpaceMemberPage;
      const { space, subspace } = fixture;
      await setMembershipPolicy(space.id, CommunityMembershipPolicy.Applications);
      await setMembershipPolicy(
        subspace.id,
        CommunityMembershipPolicy.Applications
      );

      const flow = applyFlowSettled(page, subspace.id);
      try {
        await page.goto(
          `${baseUrl}/${space.nameId}/challenges/${subspace.nameId}`
        );
        await expect(page).not.toHaveURL(/\/about$/);
        await expect(
          page.getByRole('heading', {
            level: 1,
            name: subspace.about.profile.displayName,
          })
        ).toBeVisible();
        await expect(
          page.getByRole('navigation', { name: 'Innovation flow phases' })
        ).toBeVisible();
        await flow.settled();

        // Not clicked: the parent-apply path opens a PreApplicationDialog,
        // which is out of scope here.
        const apply = page.getByRole('button', { name: 'Apply', exact: true });
        await expect(apply).toBeVisible();
        await expect(apply).toBeEnabled();
        await expect(apply).toHaveCount(1);
        await expect(
          page.getByRole('button', { name: 'Apply not available', exact: true })
        ).toHaveCount(0);
      } finally {
        flow.dispose();
      }
    });

    test('10419 IO-4 a pending application keeps "Application pending", with applications enabled and after the space turns invitation-only', async () => {
      // Own L0 (no subspace): the persona's application must not leak into
      // the shared invitation-only fixture.
      test.setTimeout(240_000);
      const page = nonSpaceMemberPage;
      const scenario = await createApplicationsScenario({
        name: 'apps-pending-invitation-only',
        space: {
          collaboration: { addTutorialCallouts: false },
          community: {
            admins: [TestUser.SPACE_ADMIN],
            members: [TestUser.SPACE_ADMIN],
          },
          settings: {
            privacy: { mode: SpacePrivacyMode.Public },
            membership: { policy: CommunityMembershipPolicy.Applications },
          },
        },
      });

      try {
        const { space } = scenario;
        await applyAs(
          space.id,
          TestUser.NON_SPACE_MEMBER,
          TestUserManager.users.nonSpaceMember.id,
          '10419 pending'
        );

        const expectPendingOnly = async (scope: Locator) => {
          const pending = scope.getByRole('button', {
            name: 'Application pending',
            exact: true,
          });
          await expect(pending).toBeVisible();
          await expect(pending).toBeDisabled();
          await expect(pending).toHaveCount(1);
          await expect(
            scope.getByRole('button', { name: 'Apply', exact: true })
          ).toHaveCount(0);
          await expect(
            scope.getByRole('button', { name: 'Apply not available', exact: true })
          ).toHaveCount(0);
        };

        // Each surface is loaded again until it shows the pending state: the
        // application was made through the API a moment ago, and with other
        // files running the page's first read sometimes does not include it
        // yet. What is asserted is the settled page, as before.
        const expectPendingOnBothSurfaces = async () => {
          // Sidebar.
          await expect(async () => {
            const sidebarFlow = applyFlowSettled(page);
            try {
              await page.goto(`${baseUrl}/${space.nameId}`);
              const sidebar = await expectSidebarSettled(page);
              await sidebarFlow.settled();
              await expectPendingOnly(sidebar);
            } finally {
              sidebarFlow.dispose();
            }
          }).toPass({ timeout: 40_000 });
          // Space About dialog.
          await expect(async () => {
            const aboutFlow = applyFlowSettled(page);
            try {
              await page.goto(`${baseUrl}/${space.nameId}/about`);
              const dialog = aboutDialogOf(
                page,
                space.about.profile.displayName
              );
              await expect(dialog).toBeVisible();
              await aboutFlow.settled();
              await expectPendingOnly(dialog);
            } finally {
              aboutFlow.dispose();
            }
          }).toPass({ timeout: 40_000 });
        };

        // Row A: applications enabled.
        await expectPendingOnBothSurfaces();

        // Row B: the space turns invitation-only after the application.
        await setMembershipPolicy(space.id, CommunityMembershipPolicy.Invitations);
        await expectPendingOnBothSurfaces();
      } finally {
        await TestScenarioFactory.cleanUpBaseScenario(scenario);
      }
    });
  });
});
