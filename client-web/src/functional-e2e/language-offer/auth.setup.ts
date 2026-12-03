// Playwright `setup` project for the 029 language-offer walks: sign each user in
// once and persist the session to the auth dir. The browser project depends on
// this, so specs only declare `test.use({ storageState: ... })`.
//
// Phoenix: sessions are BFF cookies planted as storage state
// (`ensurePersonaState` drives the OIDC login over HTTP) — no login form here;
// the authentication suite covers that. The member is a throwaway user
// (`registerTestUser`), because US2 changes its account language.

import { test as setup, expect } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import { registerTestUser } from '@alkemio/tests-lib';
import { ensurePersonaState } from '../fixtures/authenticated-session.fixture';
import { ADMIN_EMAIL, ADMIN_STATE, MEMBER_ACCOUNT, MEMBER_STATE } from './authState';

/**
 * Persist a session. Storage state must carry the session only — if a language
 * key ever leaked into it, the US2 "stored preference wins" walks would be
 * proving browser storage rather than the account setting, so we assert the
 * state is language-free at capture time.
 */
async function captureSession(browser: import('@playwright/test').Browser, email: string, statePath: string) {
  await fs.promises.mkdir(path.dirname(statePath), { recursive: true });
  await fs.promises.copyFile(await ensurePersonaState(browser, email), statePath);

  const saved = JSON.parse(await fs.promises.readFile(statePath, 'utf-8'));
  const languageKeys = (saved.origins ?? [])
    .flatMap((o: { localStorage?: Array<{ name: string }> }) => o.localStorage ?? [])
    .map((entry: { name: string }) => entry.name)
    .filter((name: string) => name === 'i18nextLng' || name === 'alkemio.languageOffer');
  expect(languageKeys, `${email} storage state must carry no language keys`).toEqual([]);
}

setup('authenticate admin', async ({ browser }) => {
  await captureSession(browser, ADMIN_EMAIL, ADMIN_STATE);
});

setup('authenticate member', async ({ browser }) => {
  setup.setTimeout(120_000);
  const account = await registerTestUser({ prefix: 'lang-member', name: { first: 'Lang', last: 'Member' } });
  await fs.promises.mkdir(path.dirname(MEMBER_ACCOUNT), { recursive: true });
  await fs.promises.writeFile(MEMBER_ACCOUNT, JSON.stringify({ id: account.id, email: account.email }));
  await captureSession(browser, account.email, MEMBER_STATE);
});
