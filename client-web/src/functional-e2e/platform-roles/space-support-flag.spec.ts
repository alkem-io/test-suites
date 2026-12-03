// workspace#027 — platform role redesign. Manual checklist C3 + C4, automated:
// Platform Support has admin controls inside a space ONLY where the host
// enabled "allow platform support as admin"; Platform Resource Admin has none
// anywhere (it may READ a private space — E6, a pending product decision this
// file does not take a side on — but never administer it).
//
// The space is disposable and PRIVATE, so no fixture user is a member of it:
// whatever these roles get, they get from the role alone.
import { expect, test as base, type Page } from '@playwright/test';
import { TestUser, TestUserManager, updateSpaceSettings } from '@alkemio/tests-lib';
import { createPersonaTest } from '../fixtures/authenticated-session.fixture';
import { must } from '../helpers/lib-actor.helper';
import { TestScenarioFactory, SpacePrivacyMode, OrganizationWithSpaceModel } from '../helpers/scenario.helper';
import { platformRoleEmail, seedPlatformRoleUsers } from './platform-role-users.helper';

// ONE worker for the whole file: the Resource Admin test below flips the very
// flag the Support block asserts on, and under `fullyParallel` the two persona
// test objects would otherwise land in different workers and race.
base.describe.configure({ mode: 'serial' });

const baseUrl = process.env.ALKEMIO_BASE_URL || 'http://localhost:3400';

let scenario: OrganizationWithSpaceModel;
// Phoenix: the support flag is the space setting `allow_platform_support_as_admin`; the space is made private
// through the scenario (privacy → audience).
const setFlag = async (on: boolean) =>
  must(
    await updateSpaceSettings(scenario.space.id, { allow_platform_support_as_admin: on }, TestUser.GLOBAL_ADMIN),
    'set allow_platform_support_as_admin'
  );

base.beforeAll(async () => {
  base.setTimeout(120_000);
  await TestUserManager.ensure();
  await seedPlatformRoleUsers();
  scenario = await TestScenarioFactory.createBaseScenario({
    name: 'pr-support-flag',
    space: { settings: { privacy: { mode: SpacePrivacyMode.Private } } },
  });
  await setFlag(false);
});
base.afterAll(async () => {
  if (scenario) await TestScenarioFactory.cleanUpBaseScenario(scenario).catch(() => undefined);
});

const settingsTabs = (page: Page) => page.getByRole('tab', { name: /^(Layout|Community|Templates|Account)$/ });
const spaceName = (page: Page) => page.getByRole('textbox', { name: 'Space Name' });
const restricted = (page: Page) => page.getByRole('heading', { name: 'Access Restricted', level: 1 });

const asSupport = createPersonaTest(platformRoleEmail('PLATFORM_SUPPORT'));
asSupport.describe('PLATFORM_SUPPORT inside a private space', () => {
  asSupport.describe.configure({ mode: 'serial' });

  asSupport('flag OFF: no Settings link, and the settings URL bounces to About', async ({ page }) => {
    await page.goto(`${baseUrl}/${scenario.space.nameId}`);
    // A non-member lands on the space's About page (no dashboard for it).
    await expect(page.getByRole('heading', { name: /pr-support-flag/ }).first()).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole('link', { name: 'Settings' })).toHaveCount(0);
    await page.goto(`${baseUrl}/${scenario.space.nameId}/settings`);
    await expect(page).toHaveURL(/\/about(\?|$)/, { timeout: 20_000 });
    await expect(settingsTabs(page)).toHaveCount(0);
  });

  asSupport('flag ON: the Settings link is there and the settings page opens, editable', async ({ page }) => {
    await setFlag(true);
    await page.goto(`${baseUrl}/${scenario.space.nameId}`);
    await expect(page.getByRole('link', { name: 'Settings' })).toBeVisible({ timeout: 20_000 });
    await page.goto(`${baseUrl}/${scenario.space.nameId}/settings`);
    await expect(page.getByRole('tab', { name: 'Community' })).toBeVisible({ timeout: 20_000 });
    // The About tab edits in place: an editable Space Name field is the admin control.
    await expect(spaceName(page)).toBeEditable({ timeout: 15_000 });
  });

  asSupport('flag switched OFF again: the admin controls are gone on the next load', async ({ page }) => {
    await setFlag(false);
    await page.goto(`${baseUrl}/${scenario.space.nameId}/settings`);
    await expect(page).toHaveURL(/\/about(\?|$)/, { timeout: 20_000 });
  });
});

const asResourceAdmin = createPersonaTest(platformRoleEmail('PLATFORM_RESOURCE_ADMIN'));
asResourceAdmin('PLATFORM_RESOURCE_ADMIN: no space settings, whatever the support flag says', async ({ page }) => {
  await setFlag(true);
  await page.goto(`${baseUrl}/${scenario.space.nameId}/settings`);
  await expect(restricted(page).or(page.getByRole('heading', { name: 'About' }))).toBeVisible({ timeout: 20_000 });
  await expect(settingsTabs(page)).toHaveCount(0);
  await expect(spaceName(page)).toHaveCount(0);
});
