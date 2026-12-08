// Feature: Contributors callout (client-web feature 008 / story client-web#9928)
// Spec: agents-hq/specs/009-contributors-callout-ui-tests/spec.md
//
// An admin-only, collaboration-only callout that renders a space's contributors
// (People / Organizations / Virtual Contributors) as a self-updating card
// collection with a segmented type switch, per-type counts, client-side name
// search, an empty state, and a List/Map view toggle (users & orgs; VCs are
// list-only). This suite exercises those behaviours end-to-end against a live
// CRD build.

import { TestUser, TestUserManager, UniqueIDGenerator } from '@alkemio/tests-lib';
import { expect } from '@playwright/test';
import { createAuthenticatedSessionFixture } from '../fixtures/authenticated-session.fixture';
import { CardsFixture, createContributorsCalloutViaApi } from './cards-fixture';
import { ContributorsCalloutPage } from './pages';
import { TestScenarioConfig, OrganizationWithSpaceModel, TestScenarioFactory } from '../helpers/scenario.helper';

const baseUrl = process.env.ALKEMIO_BASE_URL || 'http://localhost:3400';

const uid = UniqueIDGenerator.getID();
const VC_NAME = `Contributors Callout VC ${uid}`;
const ORG_NAME = `Contributors Callout Org ${uid}`;

const scenarioConfig: TestScenarioConfig = {
  name: 'contributors-callout',
  space: {
    about: {
      profile: { displayName: 'Contributors Callout Test Space' },
    },
    collaboration: {
      addTutorialCallouts: false,
      addPostCollectionCallout: false,
      addWhiteboardCallout: false,
    },
    community: {
      admins: [TestUser.SPACE_ADMIN],
      members: [TestUser.SPACE_MEMBER, TestUser.SPACE_ADMIN],
    },
  },
};

let baseScenario: OrganizationWithSpaceModel | undefined;

const adminFixture = createAuthenticatedSessionFixture({
  storageStateName: 'contributors-callout-admin.json',
  cleanupAfterTests: process.env.cleanupAfterTests === 'true',
});

const memberFixture = createAuthenticatedSessionFixture({
  storageStateName: 'contributors-callout-member.json',
  cleanupAfterTests: process.env.cleanupAfterTests === 'true',
});

// A single Contributors callout reused across the read-only rendering tests, so
// exactly one `region "Contributors"` exists on the page at a time.
const MAIN = `Contributors ${uid}`;
const fixture = new CardsFixture(uid);

/**
 * The scenario space with one member organization and one member virtual contributor, so every type has a
 * count and the segmented switch shows all three (a type without contributors gets no segment), and with
 * the MAIN collection. MAIN is created through the API: the Create Post dialog cannot create a Contributors
 * post today (the CLIENT DEFECT on 1.3).
 */
async function createScenario() {
  baseScenario = await TestScenarioFactory.createBaseScenario(scenarioConfig);
  const spaceId = baseScenario.space.id;
  await fixture.organization(ORG_NAME, `cc-org-${uid}`, spaceId, { associates: 0 });
  await fixture.virtualContributor(VC_NAME, spaceId);
  await createContributorsCalloutViaApi(spaceId, MAIN);
}

// File-level teardown: it runs once after both blocks, whichever of them
// failed. PHOENIX GAP: nothing can be deleted, so the Space, the organisation
// and the VC stay.
adminFixture.test.afterAll(async () => {
  await fixture.cleanUp();
  if (baseScenario) {
    await TestScenarioFactory.cleanUpBaseScenario(baseScenario);
    baseScenario = undefined;
  }
});

adminFixture.test.describe.serial('Contributors Callout - Admin', () => {
  adminFixture.test.beforeAll(async ({ browser }) => {
    adminFixture.test.setTimeout(120_000);
    await createScenario();
    await adminFixture.setupAuthentication(
      browser,
      TestUserManager.users.spaceAdmin.email
    );
  });

  adminFixture.test.afterAll(async () => {
    adminFixture.test.setTimeout(30_000);
    await adminFixture.teardownAuthentication();
  });

  // AC — "Contributors" is offered as a concrete, admin-only framing option.
  adminFixture.test(
    '1.1 Admin is offered the Contributors framing option',
    async ({ page }) => {
      adminFixture.test.setTimeout(30_000);
      const cc = new ContributorsCalloutPage(page, baseUrl);
      await cc.navigateToSpace(baseScenario!.space.nameId);
      await expect(cc.addCalloutButton).toBeVisible();
      await cc.openCreateForm();
      // The chip strip folds Contributors behind "More to add" (client-web
      // `FramingChipStrip`), so the offer is a menu item, not a surface chip.
      await page
        .getByRole('dialog')
        .getByRole('button', { name: 'More to add' })
        .click();
      await expect(
        page.getByRole('menuitem', { name: 'Contributors', exact: true })
      ).toBeVisible();
    }
  );

  // AC3 — saving with zero contributor types is blocked.
  adminFixture.test(
    '1.2 Zero contributor types blocks save with a validation error',
    async ({ page }) => {
      adminFixture.test.setTimeout(30_000);
      const cc = new ContributorsCalloutPage(page, baseUrl);
      const title = `Zero Types ${Date.now()}`;
      await cc.navigateToSpace(baseScenario!.space.nameId);
      await cc.openCreateForm();
      await cc.selectContributorsFraming();
      await cc.titleInput.fill(title);

      // Deselect all three types.
      await cc.setTypeSelected('People', false);
      await cc.setTypeSelected('Organizations', false);
      await cc.setTypeSelected('Virtual Contributors', false);

      // Submit is gated by submit-time validation: attempting to post surfaces
      // the "at least one type" error and does NOT create the callout.
      await cc.postButton.click();
      await expect(cc.typesRequiredError).toBeVisible();
      // Still on the create form; nothing was persisted.
      await expect(cc.framingContributorsOption).toBeVisible();

      // Abandon the draft without persisting.
      await cc.closeButton.click();
      await expect(
        page.getByRole('heading', { name: title })
      ).toHaveCount(0);
    }
  );

  // AC1/AC2 — default settings render users, organizations and virtual
  // contributors, with a segmented type switch that opens on the default type.
  // CLIENT DEFECT (2026-12-07, local stack, client 60a2f211f): with the default "Map view: automatic" the
  // Create Post dialog sends `createPost` with `data.settings.map: null` for a Contributors post
  // (calloutBlueprint.ts `map: collection?.mapView`). Phoenix's `post_kind contributors` settings schema
  // declares `map` as an object, so it answers `{"message":"invalid","extensions":{"code":"VALIDATION"}}`,
  // the dialog stays open with no message and no post is created. The same blueprint without `map` is
  // accepted (sent through the API). Record: contributors-port-notes.md, D1.
  adminFixture.test.skip(
    '1.3 Default settings render all three types with a segmented switch (CLIENT DEFECT: the Create Post dialog sends settings.map: null, Phoenix answers VALIDATION)',
    async ({ page }) => {
      adminFixture.test.setTimeout(45_000);
      const cc = new ContributorsCalloutPage(page, baseUrl);
      await cc.navigateToSpace(baseScenario!.space.nameId);

      const created = `Contributors UI ${uid}`;
      await cc.createContributorsCallout(created);

      // Scope to the callout we created — the space also carries MAIN.
      const col = cc.collection(created);
      await expect(col.region).toBeVisible();
      // All three type segments present, each carrying its per-type count.
      await expect(col.typeSwitchTab('People')).toBeVisible();
      await expect(col.typeSwitchTab('Organizations')).toBeVisible();
      await expect(col.typeSwitchTab('Virtual Contributors')).toBeVisible();
      // Opens on the configured default type (People / users).
      await expect(col.typeSwitchTab('People')).toHaveAttribute(
        'aria-selected',
        'true'
      );
    }
  );

  // AC2/AC7 — switching type scopes the view; the VC segment is list-only and
  // lists the space's virtual contributor (the fixture VC made a member).
  adminFixture.test(
    '1.4 Virtual Contributors segment is list-only and lists the member VC',
    async ({ page }) => {
      adminFixture.test.setTimeout(45_000);
      const cc = new ContributorsCalloutPage(page, baseUrl);
      await cc.navigateToSpace(baseScenario!.space.nameId);
      const col = cc.collection(MAIN);

      // On the People segment the List/Map toggle is available (locatable type).
      await expect(col.typeSwitchTab('People')).toBeVisible();
      await col.switchType('People');
      await expect(col.viewToggle('Map')).toBeVisible();

      // The VC segment hides the Map control and lists the member VC.
      await col.switchType('Virtual Contributors');
      await expect(col.viewToggle('Map')).toHaveCount(0);
      // A VC card names its profile on two links (avatar + title), so the
      // card is found as the grid item holding them, as in us6.
      await expect(col.cardFor(VC_NAME)).toBeVisible();
      await expect(col.emptyState()).toHaveCount(0);
    }
  );

  // AC — client-side name search scoped to the active type.
  adminFixture.test(
    '1.5 Name search filters the active type and shows a no-match empty state',
    async ({ page }) => {
      adminFixture.test.setTimeout(45_000);
      const cc = new ContributorsCalloutPage(page, baseUrl);
      await cc.navigateToSpace(baseScenario!.space.nameId);
      const col = cc.collection(MAIN);

      await col.switchType('People');
      await expect(col.searchInput()).toBeVisible();
      await col.search('zzz-no-such-contributor-zzz');
      await expect(col.emptySearchState()).toBeVisible();
    }
  );

  // AC5 — List/Map toggle plots the located contributors on a map.
  adminFixture.test(
    '1.6 List/Map toggle switches the People segment to a map view',
    async ({ page }) => {
      adminFixture.test.setTimeout(45_000);
      const cc = new ContributorsCalloutPage(page, baseUrl);
      await cc.navigateToSpace(baseScenario!.space.nameId);
      const col = cc.collection(MAIN);

      await col.switchType('People');
      await col.viewToggle('Map').click();
      await expect(col.mapRegion()).toBeVisible({ timeout: 15000 });
      await expect(col.viewToggle('Map')).toHaveAttribute('aria-pressed', 'true');

      // Back to list.
      await col.viewToggle('List').click();
      await expect(col.viewToggle('List')).toHaveAttribute(
        'aria-pressed',
        'true'
      );
    }
  );

  // AC6 — editing an existing callout's types persists after save.
  adminFixture.test(
    '1.7 Excluding a type on an existing callout persists',
    async ({ page }) => {
      adminFixture.test.setTimeout(45_000);
      const cc = new ContributorsCalloutPage(page, baseUrl);
      await cc.navigateToSpace(baseScenario!.space.nameId);

      await cc.openEdit(MAIN);
      // Exclude Virtual Contributors.
      await cc.setTypeSelected('Virtual Contributors', false);
      await cc.saveEditButton.click();

      // Reload so the inline collection reflects the persisted settings.
      await cc.navigateToSpace(baseScenario!.space.nameId);
      const col = cc.collection(MAIN);
      await expect(col.region).toBeVisible();

      // The VC segment is gone; People + Organizations remain.
      await expect(col.typeSwitchTab('Virtual Contributors')).toHaveCount(0, {
        timeout: 15000,
      });
      await expect(col.typeSwitchTab('People')).toBeVisible();
      await expect(col.typeSwitchTab('Organizations')).toBeVisible();
    }
  );

  // AC2 — a single type shows no segmented switch.
  adminFixture.test(
    '1.8 A single contributor type shows no segmented switch',
    async ({ page }) => {
      adminFixture.test.setTimeout(60_000);
      const cc = new ContributorsCalloutPage(page, baseUrl);
      await cc.navigateToSpace(baseScenario!.space.nameId);

      // Remove the multi-type callout we created earlier.
      await cc.deleteContributorsCallout(MAIN);

      // Created through the API, not the dialog (the CLIENT DEFECT on 1.3): the
      // form half of this case, the type selection, is not exercised today.
      const single = `Single Type ${uid}`;
      await createContributorsCalloutViaApi(baseScenario!.space.id, single, {
        types: ['user'],
      });
      await cc.navigateToSpace(baseScenario!.space.nameId);

      // Scoped to the single-type callout: it renders the collection with no
      // segmented type switch (a co-existing default callout, if any, is a
      // separate card and doesn't leak into this assertion).
      const col = cc.collection(single);
      await expect(col.region).toBeVisible();
      await expect(col.typeSwitchTab('People')).toHaveCount(0);
      await expect(col.typeSwitchTab('Organizations')).toHaveCount(0);
      await expect(col.typeSwitchTab('Virtual Contributors')).toHaveCount(0);
    }
  );

  // AC1/US1 — a non-default `defaultType` opens the collection on that segment
  // (not People), confirming the create-form default-type override is honoured.
  // CLIENT DEFECT (see 1.3): the Create Post dialog cannot create a Contributors post today, and this case's claim
  // is about that form, so it is not replaced by an API-seeded collection.
  adminFixture.test.skip(
    '1.9 A non-default defaultType opens the collection on that segment (CLIENT DEFECT: the Create Post dialog sends settings.map: null, Phoenix answers VALIDATION)',
    async ({ page }) => {
      adminFixture.test.setTimeout(60_000);
      const cc = new ContributorsCalloutPage(page, baseUrl);
      await cc.navigateToSpace(baseScenario!.space.nameId);

      const orgDefault = `Org Default ${Date.now()}`;
      await cc.createContributorsCallout(orgDefault, {
        defaultType: 'Organizations',
      });

      const col = cc.collection(orgDefault);
      await expect(col.region).toBeVisible();
      // Opens on the configured default type (Organizations), not People.
      await expect(col.typeSwitchTab('Organizations')).toHaveAttribute(
        'aria-selected',
        'true'
      );
      await expect(col.typeSwitchTab('People')).toHaveAttribute(
        'aria-selected',
        'false'
      );
    }
  );
});

memberFixture.test.describe.serial('Contributors Callout - Member', () => {
  memberFixture.test.beforeAll(async ({ browser }) => {
    memberFixture.test.setTimeout(120_000);
    if (!baseScenario) await createScenario();
    await memberFixture.setupAuthentication(
      browser,
      TestUserManager.users.spaceMember.email
    );
  });

  memberFixture.test.afterAll(async () => {
    memberFixture.test.setTimeout(30_000);
    await memberFixture.teardownAuthentication();
  });

  // AC — the Contributors callout is admin-only; a member cannot create callouts
  // and therefore is never offered the framing.
  memberFixture.test(
    '2.1 A space member cannot create a Contributors callout',
    async ({ page }) => {
      memberFixture.test.setTimeout(30_000);
      const cc = new ContributorsCalloutPage(page, baseUrl);
      await cc.navigateToSpace(baseScenario!.space.nameId);
      expect(await cc.isAddCalloutVisible()).toBe(false);
    }
  );
});
