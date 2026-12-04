// spec: client-web/src/functional-e2e/plans/memberships-test-plan.md

import { expect } from '@playwright/test';
import { TestUser, TestUserManager } from '@alkemio/tests-lib';
import { createAuthenticatedSessionFixture } from '../fixtures/authenticated-session.fixture';
import { baseUrl, teardownScenario } from '../helpers/space-access.helper';
import { uniqueName } from './memberships.helpers';
import { signInSignUpLink } from '../authentication/common-authentication-page-elements';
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

      // 3. Verify modal or message about redirecting to closest parent
      // Phoenix answers a space the viewer may not see as not found (FC-D36): the client shows "Page not found".
      await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();

      // 4. Phoenix's not-found page has no "Go now" redirect to the parent space (the parent is private too, so it
      //    is not found either): it offers Go to Home and Go back.
      await expect(page.getByRole('button', { name: /Go to home/i })).toBeVisible();
      await expect(page.getByRole('button', { name: /Go back/i })).toBeVisible();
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

      // 3. Verify "Access Restricted" page is displayed
      await expect(page.getByText(/Access Restricted/i)).toBeVisible();

      // 4. Verify "Sign in / Sign up" button is available
      const signInButton = signInSignUpLink(page);
      await expect(signInButton).toBeVisible();

      // 5. Verify "Return to dashboard as guest" button is available
      const guestButton = page.getByRole('link', {
        name: /Return to Dashboard as guest/i,
      });
      await expect(guestButton).toBeVisible();
    }
  );
});
