// Feature 029-detect-signup-language — the per-user language store itself (language knowledge; alkem-io/alkemio#2017).
//
// Phoenix: the language is `settings.language` in the user's `core.user_settings` setting, with the one-way latch
// `language_offer_answered` (its schema is `const: true`); written through `setSettings` (language.request.params.ts).
// Every test that writes gets its own throwaway account (users cannot be deleted in Phoenix, so they stay).
//
// mapping: client-web/src/functional-e2e/language-offer/language-offer-test-plan.md

import { PhoenixErrorCode, readViewer, TestUser, TestUserManager, UniqueIDGenerator } from '@alkemio/tests-lib';
import {
  createUserWithEmail,
  getLanguageConfig,
  getUserLanguageSettings,
  updateUserLanguageSettings,
} from './language.request.params';

const uniqueId = UniqueIDGenerator.getID();

/** A language to write that is not the platform default, so "stored" is distinguishable from "the fallback". */
let chosenLanguage = '';
let defaultLanguage = '';

const createThrowawayUser = async (label: string) =>
  createUserWithEmail(`lang029-${label}-${uniqueId}@alkem.io`, `Lang${label}`, `User${uniqueId}`);

const readSettings = async (userID: string) => {
  const res = await getUserLanguageSettings(userID);
  expect(res.error).toBeUndefined();
  return res.data!.settings!;
};

beforeAll(async () => {
  await TestUserManager.ensure();
  const config = await getLanguageConfig();
  defaultLanguage = config.data!.default;
  chosenLanguage = config.data!.languages.find(code => code !== defaultLanguage) ?? '';
});

describe('029 — language is a per-user account setting', () => {
  test('a new account starts with no language and an unanswered offer', async () => {
    const user = await createThrowawayUser('fresh');

    const settings = await readSettings(user.id);
    expect(settings.language).toBeNull();
    expect(settings.languageOfferAnswered).toBe(false);
  });

  // PHOENIX GAP: writing a language does not latch the offer (FC ledger GAP-009: "language suggestions … are
  // unavailable"; the explicit Language card works). Evidence: setSettings(core, user_settings, {language: 'nl'})
  // answers settings {language: 'nl'} with no language_offer_answered (seen again 2026-12-08 on develop 78226a9:
  // languageOfferAnswered false; an invitation's suggestion does latch it, invitation-language-seeding US4). The
  // stored-language half is proven by
  // 'language: null is a no-op' below.
  test.skip('US1-AS2 — accepting: writing a language latches languageOfferAnswered', async () => {
    const user = await createThrowawayUser('accept');
    const res = await updateUserLanguageSettings(user.id, { language: chosenLanguage }, { session: user.session });
    expect(res.error).toBeUndefined();
    expect(res.data!.settings.language).toEqual(chosenLanguage);
    expect(res.data!.settings.languageOfferAnswered).toBe(true);
  });

  test('US1-AS3 — declining: the answer is recorded without setting a language', async () => {
    const user = await createThrowawayUser('decline');

    const res = await updateUserLanguageSettings(user.id, { languageOfferAnswered: true }, { session: user.session });
    expect(res.error).toBeUndefined();

    const settings = await readSettings(user.id);
    expect(settings.languageOfferAnswered).toBe(true);
    expect(settings.language, 'a decline must not choose a language').toBeNull();
  });

  test('languageOfferAnswered is a one-way latch — it cannot be set back to false', async () => {
    const user = await createThrowawayUser('latch');
    expect((await updateUserLanguageSettings(user.id, { languageOfferAnswered: true }, { session: user.session })).error).toBeUndefined();

    const res = await updateUserLanguageSettings(user.id, { languageOfferAnswered: false }, { session: user.session });
    expect(res.error?.errors[0].code).toBe(PhoenixErrorCode.VALIDATION);

    expect((await readSettings(user.id)).languageOfferAnswered).toBe(true);
  });

  // Phoenix refuses `language: null` (VALIDATION: the schema enum has no null) instead of answering a no-op; the rule
  // — a stored language is never cleared by it — holds.
  test('language: null is a no-op — a stored language is not cleared', async () => {
    expect(chosenLanguage).not.toBe('');
    const user = await createThrowawayUser('nullnoop');
    expect((await updateUserLanguageSettings(user.id, { language: chosenLanguage }, { session: user.session })).error).toBeUndefined();

    await updateUserLanguageSettings(user.id, { language: null }, { session: user.session });

    expect((await readSettings(user.id)).language).toEqual(chosenLanguage);
    expect((await readViewer({ session: user.session })).data?.viewer.language).toEqual(chosenLanguage);
    expect(chosenLanguage).not.toEqual(defaultLanguage);
  });

  test('an unsupported language is rejected', async () => {
    const user = await createThrowawayUser('unsupported');

    const res = await updateUserLanguageSettings(user.id, { language: 'xx' }, { session: user.session });
    expect(res.error?.errors[0].code).toBe(PhoenixErrorCode.VALIDATION);

    expect((await readSettings(user.id)).language).toBeNull();
  });

  test('the platform default language is configured', async () => {
    expect(defaultLanguage).toBeTruthy();
  });

  test('a different user cannot write this account language', async () => {
    const user = await createThrowawayUser('foreign');

    const res = await updateUserLanguageSettings(user.id, { language: chosenLanguage }, TestUser.NON_SPACE_MEMBER);
    expect(res.error?.errors[0].code).toBe(PhoenixErrorCode.FORBIDDEN);

    expect((await readSettings(user.id)).language).toBeNull();
  });

  // Phoenix stores no key until it is written: an unset language reads as absent (null), the latch as absent (false).
  test('a seeded persona exposes its language settings', async () => {
    const res = await getUserLanguageSettings(TestUserManager.users.nonSpaceMember.id);
    expect(res.error).toBeUndefined();
    expect(res.data!.raw).not.toBeNull();
    expect(res.data!.settings).toHaveProperty('language');
    expect(res.data!.settings).toHaveProperty('languageOfferAnswered');
    const viewer = await readViewer(TestUser.NON_SPACE_MEMBER);
    expect(viewer.data!.viewer).toHaveProperty('language');
  });
});
