// spec: client-web/src/functional-e2e/search/search-test-plan.md
// workspace#147-search-category-filters (client-web#10871): the search
// overlay's category sidebar filters the results (All first), marks the
// selected filter and the section in view, loads a section automatically three
// times and then offers Load more, and counts every category from real totals.
//
// @local-stack: search reads Elasticsearch, which the shared test cluster does
// not run. server-go indexes asynchronously and no lib search read exists for
// it, so beforeAll waits through the UI until this run's fixtures are found.
//
// Default (not serial) mode on one worker: the cases share the beforeAll
// fixture, and a failed case restarts the worker, which seeds again under a new
// run word.

import { expect, test, type Locator, type Page } from '@playwright/test';
import { registerTestUser, TestUser, TestUserManager, UniqueIDGenerator } from '@alkemio/tests-lib';
import { parkActor } from '@alkemio/tests-lib/domain/organizations';
import { must } from '../helpers/lib-actor.helper';
import { createTestOrganization } from '../helpers/organization.helper';
import { SpacePrivacyMode, TestScenarioFactory, type OrganizationWithSpaceModel } from '../helpers/scenario.helper';
import { baseUrl, openPersonaPage, teardownScenario, type PersonaPage } from '../helpers/space-access.helper';
import { openGlobalSearch, phasesOf, removeTerm, resultsPane, searchTerm, seedPost } from './search.helpers';

const POSTS = 24;
const USERS = 5;
const ORGANISATIONS = 6;
/** The cards a section holds by itself (its first page of 4, then three automatic pages) before it offers Load more. */
const AUTO_LOADED = 16;
/** The sidebar entries, in order. */
const ENTRIES = ['All', 'Spaces', 'Posts', 'Responses', 'Users', 'Organisations'] as const;
type Entry = (typeof ENTRIES)[number];
/** The sections this fixture has results in, in order (no Space and no response carries the word). */
const SHOWN = ['Posts', 'Users', 'Organisations'] as const;

/**
 * Fixture, per worker (the viewer is the global admin, read-only):
 *   5 throwaway users "<word> User NN", 6 organisations "SF <word> organisation NN",
 *   one PUBLIC Space whose names do not carry the word, with 24 posts "SF <word> post NN" in its first tab.
 */
let word = '';
let space: OrganizationWithSpaceModel | undefined;
const userIds: string[] = [];
const organisationIds: string[] = [];
let viewer: PersonaPage | undefined;
/** `variables.input` of every SearchOverlay request the viewer's page sent, in order. */
const overlayInputs: { cursors?: Record<string, string> }[] = [];

const nn = (index: number) => String(index + 1).padStart(2, '0');

const categoryNav = (dialog: Locator): Locator =>
  dialog.getByRole('navigation', { name: 'Result categories', exact: true });

/** A sidebar entry (or small-screen pill): its label, then its count. */
const entry = (dialog: Locator, label: Entry): Locator =>
  categoryNav(dialog).getByRole('button', { name: new RegExp(`^${label}\\s*\\d+$`) });

const section = (dialog: Locator, label: (typeof SHOWN)[number]): Locator =>
  resultsPane(dialog).getByRole('region', { name: `${label} results`, exact: true });

const shownSections = (dialog: Locator): Locator => resultsPane(dialog).getByRole('region');

const loadMore = (dialog: Locator): Locator =>
  section(dialog, 'Posts').getByRole('button', { name: 'Load more', exact: true });

/** The entries whose `attribute` is "true", in sidebar order. */
const markedEntries = async (dialog: Locator, attribute: 'aria-pressed' | 'aria-current'): Promise<Entry[]> => {
  const marked: Entry[] = [];
  for (const label of ENTRIES) {
    if ((await entry(dialog, label).getAttribute(attribute)) === 'true') marked.push(label);
  }
  return marked;
};

const scrollTop = (dialog: Locator): Promise<number> => resultsPane(dialog).evaluate(pane => pane.scrollTop);

const scrollToTop = (dialog: Locator): Promise<void> =>
  resultsPane(dialog).evaluate(pane => {
    pane.scrollTop = 0;
  });

const scrollToEnd = (dialog: Locator): Promise<void> =>
  resultsPane(dialog).evaluate(pane => {
    pane.scrollTop = pane.scrollHeight;
  });

/** Searches the run word again (a fresh request: the overlay does not cache). */
const resubmit = async (dialog: Locator): Promise<void> => {
  await removeTerm(dialog, word);
  await searchTerm(dialog, word);
};

/** Every sidebar entry's count for this run's fixture. */
const COUNTS: Record<Entry, number> = {
  All: POSTS + USERS + ORGANISATIONS,
  Spaces: 0,
  Posts: POSTS,
  Responses: 0,
  Users: USERS,
  Organisations: ORGANISATIONS,
};

/**
 * Searches again until every entry reads its total: contributor indexing may lag the readiness signal. Each case that
 * counts users or organisations calls it after its own first assertion, so none depends on an earlier case.
 */
const settleTotals = async (dialog: Locator): Promise<void> => {
  await expect(async () => {
    await resubmit(dialog);
    await expect(categoryNav(dialog).getByRole('button')).toHaveText(
      ENTRIES.map(label => new RegExp(`^${label}\\s*${COUNTS[label]}$`))
    );
  }).toPass();
};

/** From /home (unscoped): opens the overlay and searches the run word. */
const openResults = async (page: Page): Promise<Locator> => {
  await page.goto(`${baseUrl}/home`);
  const dialog = await openGlobalSearch(page);
  await searchTerm(dialog, word);
  await expect(section(dialog, 'Posts')).toBeVisible();
  return dialog;
};

/**
 * The entry FR-004 marks in view while All is selected: the last section when the pane is at its bottom, else the
 * last section whose top is at or above the pane's top + 120px, else All.
 */
const entryInView = async (dialog: Locator): Promise<Entry> => {
  const pane = resultsPane(dialog);
  if (await pane.evaluate(el => el.scrollTop + el.clientHeight >= el.scrollHeight - 1)) return SHOWN[SHOWN.length - 1];
  const paneTop = (await pane.boundingBox())!.y;
  let inView: Entry = 'All';
  for (const label of SHOWN) {
    if ((await section(dialog, label).boundingBox())!.y <= paneTop + 120) inView = label;
  }
  return inView;
};

const bestEffort = async (what: string, step: () => Promise<unknown>): Promise<void> => {
  try {
    await step();
  } catch (error) {
    console.warn(`[teardown] ${what}:`, error);
  }
};

test.describe('Search category filters', { tag: '@local-stack' }, () => {
  test.beforeAll(async ({ browser }) => {
    test.setTimeout(300_000);
    word = `jfilt${UniqueIDGenerator.getID()}`;

    for (let i = 0; i < USERS; i++) {
      const user = await registerTestUser({ name: { first: word, last: `User ${nn(i)}` } });
      userIds.push(user.id);
    }
    for (let i = 0; i < ORGANISATIONS; i++) {
      const organisation = await createTestOrganization({ displayName: `SF ${word} organisation ${nn(i)}` });
      organisationIds.push(organisation.id);
    }
    space = await TestScenarioFactory.createBaseScenario({
      name: `sf-space-${UniqueIDGenerator.getID()}`,
      space: {
        collaboration: { addTutorialCallouts: false },
        settings: { privacy: { mode: SpacePrivacyMode.Public } },
      },
    });
    expect(space.scenarioSetupSucceeded, 'seed the Space').toBe(true);
    const firstTab = (await phasesOf(space.space.id))[0].displayName;
    for (let i = 0; i < POSTS; i++) {
      await seedPost(space.space.id, `SF ${word} post ${nn(i)}`, firstTab);
    }

    viewer = await openPersonaPage(browser, TestUserManager.users.globalAdmin.email);
    const page = viewer.page;
    await page.setViewportSize({ width: 1440, height: 900 });
    page.on('request', request => {
      const body = request.postData();
      if (request.url().includes('graphql') && body?.includes('"SearchOverlay"')) {
        overlayInputs.push(JSON.parse(body).variables.input);
      }
    });

    // Readiness, on signals the develop client shows too: Posts reads 24 and a contributor card carries the word.
    const dialog = await openGlobalSearch(page);
    await searchTerm(dialog, word);
    // Each attempt searches again: the first answers may predate the indexing.
    await expect(async () => {
      await resubmit(dialog);
      await expect(entry(dialog, 'Posts')).toHaveText(new RegExp(`^Posts\\s*${POSTS}$`));
      await expect(
        resultsPane(dialog)
          .getByRole('region', { name: /^(Users|Organisations) results$/ })
          .getByRole('listitem')
          .filter({ hasText: word })
          .first()
      ).toBeVisible();
    }).toPass();
  });

  // Runs after a failed beforeAll too; every step is attempted.
  test.afterAll(async () => {
    await bestEffort('close the viewer', async () => viewer?.close());
    // The Space and its posts stay: client-web runs leave Space deletion off (see teardownScenario). The run word keeps
    // them out of every later run's counts.
    await bestEffort('tear the scenario down', () => teardownScenario(space));
    for (const id of [...organisationIds, ...userIds]) {
      await bestEffort(`park ${id}`, async () => must(await parkActor(id, TestUser.GLOBAL_ADMIN), `parkActor(${id})`));
    }
  });

  test('SF-1 — the sidebar lists All first, selected, and every category with its real total', async () => {
    const dialog = await openResults(viewer!.page);

    await expect(categoryNav(dialog).getByRole('button')).toHaveText(
      ENTRIES.map(label => new RegExp(`^${label}\\s*\\d+$`))
    );
    await expect.poll(() => markedEntries(dialog, 'aria-pressed')).toEqual(['All']);

    await settleTotals(dialog);
    await expect(entry(dialog, 'Spaces')).toBeDisabled();
    await expect(entry(dialog, 'Responses')).toBeDisabled();
    await expect(entry(dialog, 'Users')).toBeEnabled();
    await expect(entry(dialog, 'Organisations')).toBeEnabled();
  });

  test('SF-2 — selecting Users four times shows only Users and loads no further posts; All and Organisations filter from the top (#10871)', async () => {
    const dialog = await openResults(viewer!.page);

    await entry(dialog, 'Users').click();
    await expect(shownSections(dialog)).toHaveCount(1);
    // The filter is kept across the new search, so Users stays the only section.
    await settleTotals(dialog);
    await expect(shownSections(dialog)).toHaveCount(1);
    // The window opens after the first selection: until then the All view may still load Posts pages of its own.
    const sinceUsers = overlayInputs.length;
    for (let i = 0; i < 3; i++) await entry(dialog, 'Users').click();
    await expect(shownSections(dialog)).toHaveCount(1);
    await expect(section(dialog, 'Users').getByRole('listitem').filter({ hasText: word })).toHaveCount(USERS);
    // Read only now: the fifth card took a request round trip after the selections.
    const postPages = overlayInputs
      .slice(sinceUsers)
      .filter(input => input.cursors && ('COLLABORATION_TOOLS' in input.cursors || 'FRAMINGS' in input.cursors));
    expect(postPages, 'Posts pages asked while Users was selected').toEqual([]);

    await entry(dialog, 'All').click();
    await expect(shownSections(dialog)).toHaveCount(SHOWN.length);
    for (const label of SHOWN) await expect(section(dialog, label)).toBeVisible();

    // Precondition: the All view overflows the pane at 1440x900.
    await scrollToEnd(dialog);
    await expect.poll(() => scrollTop(dialog)).toBeGreaterThan(0);
    await entry(dialog, 'Organisations').click();
    await expect(shownSections(dialog)).toHaveCount(1);
    await expect(section(dialog, 'Organisations')).toBeVisible();
    await expect.poll(() => scrollTop(dialog)).toBe(0);
  });

  test('SF-3 — with All selected the in-view marker follows the scroll while All stays selected; a category carries both', async () => {
    const dialog = await openResults(viewer!.page);

    await expect(entry(dialog, 'All')).toHaveAttribute('aria-pressed', 'true');
    await expect(entry(dialog, 'All')).toHaveAttribute('aria-current', 'true');
    await settleTotals(dialog);

    // Reach the auto-load bound first, so nothing grows without a scroll event during the marker checks.
    await expect(async () => {
      await section(dialog, 'Posts').getByRole('listitem').last().scrollIntoViewIfNeeded();
      await scrollToEnd(dialog);
      expect(await section(dialog, 'Posts').getByRole('listitem').count()).toBe(AUTO_LOADED);
      expect(await section(dialog, 'Users').getByRole('listitem').count()).toBe(USERS);
      expect(await section(dialog, 'Organisations').getByRole('listitem').count()).toBe(ORGANISATIONS);
    }).toPass();

    // Mid-scroll: the Posts section's top 200px above the pane's top.
    await scrollToTop(dialog);
    const paneTop = (await resultsPane(dialog).boundingBox())!.y;
    const postsTop = (await section(dialog, 'Posts').boundingBox())!.y;
    await resultsPane(dialog).evaluate((pane, by) => {
      pane.scrollTop += by;
    }, postsTop - paneTop + 200);
    await expect(async () => {
      expect(await markedEntries(dialog, 'aria-current')).toEqual([await entryInView(dialog)]);
      expect(await markedEntries(dialog, 'aria-pressed')).toEqual(['All']);
    }).toPass();

    // Bottom: the last, short section is marked. Late pages can grow the pane, so scroll again on each attempt.
    await expect(async () => {
      await scrollToEnd(dialog);
      expect(await markedEntries(dialog, 'aria-current')).toEqual(['Organisations']);
    }).toPass();

    await scrollToTop(dialog);
    await expect.poll(() => markedEntries(dialog, 'aria-current')).toEqual(['All']);

    await entry(dialog, 'Posts').click();
    await expect.poll(() => markedEntries(dialog, 'aria-pressed')).toEqual(['Posts']);
    await expect.poll(() => markedEntries(dialog, 'aria-current')).toEqual(['Posts']);
  });

  test('SF-4 — Posts loads automatically up to 16, then only through Load more until the last page', async () => {
    const dialog = await openResults(viewer!.page);
    await entry(dialog, 'Posts').click();
    const cards = section(dialog, 'Posts').getByRole('listitem');

    await expect(async () => {
      await scrollToEnd(dialog);
      expect(await cards.count()).toBeGreaterThanOrEqual(AUTO_LOADED);
    }).toPass();
    await expect(loadMore(dialog)).toBeVisible();
    await expect(cards).toHaveCount(AUTO_LOADED);

    await loadMore(dialog).click();
    await expect(cards).toHaveCount(20);
    await loadMore(dialog).click();
    await expect(cards).toHaveCount(POSTS);
    await expect(loadMore(dialog)).toHaveCount(0);
  });

  test('SF-5 — on a small screen the pills filter the same way, All first', async ({ browser }) => {
    const mobile = await openPersonaPage(browser, TestUserManager.users.globalAdmin.email);
    try {
      await mobile.page.setViewportSize({ width: 390, height: 844 });
      const dialog = await openResults(mobile.page);
      const pills = categoryNav(dialog).getByRole('button');

      await expect(pills.first()).toHaveText(/^All\s*\d+$/);
      await expect.poll(() => markedEntries(dialog, 'aria-pressed')).toEqual(['All']);
      await settleTotals(dialog);

      await entry(dialog, 'Organisations').click();
      await expect(shownSections(dialog)).toHaveCount(1);
      await expect(section(dialog, 'Organisations')).toBeVisible();
      await expect.poll(() => markedEntries(dialog, 'aria-pressed')).toEqual(['Organisations']);

      await entry(dialog, 'All').click();
      await expect(shownSections(dialog)).toHaveCount(SHOWN.length);
      await expect.poll(() => markedEntries(dialog, 'aria-pressed')).toEqual(['All']);
    } finally {
      await mobile.close();
    }
  });
});
