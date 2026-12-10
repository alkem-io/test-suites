// spec: client-web/src/functional-e2e/plans/memberships-test-plan.md

import { expect } from '@playwright/test';
import { TestUser, TestUserManager } from '@alkemio/tests-lib';
import { createAuthenticatedSessionFixture } from '../fixtures/authenticated-session.fixture';
import { baseUrl, teardownScenario } from '../helpers/space-access.helper';
import { uniqueName } from './memberships.helpers';
import { expectNotFoundWithRedirect } from '../helpers/not-found.helper';
import { CommunityMembershipPolicy, SpacePrivacyMode, TestScenarioFactory, type TestScenarioConfig, type OrganizationWithSpaceModel } from '../helpers/scenario.helper';

const { test, setupAuthentication, teardownAuthentication } =
  createAuthenticatedSessionFixture({
    storageStateName: 'access-private-subspace-in-private-space.json',
    cleanupAfterTests: process.env.cleanupAfterTests === 'true',
  });

let baseScenario: OrganizationWithSpaceModel;

const scenarioConfig: TestScenarioConfig = {
  name: 'memberships',
  space: {
    about: {
      profile: {
        displayName: uniqueName('Private Space for Membership Tests'),
        tagline: 'Testing private space with private subspace',
      },
    },
    collaboration: {
      addTutorialCallouts: false,
    },
    community: {
      admins: [TestUser.SPACE_ADMIN],
      members: [TestUser.SPACE_ADMIN, TestUser.SUBSPACE_MEMBER],
    },
    settings: {
      privacy: { mode: SpacePrivacyMode.Private },
      membership: {
        policy: CommunityMembershipPolicy.Applications,
      },
    },
    subspace: {
      about: {
        profile: {
          displayName: uniqueName('Private Subspace in Private Space'),
          tagline: 'Testing nested private subspace access',
        },
      },
      collaboration: {
        addTutorialCallouts: false,
      },
      community: {
        admins: [TestUser.SUBSPACE_ADMIN],
        members: [TestUser.SUBSPACE_ADMIN, TestUser.SUBSPACE_MEMBER],
      },
      settings: {
        privacy: { mode: SpacePrivacyMode.Private },
        membership: {
          policy: CommunityMembershipPolicy.Applications,
        },
      },
    },
  },
};

test.beforeAll(async ({ browser }) => {
  test.setTimeout(60_000);
  baseScenario = await TestScenarioFactory.createBaseScenario(scenarioConfig);
  await setupAuthentication(
    browser,
    TestUserManager.users.nonSpaceMember.email
  );
});

// File level, so it also runs when a failure retires the worker mid-file.
test.afterAll(async () => {
  try {
    await teardownAuthentication();
  } finally {
    await teardownScenario(baseScenario);
  }
});

test.describe('Space/Subspace Settings Access Control', () => {
  test(
    'Access Private Subspace in Private Space - As Non-Member',
    {
      tag: ['@regression'],
    },
    async ({ page }) => {
      // 1. Attempt to navigate to private subspace within private space
      await page.goto(
        `${baseUrl}/${baseScenario.space.nameId}/challenges/${baseScenario.subspace.nameId}`
      );

      // 2. Phoenix answers a space the viewer may not see as not found (FC-D36): the client shows "Page not found"
      //    behind its redirect dialog.
      await expectNotFoundWithRedirect(page);

      // 3. The parent Space is private too, so there is no closer page to go to: "Go now" leads home.
      await page.getByRole('button', { name: 'Go now' }).click();
      await expect(page).toHaveURL(/\/home$/);
    }
  );

  test(
    'Access Private Subspace in Private Space - Unauthenticated',
    {
      tag: ['@regression'],
    },
    async ({ page, context }) => {
      // 1. Clear authentication by creating new context
      await context.clearCookies();

      // 2. Attempt to navigate to private subspace as unauthenticated user
      await page.goto(
        `${baseUrl}/${baseScenario.space.nameId}/challenges/${baseScenario.subspace.nameId}`
      );

      // 3. A visitor who is not signed in gets the same answer as a non-member (client-web #10762): "Page not found"
      //    behind the redirect dialog, not the "Access Restricted" page — the server does not say the Space exists.
      await expectNotFoundWithRedirect(page);
      await expect(page.getByText(/Access Restricted/i)).toHaveCount(0);

      // 4. "Go now" leaves the route; the visitor is still signed out.
      await page.getByRole('button', { name: 'Go now' }).click();
      await expect(page).not.toHaveURL(new RegExp(`/${baseScenario.subspace.nameId}`));
      await expect(page.getByRole('link', { name: 'Log in' })).toBeVisible();
    }
  );
});
