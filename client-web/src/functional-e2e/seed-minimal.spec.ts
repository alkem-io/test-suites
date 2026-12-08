import { test } from '@playwright/test';

import { TestUser } from '@alkemio/tests-lib';

import { fillSecret } from './helpers/login.helper';
import { acceptCookiesIfVisible } from './helpers/cookies.helper';
import { TestScenarioConfig, TestScenarioFactory, OrganizationWithSpaceModel } from './helpers/scenario.helper';
const password = process.env.AUTH_TEST_HARNESS_PASSWORD || 'change_me';
const baseUrl = process.env.ALKEMIO_BASE_URL || 'http://localhost:3400';

let baseScenario: OrganizationWithSpaceModel;

const scenarioConfig: TestScenarioConfig = {
  name: 'seed-minimal',
  space: {
    collaboration: {
      addTutorialCallouts: false,
    },

    community: {
      admins: [TestUser.SPACE_ADMIN],
      members: [
        TestUser.SPACE_MEMBER,
        TestUser.SPACE_ADMIN,
        TestUser.SUBSPACE_MEMBER,
        TestUser.SUBSPACE_ADMIN,
        TestUser.SUBSUBSPACE_MEMBER,
        TestUser.SUBSUBSPACE_ADMIN,
      ],
    },
  },
};
test.beforeAll(async () => {
  baseScenario = await TestScenarioFactory.createBaseScenario(scenarioConfig);
});
test.afterAll(async () => {
  await TestScenarioFactory.cleanUpBaseScenario(baseScenario);
});
test.skip('seed', async ({ page }) => {
  await page.goto(baseUrl);
  await acceptCookiesIfVisible(page);
  await page.getByTestId('PersonIcon').click();
  await page.getByRole('menuitem', { name: 'Log In | Sign Up' }).click();
  await page.waitForURL(/.*login.*/);
  await page.getByRole('textbox', { name: 'E-Mail' }).fill('admin@alkem.io');
  await fillSecret(page.getByRole('textbox', { name: 'Password' }), password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL(/.*home.*/);
});
