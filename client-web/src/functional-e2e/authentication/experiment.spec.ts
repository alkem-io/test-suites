import { test } from '@playwright/test';
import { verifyRegistrationPageElements } from '../identity-flows/registration-page-objects';
import { TestUser, UniqueIDGenerator } from '@alkemio/tests-lib';
import { testConfiguration } from '@src/config/test.configuration';
import { navigateToRegistrationFromSignUpAcceptTermsAndContinue } from './login-page-objects';
import { TestScenarioConfig, TestScenarioFactory, TestScenarioNoPreCreationConfig, OrganizationWithSpaceModel, SpacePrivacyMode } from '../helpers/scenario.helper';

/** PHOENIX GAP stand-in: the legacy lib call is gone (no organizations on Phoenix); throws if a skipped case is re-enabled. */
const phoenixGap = (name: string) => (..._args: unknown[]): Promise<any> => {
  throw new Error(`PHOENIX GAP: ${name} is not served by Phoenix`);
};
const createOrganization = phoenixGap('createOrganization');
const deleteMailSlurperMails = phoenixGap('deleteMailSlurperMails (Swarmail is read per recipient, never wiped)');

const password = process.env.AUTH_TEST_HARNESS_PASSWORD || '';
const baseUrl = testConfiguration.endPoints.server + '/home';
const uniqueId = UniqueIDGenerator.getID();

const userEmail = `test+${uniqueId}@alkem.io`;
const newPassword = password;

let baseScenario: OrganizationWithSpaceModel;
const scenarioConfig: TestScenarioConfig = {
  name: 'client-test-with-scenario-setup',
  space: {
    collaboration: {
      addTutorialCallouts: false,
    },
    community: {
      admins: [TestUser.SPACE_ADMIN],
      members: [TestUser.SPACE_MEMBER, TestUser.SPACE_ADMIN],
    },
    settings: {
      privacy: { mode: SpacePrivacyMode.Private },
    },
  },
};

test.beforeAll(async () => {
  baseScenario = await TestScenarioFactory.createBaseScenario(scenarioConfig);
});

test.afterAll(async () => {
  await TestScenarioFactory.cleanUpBaseScenario(baseScenario);
});

test.beforeEach(async ({ context }) => {
  await context.clearCookies();
  await deleteMailSlurperMails();
});

test.describe.configure({ mode: 'serial' });

test.skip('Experiment - client test with scenario setup', async ({ page }) => {
  await navigateToRegistrationFromSignUpAcceptTermsAndContinue(baseUrl, page);
  await verifyRegistrationPageElements(page);
});
