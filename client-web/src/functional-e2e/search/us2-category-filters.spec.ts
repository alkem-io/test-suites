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

import { randomUUID } from 'node:crypto';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { registerTestUser, TestUser, TestUserManager, UniqueIDGenerator } from '@alkemio/tests-lib';
import { parkActor, ParkMode } from '@alkemio/tests-lib/domain/organizations';
import { must } from '../helpers/lib-actor.helper';
import { createTestOrganization } from '../helpers/organization.helper';
import { SpacePrivacyMode, TestScenarioFactory, type OrganizationWithSpaceModel } from '../helpers/scenario.helper';
import { baseUrl, openPersonaPage, spaceTitle, teardownScenario, type PersonaPage } from '../helpers/space-access.helper';
import { openGlobalSearch, phasesOf, removeTerm, resultsPane, scopeChip, searchTerm, seedPost } from './search.helpers';

const POSTS = 24;
const USERS = 5;
const ORGANISATIONS = 6;
/** The cards a section holds by itself (its first page of 4, then three automatic pages) before it offers Load more. */
const AUTO_LOADED = 16;
/** The pages a section asks for by itself after its first one. */
const AUTO_PAGES = 3;
/** The line below the pane's top that a section's top must reach to be the one in view (spec FR-004). */
const IN_VIEW_LINE = 120;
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

/** The names of a section's cards, in order (each card is a button named by its result). */
const cardNames = (dialog: Locator, label: (typeof SHOWN)[number]): Promise<(string | null)[]> =>
  section(dialog, label)
    .getByRole('listitem')
    .getByRole('button')
    .evaluateAll(cards => cards.map(card => card.getAttribute('aria-label')));

/** The names of the sections in the pane, in order. */
const shownSectionNames = (dialog: Locator): Promise<(string | null)[]> =>
  shownSections(dialog).evaluateAll(regions => regions.map(region => region.getAttribute('aria-label')));

const postName = (index: number) => `SF ${word} post ${nn(index)}`;
const userName = (index: number) => `${word} User ${nn(index)}`;
const names = (count: number, name: (index: number) => string) => Array.from({ length: count }, (_, i) => name(i));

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

const scrollPaneBy = (dialog: Locator, by: number): Promise<void> =>
  resultsPane(dialog).evaluate((pane, distance) => {
    pane.scrollTop += distance;
  }, by);

/** Scrolls until the section's top is `offset` px below the pane's top, and checks that the pane could scroll there. */
const placeSectionTop = async (dialog: Locator, label: (typeof SHOWN)[number], offset: number): Promise<void> => {
  const topInPane = async () =>
    (await section(dialog, label).boundingBox())!.y - (await resultsPane(dialog).boundingBox())!.y;
  await scrollPaneBy(dialog, (await topInPane()) - offset);
  expect(Math.abs((await topInPane()) - offset), `the pane can put ${label} at ${offset}px`).toBeLessThanOrEqual(1);
};

/**
 * With All selected: brings each section's end into the pane and leaves it there until the section holds `count` cards.
 * The next page loads only when the end stays in view for a rendered frame, so the pane must rest between two attempts.
 */
const loadAutomatically = async (dialog: Locator): Promise<void> => {
  const bounds = { Posts: AUTO_LOADED, Users: USERS, Organisations: ORGANISATIONS };
  for (const label of SHOWN) {
    await expect
      .poll(async () => {
        const region = (await section(dialog, label).boundingBox())!;
        const pane = (await resultsPane(dialog).boundingBox())!;
        await scrollPaneBy(dialog, region.y + region.height - (pane.y + pane.height / 2));
        return section(dialog, label).getByRole('listitem').count();
      }, `the ${label} section loads its pages by itself`)
      .toBe(bounds[label]);
  }
};

/** The requests for a further page of Posts recorded since `from` (an index into `overlayInputs`). */
const postPagesSince = (from: number) =>
  overlayInputs
    .slice(from)
    .filter(input => input.cursors && ('COLLABORATION_TOOLS' in input.cursors || 'FRAMINGS' in input.cursors));

/** The overlay's answer to a word nothing matches. */
const noResults = (dialog: Locator): Locator => dialog.getByText(`No results found for ${word}`, { exact: true });

/**
 * Searches the run word again (a fresh request: the overlay does not cache) and waits for the answer. The answer does
 * not change afterwards, so a caller reads it once and searches again when it is not the one it needs.
 */
const resubmit = async (dialog: Locator): Promise<void> => {
  await removeTerm(dialog, word);
  await searchTerm(dialog, word);
  await expect(categoryNav(dialog).or(noResults(dialog))).toBeVisible();
};

/** Every sidebar entry's count for this run's fixture, searched on the entire platform. */
const COUNTS: Record<Entry, number> = {
  All: POSTS + USERS + ORGANISATIONS,
  Spaces: 0,
  Posts: POSTS,
  Responses: 0,
  Users: USERS,
  Organisations: ORGANISATIONS,
};
/** The same inside this run's Space: every post, and none of the users and organisations, who are not its members. */
const SCOPED_COUNTS: Record<Entry, number> = { ...COUNTS, All: POSTS, Users: 0, Organisations: 0 };

/**
 * Searches again until every entry reads its total: contributor indexing may lag the readiness signal. Each case that
 * counts users or organisations calls it after its own first assertion, so none depends on an earlier case.
 */
const settleTotals = async (dialog: Locator, counts = COUNTS): Promise<void> => {
  await expect(async () => {
    await resubmit(dialog);
    expect(await categoryNav(dialog).getByRole('button').allTextContents()).toEqual(
      ENTRIES.map(label => `${label}${counts[label]}`)
    );
  }).toPass();
};

/** From /home (unscoped): opens the overlay and searches the run word. */
const openResults = async (page: Page): Promise<Locator> => {
  await page.goto(`${baseUrl}/home`);
  return searchIn(page);
};

const searchIn = async (page: Page): Promise<Locator> => {
  const dialog = await openGlobalSearch(page);
  await searchTerm(dialog, word);
  await expect(section(dialog, 'Posts')).toBeVisible();
  return dialog;
};

/** Runs every step, whatever fails, and answers what failed. */
const runAll = async (steps: [what: string, step: () => Promise<unknown>][]): Promise<string[]> => {
  const failures: string[] = [];
  for (const [what, step] of steps) {
    try {
      await step();
    } catch (error) {
      failures.push(`${what}: ${(error as Error).message}`);
    }
  }
  return failures;
};

test.describe('Search category filters', { tag: '@local-stack' }, () => {
  test.beforeAll(async ({ browser }) => {
    test.setTimeout(300_000);
    // Longer than getID() alone: the posts of earlier runs stay, so a repeated word would find them.
    word = `jfilt${UniqueIDGenerator.getID()}${randomUUID().slice(0, 8)}`;

    viewer = await openPersonaPage(browser, TestUserManager.users.globalAdmin.email);
    const page = viewer.page;
    await page.setViewportSize({ width: 1440, height: 900 });
    page.on('request', request => {
      const body = request.postData();
      if (request.url().includes('graphql') && body?.includes('"SearchOverlay"')) {
        overlayInputs.push(JSON.parse(body).variables.input);
      }
    });

    // Precondition, before anything is seeded: the stack answers a search. Without an index the overlay shows an alert.
    const dialog = await openGlobalSearch(page);
    await searchTerm(dialog, word);
    const refused = dialog.getByRole('alert');
    await expect(refused.or(noResults(dialog))).toBeVisible();
    await expect(
      refused,
      'this stack has no search backend: start server-go with ELASTICSEARCH_URL set and `--profile search` (search-test-plan.md, US2)'
    ).toHaveCount(0);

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
      await seedPost(space.space.id, postName(i), firstTab);
    }

    // Readiness, on signals the develop client shows too: Posts reads 24 and a contributor card carries the word.
    // Each attempt searches again: the first answers may predate the indexing.
    await expect(async () => {
      await resubmit(dialog);
      expect(await categoryNav(dialog).getByRole('button').allTextContents()).toContain(`Posts${POSTS}`);
      expect(
        await resultsPane(dialog)
          .getByRole('region', { name: /^(Users|Organisations) results$/ })
          .getByRole('listitem')
          .filter({ hasText: word })
          .count()
      ).toBeGreaterThan(0);
    }).toPass();
  });

  // Runs after a failed beforeAll too: every step is attempted, then any failure fails the hook.
  test.afterAll(async () => {
    const failures = await runAll([
      ['close the viewer', async () => viewer?.close()],
      // The Space and its posts stay: client-web runs leave Space deletion off (see teardownScenario). The run word
      // keeps them out of every later run's counts.
      ['tear the scenario down', () => teardownScenario(space)],
      // server-go removes an organisation with SCRUB only; KEPT takes the user's sign-in identity and sessions.
      ...organisationIds.map((id): [string, () => Promise<unknown>] => [
        `remove organisation ${id}`,
        async () => must(await parkActor(id, TestUser.GLOBAL_ADMIN, ParkMode.SCRUB), `parkActor(${id})`),
      ]),
      ...userIds.map((id): [string, () => Promise<unknown>] => [
        `park user ${id}`,
        async () => must(await parkActor(id, TestUser.GLOBAL_ADMIN), `parkActor(${id})`),
      ]),
    ]);
    expect(failures, 'every clean-up step succeeded').toEqual([]);
  });

  test('SF-1 — the sidebar lists All first, selected, and every category with its real total', async () => {
    const dialog = await openResults(viewer!.page);

    await expect(categoryNav(dialog).getByRole('button')).toHaveText(
      ENTRIES.map(label => new RegExp(`^${label}\\s*\\d+$`))
    );
    await expect.poll(() => markedEntries(dialog, 'aria-pressed')).toEqual(['All']);

    // With Posts selected no user or organisation is on screen to load a further page, so 5 and 6 are totals and not
    // the number of cards loaded (4 each).
    await entry(dialog, 'Posts').click();
    await settleTotals(dialog);
    await expect(shownSections(dialog)).toHaveCount(1);
    await expect(entry(dialog, 'Spaces')).toBeDisabled();
    await expect(entry(dialog, 'Responses')).toBeDisabled();
    await expect(entry(dialog, 'Users')).toBeEnabled();
    await expect(entry(dialog, 'Organisations')).toBeEnabled();
  });

  test('SF-2 — selecting Users four times shows only Users and loads no further posts; every filter opens at the top (#10871)', async () => {
    const dialog = await openResults(viewer!.page);

    await entry(dialog, 'Users').click();
    await expect(shownSections(dialog)).toHaveCount(1);
    // The filter is kept across the new search, so Users stays the only section.
    await settleTotals(dialog);
    await expect(shownSections(dialog)).toHaveCount(1);

    // Let All load Posts up to its bound first: from then on every further page of Posts is the defect, the one the
    // first selection asks for included. The recorded pages also prove that the recorder sees such requests.
    const fromAll = overlayInputs.length;
    await entry(dialog, 'All').click();
    await loadAutomatically(dialog);
    expect(postPagesSince(fromAll), 'Posts pages All loaded by itself').toHaveLength(AUTO_PAGES);

    const sinceUsers = overlayInputs.length;
    for (let i = 0; i < 4; i++) await entry(dialog, 'Users').click();
    await expect.poll(() => shownSectionNames(dialog)).toEqual(['Users results']);
    expect((await cardNames(dialog, 'Users')).sort()).toEqual(names(USERS, userName));

    // From a scrolled pane to a filter that overflows the pane too (16 cards): only the client can put it at the top,
    // the browser does not have to.
    const everySection = SHOWN.map(label => `${label} results`);
    await entry(dialog, 'All').click();
    await expect.poll(() => shownSectionNames(dialog)).toEqual(everySection);
    await scrollToEnd(dialog);
    await expect.poll(() => scrollTop(dialog)).toBeGreaterThan(0);
    await entry(dialog, 'Posts').click();
    await expect.poll(() => shownSectionNames(dialog)).toEqual(['Posts results']);
    await expect.poll(() => scrollTop(dialog)).toBe(0);
    await scrollToEnd(dialog);
    await expect.poll(() => scrollTop(dialog)).toBeGreaterThan(0);
    await entry(dialog, 'All').click();
    await expect.poll(() => shownSectionNames(dialog)).toEqual(everySection);
    await expect.poll(() => scrollTop(dialog)).toBe(0);

    await entry(dialog, 'Organisations').click();
    await expect.poll(() => shownSectionNames(dialog)).toEqual(['Organisations results']);

    // A new search is asked and answered after the selections, so a late page of Posts is in the record by now.
    const settled = overlayInputs.length;
    await settleTotals(dialog);
    expect(postPagesSince(sinceUsers).length, 'Posts pages asked since Users was selected').toBe(0);
    expect(overlayInputs.length, 'the new search was recorded').toBeGreaterThan(settled);
  });

  test('SF-3 — with All selected the in-view marker follows the scroll while All stays selected; a category carries both', async () => {
    const dialog = await openResults(viewer!.page);

    await expect(entry(dialog, 'All')).toHaveAttribute('aria-pressed', 'true');
    await expect(entry(dialog, 'All')).toHaveAttribute('aria-current', 'true');
    await settleTotals(dialog);

    // Reach the auto-load bound first, so nothing grows without a scroll event during the marker checks.
    await loadAutomatically(dialog);
    const inView = () => markedEntries(dialog, 'aria-current');

    await placeSectionTop(dialog, 'Posts', -200);
    await expect.poll(inView).toEqual(['Posts']);
    // Either side of the line: Users is in view once its top has passed it. Every step moves the marker, so none can
    // pass on the marker of the step before.
    await placeSectionTop(dialog, 'Users', IN_VIEW_LINE - 20);
    await expect.poll(inView).toEqual(['Users']);
    expect(await markedEntries(dialog, 'aria-pressed')).toEqual(['All']);
    await placeSectionTop(dialog, 'Users', IN_VIEW_LINE + 20);
    await expect.poll(inView).toEqual(['Posts']);

    // Bottom: the last, short section is marked.
    await scrollToEnd(dialog);
    await expect.poll(inView).toEqual(['Organisations']);
    expect(await markedEntries(dialog, 'aria-pressed')).toEqual(['All']);

    await scrollToTop(dialog);
    await expect.poll(inView).toEqual(['All']);

    await entry(dialog, 'Posts').click();
    await expect.poll(() => markedEntries(dialog, 'aria-pressed')).toEqual(['Posts']);
    await expect.poll(inView).toEqual(['Posts']);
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
    const loaded = await cardNames(dialog, 'Posts');

    await loadMore(dialog).click();
    await expect(cards).toHaveCount(20);
    expect((await cardNames(dialog, 'Posts')).slice(0, AUTO_LOADED), 'the page is appended').toEqual(loaded);
    await loadMore(dialog).click();
    await expect(cards).toHaveCount(POSTS);
    await expect(loadMore(dialog)).toHaveCount(0);
    expect((await cardNames(dialog, 'Posts')).sort(), 'every post once').toEqual(names(POSTS, postName));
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
      // No pill marks the section in view (D8); the desktop entries do (SF-3).
      await expect.poll(() => markedEntries(dialog, 'aria-current')).toEqual([]);

      await entry(dialog, 'Organisations').click();
      await expect(shownSections(dialog)).toHaveCount(1);
      await expect(section(dialog, 'Organisations')).toBeVisible();
      await expect.poll(() => markedEntries(dialog, 'aria-pressed')).toEqual(['Organisations']);
      expect(await markedEntries(dialog, 'aria-current')).toEqual([]);

      await entry(dialog, 'All').click();
      await expect(shownSections(dialog)).toHaveCount(SHOWN.length);
      await expect.poll(() => markedEntries(dialog, 'aria-pressed')).toEqual(['All']);
    } finally {
      await mobile.close();
    }
  });

  test('SF-6 — inside a Space, every count is the total within that Space', async () => {
    const page = viewer!.page;
    const spaceName = space!.space.about.profile.displayName;
    await page.goto(`${baseUrl}/${space!.space.nameId}`);
    await expect(spaceTitle(page, spaceName)).toBeVisible();
    const dialog = await searchIn(page);
    await expect(scopeChip(dialog, spaceName)).toBeVisible();

    // 24 is a total: the section holds at most 16 cards by itself. The users and organisations that SF-1 counts with
    // the same word are not members here, which proves the scope.
    await settleTotals(dialog, SCOPED_COUNTS);
    await expect(entry(dialog, 'Users')).toBeDisabled();
    await expect(entry(dialog, 'Organisations')).toBeDisabled();
  });
});
