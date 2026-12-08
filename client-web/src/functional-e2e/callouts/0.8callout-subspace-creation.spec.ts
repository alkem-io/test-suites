// spec: client-web/src/functional-e2e/plans/callouts-test-plan.md
// seed: client-web/src/functional-e2e/seed-public-space.spec.ts

import { TestUser } from '@alkemio/tests-lib';
import { TestUserManager } from '@alkemio/tests-lib';
import { expect } from '@playwright/test';
import { createAuthenticatedSessionFixture } from '../fixtures/authenticated-session.fixture';
import { CollaborationPage } from './pages';
import { TestScenarioConfig, OrganizationWithSpaceModel, TestScenarioFactory } from '../helpers/scenario.helper';
import { seedSubspaceSidebar } from '../helpers/subspace-sidebar-seed.helper';

const baseUrl = process.env.ALKEMIO_BASE_URL || 'http://localhost:3400';

const scenarioConfig: TestScenarioConfig = {
  name: 'callout-subspace',
  space: {
    about: {
      profile: {
        displayName: 'Callout Subspace Test Space',
      },
    },
    collaboration: {
      addTutorialCallouts: false,
      addPostCollectionCallout: false,
      addWhiteboardCallout: false,
    },
    community: {
      admins: [TestUser.SPACE_ADMIN],
      members: [
        TestUser.SPACE_MEMBER,
        TestUser.SPACE_ADMIN,
        TestUser.SUBSPACE_ADMIN,
        TestUser.SUBSPACE_MEMBER,
      ],
    },

    subspace: {
      about: {
        profile: {
          displayName: 'Callout Test Subspace',
        },
      },
      collaboration: {
        addTutorialCallouts: false,
        addPostCollectionCallout: false,
        addWhiteboardCallout: false,
      },
      community: {
        admins: [TestUser.SUBSPACE_ADMIN],
        members: [TestUser.SUBSPACE_ADMIN, TestUser.SUBSPACE_MEMBER],
      },
    },
  },
};

let baseScenario: OrganizationWithSpaceModel;
const testCalloutName = `Subspace Callout ${Date.now()}`;

const subspaceAdminFixture = createAuthenticatedSessionFixture({
  storageStateName: 'callout-subspace-admin.json',
  cleanupAfterTests: process.env.cleanupAfterTests === 'true',
});

subspaceAdminFixture.test.describe.serial(
  'Callout Creation in Subspace',
  () => {
    subspaceAdminFixture.test.beforeAll(async ({ browser }) => {
      subspaceAdminFixture.test.setTimeout(60_000);
      baseScenario =
        await TestScenarioFactory.createBaseScenario(scenarioConfig);
      // PHOENIX DEFECT (recorded by the space-structure thread as D1, 2026-12-07): a subspace made by `createSpace`
      // has no `settings.subspace_sidebar`, so its page renders no sidebar and hence no Add Post. This walk is about
      // creating a post in a subspace, not about the sidebar, so the sidebar is seeded as the importer would set it.
      await seedSubspaceSidebar(baseScenario.subspace.id);
      await subspaceAdminFixture.setupAuthentication(
        browser,
        TestUserManager.users.subspaceAdmin.email
      );
    });

    subspaceAdminFixture.test.afterAll(async () => {
      subspaceAdminFixture.test.setTimeout(30_000);
      await subspaceAdminFixture.teardownAuthentication();
      await TestScenarioFactory.cleanUpBaseScenario(baseScenario);
    });

    subspaceAdminFixture.test(
      '1.6 Create Callout in Subspace - As Subspace Admin',
      async ({ page }) => {
        subspaceAdminFixture.test.setTimeout(45_000);
        const collaborationPage = new CollaborationPage(page, baseUrl);

        await collaborationPage.navigateToSubspace(
          baseScenario.space.nameId,
          baseScenario.subspace.nameId
        );

        await expect(collaborationPage.addCalloutButton).toBeVisible();

        await collaborationPage.clickAddCallout();

        await collaborationPage.selectCalloutType('post');

        await collaborationPage.fillCalloutDetails(
          testCalloutName,
          'A callout created in the subspace by subspace admin'
        );

        await collaborationPage.saveCallout();

        await expect(
          page.getByRole('heading', { name: testCalloutName, exact: true })
        ).toBeVisible({ timeout: 15000 });
      }
    );

    subspaceAdminFixture.test(
      'Verify: Subspace Admin cannot create callout in parent Space',
      async ({ page }) => {
        subspaceAdminFixture.test.setTimeout(30_000);
        const collaborationPage = new CollaborationPage(page, baseUrl);

        await collaborationPage.navigateToSpace(baseScenario.space.nameId);

        const isAddVisible = await collaborationPage.isAddCalloutVisible();
        expect(isAddVisible).toBe(false);
      }
    );
  }
);
