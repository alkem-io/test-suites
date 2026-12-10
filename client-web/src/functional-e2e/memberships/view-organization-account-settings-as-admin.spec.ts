// spec: client-web/src/functional-e2e/plans/memberships-test-plan.md

import { expect } from '@playwright/test';
import { TestUser, TestUserManager } from '@alkemio/tests-lib';
import { createAuthenticatedSessionFixture } from '../fixtures/authenticated-session.fixture';
import { seedScenarioOrganization } from '../helpers/organization-seed.helper';
import { baseUrl, teardownScenario } from '../helpers/space-access.helper';
import { uniqueName } from './memberships.helpers';
import { TestScenarioFactory, type TestScenarioConfig, type OrganizationWithSpaceModel } from '../helpers/scenario.helper';

const { test, setupAuthentication, teardownAuthentication } =
  createAuthenticatedSessionFixture({
    storageStateName: 'view-org-account-settings-admin.json',
    cleanupAfterTests: process.env.cleanupAfterTests === 'true',
  });

let baseScenario: OrganizationWithSpaceModel;

const scenarioConfig: TestScenarioConfig = {
  name: 'memberships',
  organization: {
    community: {
      addMembers: true,
      addAdmin: true,
    },
  },
  space: {
    about: {
      profile: {
        displayName: uniqueName('Membership Test Space'),
        tagline: 'Testing space memberships',
      },
    },
    collaboration: {
      addTutorialCallouts: false,
    },
    community: {
      admins: [TestUser.SPACE_ADMIN],
    },
  },
};

test.beforeAll(async ({ browser }) => {
  test.setTimeout(60_000);
  baseScenario = await TestScenarioFactory.createBaseScenario(scenarioConfig);
  // The lib's scenario adapter still returns an empty organization placeholder; Phoenix can create one now.
  baseScenario.organization = await seedScenarioOrganization(scenarioConfig.name);
  await setupAuthentication(
    browser,
    TestUserManager.users.organizationAdmin.email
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

test.describe('Organization Account Settings', () => {
  // PHOENIX DEFECT (reproduced 2026-12-07, phoenix 78226a9): every organization page crashes to the error page
  // ("Oops! Looks like something went wrong: unavailable"). The client's `NativeOrganizationProfile` read selects
  // `Organization.can { privileges join apply invite message }`, and Phoenix answers UNAVAILABLE for `can.invite`
  // (also `can.read` and `can.update`) on an organization, for the platform admin and a plain user alike, which
  // nulls the whole node. The organization itself is created and seeded above.
  test.skip(
    true,
    'TEST NOT PORTED: the Account tab opens again (server-go 802cf14, 2026-12-10) but lists no hosted Space ("Hosted Spaces 0/0"): the walk expects the scenario Space on the organisation\'s account, and the Phoenix scenario does not put it there'
  );

  test(
    'View Organization Account Settings - As Admin',
    {
      tag: ['@regression'],
    },
    async ({ page }) => {
      // 1. Navigate to organization account settings
      await page.goto(
        `${baseUrl}/organization/${baseScenario.organization.nameId}/settings/account`
      );

      // 2. Verify URL changed to organization account settings
      await expect(page).toHaveURL(/.*\/organization\/.*\/settings\/account/);

      // 3. Verify resource sections for organization are displayed
      await expect(page.getByText(/Hosted Spaces/i).first()).toBeVisible();
      await expect(
        page.getByText(/Virtual Contributors/i).first()
      ).toBeVisible();
      await expect(page.getByText(/Template Packs/i).first()).toBeVisible();
      await expect(page.getByText(/Custom Homepages/i).first()).toBeVisible();

      // 4. Verify "Membership Test Space" is listed in Hosted Spaces
      await expect(
        page.getByText(baseScenario.space.about.profile.displayName).first()
      ).toBeVisible();

      // 5. Usage badges ("{usage}/{limit}"): the fresh organisation hosts
      //    exactly the seeded space and nothing else, so exactly one badge
      //    reads 1/<limit> (the limit is the environment's plan, not asserted).
      //    A space not counted would leave every badge at 0/<limit>.
      await expect(page.getByText(/^1\/\d+$/)).toHaveCount(1);
    }
  );
});
