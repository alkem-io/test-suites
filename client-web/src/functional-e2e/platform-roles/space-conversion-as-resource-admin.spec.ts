// workspace#027 — platform role redesign. Manual checklist C4 (can), automated:
// Platform Resource Admin promotes a subspace to a top-level space from
// Conversions & Transfers. Disposable scenario; the promoted space is deleted
// by the scenario clean-up (it deletes by id, whatever the level).
import { expect, test as base, type Page } from '@playwright/test';
import { readSpace, TestUserManager } from '@alkemio/tests-lib';
import { createPersonaTest } from '../fixtures/authenticated-session.fixture';
import { must, sessionActor } from '../helpers/lib-actor.helper';
import { TestScenarioFactory, OrganizationWithSpaceModel } from '../helpers/scenario.helper';
import { platformRoleEmail, seedPlatformRoleUsers } from './platform-role-users.helper';

// CLIENT GAP: Administration → Conversions & Transfers is still on legacy GraphQL in the phoenix client
// (domain/platformAdmin/management/transfer/spaceConversion/useSpaceConversion → ConvertSpaceL1ToL0 from
// '@/core/apollo/generated/apollo-hooks'); Phoenix's schema has no space conversion mutation either
// (PHOENIX GAP: no convertSpace* in internal/adapter/graphql/schema).
base.skip(true, 'CLIENT GAP + PHOENIX GAP: space conversion (L1 → L0) is legacy-only');

const baseUrl = process.env.ALKEMIO_BASE_URL || 'http://localhost:3400';
let scenario: OrganizationWithSpaceModel;

base.beforeAll(async () => {
  base.setTimeout(120_000);
  await TestUserManager.ensure();
  await seedPlatformRoleUsers();
  scenario = await TestScenarioFactory.createBaseScenario({ name: 'pr-convert', space: { subspace: {} } });
});
base.afterAll(async () => {
  if (scenario) await TestScenarioFactory.cleanUpBaseScenario(scenario).catch(() => undefined);
});

/** The space's level as L0/L1/L2, from Phoenix's `depth`. */
const levelOf = async (page: Page, id: string) => {
  const node = must(await readSpace(id, await sessionActor(page)), 'read space level').node as { depth?: number };
  return `L${node?.depth ?? '?'}`;
};

const asResourceAdmin = createPersonaTest(platformRoleEmail('PLATFORM_RESOURCE_ADMIN'));
asResourceAdmin('promotes a subspace to a top-level space (L1 → L0)', async ({ page }) => {
  await page.goto(`${baseUrl}/admin/transfer`);
  const main = page.getByRole('main');
  // "Source URL" boxes, in page order: convert space is the FIRST.
  const source = main.getByRole('textbox', { name: 'Source URL', exact: true }).first();
  await source.fill(`${baseUrl}/${scenario.space.nameId}/challenges/${scenario.subspace.nameId}`);
  await source.press('Enter');
  await expect(main.getByText('Resolved level: L1')).toBeVisible({ timeout: 20_000 });
  expect(await levelOf(page, scenario.subspace.id)).toBe('L1');

  const converted = page.waitForResponse(
    r => r.url().includes('/graphql') && r.request().postDataJSON()?.operationName === 'ConvertSpaceL1ToL0'
  );
  await main.getByRole('button', { name: 'Promote to top-level space (L1 → L0)' }).click();
  const confirm = page.getByRole('alertdialog', { name: 'Confirm conversion' });
  await confirm.getByRole('button', { name: 'Convert Space' }).click();
  expect((await (await converted).json()).errors).toBeUndefined();
  await expect.poll(() => levelOf(page, scenario.subspace.id), { timeout: 15_000 }).toBe('L0');
});
