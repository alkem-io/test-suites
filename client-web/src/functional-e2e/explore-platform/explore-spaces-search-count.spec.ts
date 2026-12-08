// spec: client-web/src/functional-e2e/explore-platform/explore-spaces-search-count-test-plan.md
//
// The Spaces explorer (/spaces) states how many Spaces and Subspaces match a
// search: the server's exact `spaceResults.total` for what the user may see,
// narrowed by the Type filter on the server. Privacy still filters in the
// browser, so with it set the line names the terms without a number.
//
// @local-stack: needs Elasticsearch (re-ingested here), which the shared test
// cluster does not provide.

import { BrowserContext, expect, Page } from '@playwright/test';
import { Audience, setSpaceAudience, TestUser, TestUserManager, UniqueIDGenerator, type GraphqlActor, type GraphqlResult } from '@alkemio/tests-lib';
import {
  createAuthenticatedSessionFixture,
  ensurePersonaState,
} from '../fixtures/authenticated-session.fixture';
import { must } from '../helpers/lib-actor.helper';
import { SpacePrivacyMode, TestScenarioConfig, TestScenarioFactory, OrganizationWithSpaceModel } from '../helpers/scenario.helper';

const { test, setupAuthentication, teardownAuthentication } =
  createAuthenticatedSessionFixture({
    storageStateName: 'explore-spaces-search-count.json',
  });

const baseUrl = process.env.ALKEMIO_BASE_URL || 'http://localhost:3400';

// A run-unique word in every display name ("l0-<word>-…", "l1-<word>",
// "l2-<word>"): the search matches this file's three spaces and nothing else.
const word = `srchcnt${UniqueIDGenerator.getID()}`;

const scenarioConfig: TestScenarioConfig = {
  name: word,
  space: {
    collaboration: { addTutorialCallouts: false },
    settings: { privacy: { mode: SpacePrivacyMode.Public } },
    // A member of the Space only, so "My Spaces" keeps one card of three.
    community: { members: [TestUser.SPACE_MEMBER] },
    subspace: {
      subspace: {},
    },
  },
};

let baseScenario: OrganizationWithSpaceModel;

const setSubspacePrivacy = async (mode: SpacePrivacyMode) =>
  must(
    await setSpaceAudience(
      baseScenario.subspace.id,
      mode === SpacePrivacyMode.Public ? Audience.Public : Audience.Restricted,
      TestUser.GLOBAL_ADMIN
    ),
    `set the subspace ${mode}`
  );

/**
 * PHOENIX GAP: GraphQL `search` is not served (WP-SRCH1 pending) and there is no
 * search ingest to trigger, so these stand-ins only keep the walk's shape; the
 * describe below is skipped until Phoenix serves search.
 */
const searchIngestTimeoutMs = () => 120_000;
const ingestSearchFromScratch = async (): Promise<GraphqlResult<unknown>> => {
  throw new Error('PHOENIX GAP: no search ingest (WP-SRCH1)');
};
const searchSpacesAndSubspaces = async (
  _terms: string[],
  _actor: GraphqlActor = TestUser.GLOBAL_ADMIN
): Promise<GraphqlResult<{ search: { spaceResults: { total: number } } }>> => {
  throw new Error('PHOENIX GAP: GraphQL search is not served (WP-SRCH1)');
};

const searchFor = async (page: Page) => {
  await page.goto(`${baseUrl}/spaces`);
  const searchBox = page.getByRole('textbox', { name: 'Search spaces...' });
  await searchBox.fill(word);
  await searchBox.press('Enter');
};

const results = (page: Page) =>
  page.getByRole('list', { name: 'spaces', exact: true }).getByRole('listitem');

/** The result card titled with the Space's display name (its <h3>). */
const card = (page: Page, displayName: string) =>
  results(page).getByRole('heading', {
    level: 3,
    name: displayName,
    exact: true,
  });

const l0Name = () => baseScenario.space.about.profile.displayName;
const l1Name = () => baseScenario.subspace.about.profile.displayName;

const chooseFilter = async (page: Page, option: string) => {
  await page.getByRole('button', { name: /filters/i }).click();
  const menu = page.getByRole('menu');
  await menu
    .getByRole('menuitemcheckbox', { name: option, exact: true })
    .click();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
};

test.describe('Explore Spaces - search count', { tag: '@local-stack' }, () => {
  // PHOENIX GAP: the Spaces explorer's server-side search (GraphQL `search`,
  // spaceResults.total) is not served by Phoenix yet (WP-SRCH1).
  test.skip(true, 'PHOENIX GAP: GraphQL search is not served (WP-SRCH1)');
  test.beforeAll(async ({ browser }) => {
    test.setTimeout(120_000 + searchIngestTimeoutMs());
    baseScenario = await TestScenarioFactory.createBaseScenario(scenarioConfig);
    expect(baseScenario.scenarioSetupSucceeded).toBeTruthy();
    await setSubspacePrivacy(SpacePrivacyMode.Public);

    must(await ingestSearchFromScratch(), 'start the search ingest');
    // The ingest runs on after the call returns: wait until it has indexed
    // the three spaces.
    await expect
      .poll(
        async () =>
          (await searchSpacesAndSubspaces([word])).data?.search.spaceResults
            .total,
        { timeout: searchIngestTimeoutMs(), intervals: [5_000] }
      )
      .toBe(3);

    await setupAuthentication(
      browser,
      TestUserManager.users.nonSpaceMember.email
    );
  });

  test.afterAll(async () => {
    await teardownAuthentication();
    await TestScenarioFactory.cleanUpBaseScenario(baseScenario);
  });

  test('states how many Spaces and Subspaces match the search', async ({
    page,
  }) => {
    await searchFor(page);

    await expect(
      page.getByText(`3 spaces matching “${word}”`, { exact: true })
    ).toBeVisible();
    await expect(results(page)).toHaveCount(3);
  });

  test('counts only Subspaces when Type is "Subspaces only"', async ({
    page,
  }) => {
    await searchFor(page);
    await expect(
      page.getByText(`3 spaces matching “${word}”`, { exact: true })
    ).toBeVisible();

    await chooseFilter(page, 'Subspaces only');

    await expect(
      page.getByText(`2 spaces matching “${word}”`, { exact: true })
    ).toBeVisible();
    await expect(results(page)).toHaveCount(2);
  });

  test('names the terms without a number while Privacy filters the results', async ({
    page,
  }) => {
    await searchFor(page);
    await expect(
      page.getByText(`3 spaces matching “${word}”`, { exact: true })
    ).toBeVisible();

    await chooseFilter(page, 'Public only');

    // Positive control: the filtered results are on screen.
    await expect(results(page)).toHaveCount(3);
    await expect(
      page.getByText(`Spaces matching “${word}”`, { exact: true })
    ).toBeVisible();
    await expect(page.getByText(/\d+ spaces? matching/)).toHaveCount(0);
  });

  test('names the terms without a number while Membership filters the results', async ({
    browser,
  }) => {
    // space.member belongs to the Space only: under "My Spaces" one card of
    // three is left, so the server's total (3) would be wrong there.
    const memberContext = await browser.newContext({
      storageState: await ensurePersonaState(
        browser,
        TestUserManager.users.spaceMember.email
      ),
    });
    try {
      const memberPage = await memberContext.newPage();
      await searchFor(memberPage);
      // Positive control: the member is counted all three before filtering.
      await expect(
        memberPage.getByText(`3 spaces matching “${word}”`, { exact: true })
      ).toBeVisible();
      await expect(results(memberPage)).toHaveCount(3);

      await chooseFilter(memberPage, 'My Spaces');

      await expect(results(memberPage)).toHaveCount(1);
      await expect(
        memberPage.getByText(`Spaces matching “${word}”`, { exact: true })
      ).toBeVisible();
      await expect(memberPage.getByText(/\d+ spaces? matching/)).toHaveCount(0);
    } finally {
      await memberContext.close();
    }
  });

  test('hides a private Subspace under Public only', async ({ browser }) => {
    // The admin sees the private Subspace, so Public only has something to
    // hide; the non-member session above would not see it at all.
    let adminContext: BrowserContext | undefined;
    await setSubspacePrivacy(SpacePrivacyMode.Private);
    try {
      adminContext = await browser.newContext({
        storageState: await ensurePersonaState(
          browser,
          TestUserManager.users.globalAdmin.email
        ),
      });
      const adminPage = await adminContext.newPage();
      await searchFor(adminPage);
      // Positive control: all three are shown before filtering.
      await expect(
        adminPage.getByText(`3 spaces matching “${word}”`, { exact: true })
      ).toBeVisible();
      await expect(results(adminPage)).toHaveCount(3);
      await expect(card(adminPage, l1Name())).toBeVisible();

      await chooseFilter(adminPage, 'Public only');

      // The private Subspace is hidden and the public Space stays. Its own
      // Subspace may go with it, depending on how privacy is inherited, so
      // that card is not asserted either way.
      await expect(card(adminPage, l1Name())).toHaveCount(0);
      await expect(card(adminPage, l0Name())).toBeVisible();
      await expect(
        adminPage.getByText(`Spaces matching “${word}”`, { exact: true })
      ).toBeVisible();
    } finally {
      await adminContext?.close();
      await setSubspacePrivacy(SpacePrivacyMode.Public);
    }
  });

  test('counts only what the user may see when a Subspace is private', async ({
    page,
  }) => {
    await setSubspacePrivacy(SpacePrivacyMode.Private);
    try {
      // The admin still finds all three: the index is unchanged.
      const asAdmin = must(
        await searchSpacesAndSubspaces([word], TestUser.GLOBAL_ADMIN),
        'search as the admin'
      );
      expect(asAdmin.search.spaceResults.total).toBe(3);

      await searchFor(page);

      await expect(
        page.getByText(`1 space matching “${word}”`, { exact: true })
      ).toBeVisible();
      await expect(results(page)).toHaveCount(1);
      // The one card is the public Space, not the private Subspace.
      await expect(card(page, l0Name())).toBeVisible();
      await expect(
        page.getByRole('button', { name: /load more/i })
      ).toHaveCount(0);
    } finally {
      await setSubspacePrivacy(SpacePrivacyMode.Public);
    }
  });
});
