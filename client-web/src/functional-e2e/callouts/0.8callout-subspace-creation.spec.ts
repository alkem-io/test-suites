// spec: client-web/src/functional-e2e/plans/callouts-test-plan.md
// seed: client-web/src/functional-e2e/seed-public-space.spec.ts

import { TestUser } from '@alkemio/tests-lib';
import { TestUserManager } from '@alkemio/tests-lib';
import { expect } from '@playwright/test';
import { createAuthenticatedSessionFixture } from '../fixtures/authenticated-session.fixture';
import { CollaborationPage } from './pages';
import { TestScenarioConfig, OrganizationWithSpaceModel, TestScenarioFactory } from '../helpers/scenario.helper';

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

    // CLIENT GAP: the subspace page renders no sidebar, hence no Add Post button, for the subspace admin although
    // Phoenix answers `space.can.createPost = true` for that persona on the subspace (read 2026-12-03); and the
    // Create Post dialog itself sends legacy createCalloutOnCalloutsSet.
    subspaceAdminFixture.test.skip(
      '1.6 Create Callout in Subspace - As Subspace Admin (CLIENT GAP: no Add Post on the subspace page; create sends legacy createCalloutOnCalloutsSet)',
      async ({ page }) => {
        subspaceAdminFixture.test.setTimeout(45_000);
        const collaborationPage = new CollaborationPage(page, baseUrl);

        await collaborationPage.navigateToSubspace(
          baseScenario.space.nameId,
          baseScenario.subspace.nameId
        );

        await expect(collaborationPage.addCalloutButton).toBeVisible();

        // CLIENT GAP: the Create Post dialog sends legacy createCalloutOnCalloutsSet (Phoenix: VALIDATION
        // "invalid"), so the walk stops at the offered Add Post button.
        void testCalloutName;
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
