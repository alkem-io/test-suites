// E-3 (forum-discussions-test-plan.md; US4-AS1, FR-013/015) — the forum nav
// shows the client-web#10265 category labels in every locale this stack
// enables. Locally only `en` and `nl` are eligible
// (`platform.configuration.language`); the other four locales are covered by
// a client-web unit test instead (D-F).
import { expect } from '@playwright/test';
import { readViewer, TestUserManager, type GraphqlActor, readPlatformConfig, readUserSettings, setSetting } from '@alkemio/tests-lib';
import { createPersonaTest } from '../fixtures/authenticated-session.fixture';
import { must, sessionActor } from '../helpers/lib-actor.helper';

/** The platform's eligible languages (Phoenix `config.languages`). */
const eligibleLanguages = async (actor: GraphqlActor): Promise<string[]> =>
  must(
    await readPlatformConfig(actor),
    'config.languages'
  ).config.languages;

/**
 * Sets the user's language the way the phoenix client does: `setSettings(core/user_settings)`
 * replaces the whole setting, so the current value is read and merged first.
 */
const setLanguage = async (userId: string, language: string, actor: GraphqlActor): Promise<void> => {
  const current =
    must(
      await readUserSettings(userId, actor),
      'read user settings'
    ).user?.settings ?? {};
  const userSettings = ((current as Record<string, unknown>).user_settings ?? current) as Record<string, unknown>;
  must(
    await setSetting(userId, 'core', 'user_settings', { ...userSettings, language }, actor),
    `set language to ${language}`
  );
};

const baseUrl = process.env.ALKEMIO_BASE_URL || 'http://localhost:3400';

type LocaleExpectation = {
  help: string;
  newsletter: string;
  tipsAndTricks: string;
  oldHelpLabel: string;
};

// client-web#10265's labels — only the locally eligible codes (en, nl) are
// exercised; see the plan's full six-locale table for the rest (D-F).
const LOCALE_LABELS: Record<string, LocaleExpectation> = {
  en: {
    help: 'Q&A',
    newsletter: 'Newsletter',
    tipsAndTricks: 'Tips & Tricks',
    oldHelpLabel: 'Need Help?',
  },
  nl: {
    help: 'Q&A',
    newsletter: 'Nieuwsbrief',
    tipsAndTricks: 'Tips & Trucs',
    oldHelpLabel: 'Hulp nodig?',
  },
};

const test = createPersonaTest('forum.locale@alkem.io');

/** Newsletter under any of its labels, whatever locale the page is in. */
const ANY_NEWSLETTER_LABEL = new RegExp(
  Object.values(LOCALE_LABELS)
    .map(labels => labels.newsletter)
    .join('|'),
  'i'
);

test.beforeAll(async () => {
  await TestUserManager.ensure();
});

test.afterEach(async ({ page }) => {
  // Restore to English so a failed run does not leave the persona stranded
  // in a non-default locale for the next run.
  const actor = await sessionActor(page);
  const me = must(await readViewer(actor), 'read own user');
  await setLanguage(me.viewer.id, 'en', actor);
});

test('TC-E3 — forum category labels render correctly in every eligible locale (US4-AS1)', async ({
  page,
}) => {
  const eligible = await eligibleLanguages(await sessionActor(page));
  const codes = Array.from(new Set(['en', ...eligible])).filter(
    code => code in LOCALE_LABELS
  );
  expect(codes.length).toBeGreaterThan(0);

  const actor = await sessionActor(page);
  const userId = must(await readViewer(actor), 'read own user').viewer.id;

  for (const code of codes) {
    const expected = LOCALE_LABELS[code];

    await setLanguage(userId, code, actor);

    await page.goto(`${baseUrl}/forum`);
    // The nav landmark's own accessible name is itself the localised
    // "Categories" text, so it cannot be matched by a fixed English string —
    // scope by "main" instead, which stays a stable landmark across locales.
    const main = page.getByRole('main');
    await expect(
      main.getByRole('button', { name: expected.help })
    ).toBeVisible({ timeout: 20_000 });
    await expect(
      main.getByRole('button', { name: expected.tipsAndTricks })
    ).toBeVisible();
    // Newsletter is archived (alkem-io/client-web#10580, #10932; server-go
    // #364/#369): the forum must not list it, under its label in any locale
    // (an untranslated "Newsletter" in the Dutch view is still a listed
    // Newsletter). Checked after both listed labels are on screen: the
    // category buttons come from one list in one render, so a listed
    // Newsletter would be there by now.
    await expect(
      main.getByRole('button', { name: ANY_NEWSLETTER_LABEL })
    ).toHaveCount(0);

    await expect(page.getByText(expected.oldHelpLabel)).toHaveCount(0);
    // No raw i18n keys leaking through (e.g. `common.enums.forumDiscussionCategory.help`).
    await expect(page.getByText(/common\.enums\./)).toHaveCount(0);
  }
});
