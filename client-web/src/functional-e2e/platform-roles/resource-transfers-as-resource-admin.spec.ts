// workspace#027 — platform role redesign. Manual checklist E15, automated:
// Platform Resource Admin OWNS the account-to-account transfers, and the
// "Conversions & Transfers" section is the only Administration section the role
// is given — so the transfers must actually be usable from it.
//
// Both tests work on DISPOSABLE fixtures (an organization with a space and an
// Innovation Pack, and a second organization as the target), so nothing real
// moves on the day the defects below are fixed and the transfers go through.
import { expect } from '@playwright/test';
import { readViewer, TestUser } from '@alkemio/tests-lib';
import { createInnovationPack, readOrganization } from '@alkemio/tests-lib/domain/organizations';
import { createPersonaTest } from '../fixtures/authenticated-session.fixture';
import { must } from '../helpers/lib-actor.helper';
import { createTestOrganization, grantHarnessPlanTo } from '../helpers/organization.helper';
import { TestScenarioFactory, OrganizationWithSpaceModel } from '../helpers/scenario.helper';
import { platformRoleEmail, seedPlatformRoleUsers } from './platform-role-users.helper';

// Phoenix (2026-12-07): organizations (`createOrganization`), innovation packs (`createCatalogue`) and
// account-to-account transfers (`transfer(id, account)`, client operation `NativeTransferResource`) are all served,
// and Administration → Conversions & Transfers is on the native API. The scenario's space is hosted on the platform
// admin's account (the legacy scenario's organization is a placeholder), so the pack is created on that account too.

const baseUrl = process.env.ALKEMIO_BASE_URL || 'http://localhost:3400';
const asResourceAdmin = createPersonaTest(platformRoleEmail('PLATFORM_RESOURCE_ADMIN'));

let scenario: OrganizationWithSpaceModel;
let target: { id: string; nameID: string; displayName: string };
let pack: { id: string; url: string };

asResourceAdmin.describe('PLATFORM_RESOURCE_ADMIN — transfers from the Administration section', () => {
  asResourceAdmin.describe.configure({ mode: 'serial' });

  asResourceAdmin.beforeAll(async () => {
    asResourceAdmin.setTimeout(180_000);
    await seedPlatformRoleUsers();
    scenario = await TestScenarioFactory.createBaseScenario({
      name: 'pr-transfer-ui',
      space: {},
    });
    const uid = Math.random().toString(36).slice(2, 8);
    const displayName = `pr-transfer-target-${uid}`;
    const org = await createTestOrganization({ displayName });
    target = { id: org.id, nameID: org.nameID, displayName };
    // A new organization's account has no Space entitlement: without a plan the transfer is refused ENTITLEMENT.
    const targetAccount = must(await readOrganization(org.id, TestUser.GLOBAL_ADMIN), 'read the target organization').node
      ?.account;
    if (!targetAccount) throw new Error('the target organization has no account');
    await grantHarnessPlanTo(targetAccount.id);
    const adminAccount = must(await readViewer(TestUser.GLOBAL_ADMIN), 'read the admin account').viewer.account;
    if (!adminAccount) throw new Error('the platform admin has no account');
    const created = must(
      await createInnovationPack(adminAccount.id, `pr-transfer-pack-${uid}`, TestUser.GLOBAL_ADMIN),
      'create the innovation pack'
    ).createCatalogue;
    if (!created.url) throw new Error('the innovation pack has no url');
    pack = { id: created.id, url: created.url };
  });

  // Nothing to delete: spaces cannot be deleted on Phoenix and the fixtures are run-unique. A space that DID move
  // now lives on the target organization's account.
  asResourceAdmin.afterAll(async () => {
    if (scenario) await TestScenarioFactory.cleanUpBaseScenario(scenario).catch(() => undefined);
  });

  asResourceAdmin('Transfer Space: a confirmed transfer is sent to the server', async ({ page }) => {
    // KNOWN DEFECT (027), server + client:
    //  - server: `Organization.account` / `User.account` resolve to null for
    //    this role (gated on the owner's UPDATE / READ_USER_PII, opened only to
    //    ACCOUNT_LICENSE_MANAGE holders), so the client never learns the target
    //    account's id — although the role holds TRANSFER_RESOURCE_ACCEPT on it;
    //  - client: `useTransferSpace.handleTransfer` then returns silently. The
    //    target resolves by name, Transfer is enabled, the confirm dialog opens
    //    and closes — and NO request is made, no error is shown.
    // Expected to fail until both are fixed — then this turns RED: delete it.
    // (The null-account / silent-return defect is fixed on develop; the
    // marker that expected this to fail turned red on 2026-10-06.)

    await page.goto(`${baseUrl}/admin/transfer`);
    const main = page.getByRole('main');
    const source = main.getByRole('textbox', { name: 'Source space URL (L0)' });
    await source.fill(`${baseUrl}/${scenario.space.nameId}`);
    await source.press('Enter');
    const owner = main.getByRole('textbox', { name: 'Target account URL (user or organisation)' });
    await owner.fill(`${baseUrl}/organization/${target.nameID}`);
    await owner.press('Enter');
    await expect(main.getByText(target.displayName, { exact: true })).toBeVisible({ timeout: 20_000 });

    const sent = page.waitForRequest(
      request =>
        request.url().includes('/graphql') &&
        request.postDataJSON()?.operationName === 'NativeTransferResource',
      { timeout: 10_000 }
    );
    await main.getByRole('button', { name: 'Transfer', exact: true }).click();
    const confirm = page.getByRole('alertdialog', { name: 'Confirm space transfer' });
    await confirm.getByRole('button', { name: 'Transfer', exact: true }).click();
    const response = await (await sent).response();
    expect((await response!.json()).errors, 'transfer errors').toBeUndefined();
  });

  // KNOWN DEFECT (027), client — recorded on test-suites#724 (T0-5), still true on Phoenix (re-run 2026-12-07,
  // client 60a2f211f): the hub / pack / VC cards pick the target account through a search the role may not run.
  // With the pack resolved ("Current account: admin alkemio"), typing the organization's name into "Target
  // account" shows "You don't have permission to search accounts." and offers no result — correctly refused by
  // the server (a Resource Admin may not list users or organizations), so the search can never find the target
  // for this role. The card now also has a "Target owner URL (user or organisation)" field, which this case does
  // not cover. Un-skip when the search stops depending on a listing the role cannot read.
  asResourceAdmin.skip('Transfer Innovation Pack: the target account can be found (test-suites#724)', async ({ page }) => {
    await page.goto(`${baseUrl}/admin/transfer`);
    const main = page.getByRole('main');
    // "Source URL" boxes, in page order: convert space, convert VC, hub, PACK, VC.
    const source = main.getByRole('textbox', { name: 'Source URL', exact: true }).nth(3);
    await source.fill(`${baseUrl}${pack.url}`);
    await source.press('Enter');
    const search = main.getByRole('searchbox', { name: 'Search users or organisations…' });
    await expect(search).toBeVisible({ timeout: 20_000 });
    await search.pressSequentially(target.displayName, { delay: 20 });
    await expect(page.getByText(/\(Organi[sz]ation\)/).filter({ hasText: target.displayName })).toBeVisible({
      timeout: 15_000,
    });
  });
});
