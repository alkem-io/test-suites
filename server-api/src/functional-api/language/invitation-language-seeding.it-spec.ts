// Feature 029-detect-signup-language — an inviter's suggested language is recorded on the invitation and SEEDED onto
// the new account when that person registers (language knowledge; alkem-io/alkemio#2017).
//
// Phoenix: the suggestion is `InviteInput.language` → `MembershipRequest.language`; an email invitation is converted
// into an actor invitation when its address registers. Phoenix has no separate "eligible" set: every language in
// `config.languages` may be suggested, anything else is refused (VALIDATION).
//
// mapping: client-web/src/functional-e2e/language-offer/language-offer-test-plan.md

import { InviteOutcomeKind, PhoenixErrorCode, TestUser, TestUserManager, UniqueIDGenerator } from '@alkemio/tests-lib';
import { TestScenarioFactory, type OrganizationWithSpaceModel } from '@alkemio/tests-lib/legacy/scenario';
import {
  createUserWithEmail,
  getLanguageConfig,
  getRoleSetInvitationLanguages,
  getUserLanguageSettings,
  inviteWithSuggestedLanguage,
} from './language.request.params';

const uniqueId = UniqueIDGenerator.getID();

let baseScenario: OrganizationWithSpaceModel;
let roleSetId = '';
let languages: string[] = [];
/** A suggestion that differs from the platform default, so seeding is distinguishable from the fallback. */
let suggestedLanguage = '';
let defaultLanguage = '';

const inviteeEmail = (label: string) => `lang029-${label}-${uniqueId}@alkem.io`;

const inviteNewEmail = async (email: string, language?: string) => {
  const res = await inviteWithSuggestedLanguage({ roleSetID: roleSetId, invitedUserEmails: [email], suggestedLanguage: language });
  expect(res.error).toBeUndefined();
  return res.data!.invite[0];
};

const persistedEmailInvitation = async (email: string) => {
  const res = await getRoleSetInvitationLanguages(roleSetId);
  return res.data!.platformInvitations.find(i => i.email.toLowerCase() === email.toLowerCase());
};

beforeAll(async () => {
  baseScenario = await TestScenarioFactory.createBaseScenario({
    name: 'language-invitation-seeding',
    space: { community: { admins: [TestUser.SPACE_ADMIN], members: [TestUser.SPACE_ADMIN] } },
  });
  roleSetId = baseScenario.space.community.roleSetId;
  const config = await getLanguageConfig();
  languages = config.data!.languages;
  defaultLanguage = config.data!.default;
  suggestedLanguage = languages.find(code => code !== defaultLanguage) ?? '';
});

describe('029 — language suggested on an invitation is seeded onto the new account', () => {
  test('platform advertises an eligible language set and a default (US1/US5 precondition)', async () => {
    expect(Array.isArray(languages)).toBe(true);
    expect(languages.length).toBeGreaterThan(0);
    expect(defaultLanguage).toBeTruthy();
    expect(languages).toContain(defaultLanguage);
  });

  // The seeding happens when the e-mail invitation is converted into an invitation of the new user — a background
  // step that runs about a second after the registration (phoenix internal/app/membership_invite.go,
  // SeedInvitationLanguage), so the settings are polled. (An earlier skip read them at once and saw no language.)
  test('US4 — a new user invited with a suggested language registers already set to it', async () => {
    const email = inviteeEmail('seeded');
    const outcome = await inviteNewEmail(email, suggestedLanguage);
    expect(outcome.request?.language).toEqual(suggestedLanguage);
    const user = await createUserWithEmail(email, 'LangSeeded', `User${uniqueId}`);
    const settings = async () => (await getUserLanguageSettings(user.id)).data!.settings!;
    await expect.poll(async () => (await settings()).language, { timeout: 60_000, interval: 500 }).toEqual(suggestedLanguage);
    expect((await settings()).languageOfferAnswered).toBe(true);
  });

  test('US5-AS6 — an invitation with no suggested language seeds nothing', async () => {
    const email = inviteeEmail('nolang');
    const outcome = await inviteNewEmail(email);
    expect(outcome.outcome).toBe(InviteOutcomeKind.Sent);
    expect(outcome.request?.language).toBeNull();

    const user = await createUserWithEmail(email, 'LangNoLang', `User${uniqueId}`);
    // Wait for the conversion (the moment a suggestion would be seeded, see US4): the invitation is now the user's.
    await expect
      .poll(async () => (await getRoleSetInvitationLanguages(roleSetId)).data!.invitations.some(i => i.actor?.id === user.id), {
        timeout: 60_000,
        interval: 500,
      })
      .toBe(true);
    const settings = (await getUserLanguageSettings(user.id)).data!.settings!;
    expect(settings.language).toBeNull();
    expect(settings.languageOfferAnswered, 'an un-seeded account must still be eligible for the one-time offer').toBe(false);
  });

  // The re-invite keeps the one pending invitation and its suggestion (the seeding at registration is US4 above).
  test('US4 — re-inviting the same address preserves the original suggestion', async () => {
    const email = inviteeEmail('reinvite');
    const first = await inviteNewEmail(email, suggestedLanguage);
    expect(first.outcome).toBe(InviteOutcomeKind.Sent);

    const second = await inviteNewEmail(email);
    expect(second.outcome).toBe(InviteOutcomeKind.AlreadyInvited);

    const res = await getRoleSetInvitationLanguages(roleSetId);
    const pending = res.data!.platformInvitations.filter(i => i.email.toLowerCase() === email.toLowerCase());
    expect(pending).toHaveLength(1);
    expect(pending[0].id).toEqual(first.request!.id);
    expect(pending[0].language).toEqual(suggestedLanguage);
  });

  test('US5-AS7 — the suggestion fans out onto both Invitation and PlatformInvitation', async () => {
    const existingUserId = TestUserManager.users.nonSpaceMember.id;
    const newEmail = inviteeEmail('fanout');

    const res = await inviteWithSuggestedLanguage({
      roleSetID: roleSetId,
      invitedActorIDs: [existingUserId],
      invitedUserEmails: [newEmail],
      suggestedLanguage,
    });
    expect(res.error).toBeUndefined();
    expect(res.data!.invite.map(o => o.outcome)).toEqual([InviteOutcomeKind.Sent, InviteOutcomeKind.Sent]);

    const readBack = (await getRoleSetInvitationLanguages(roleSetId)).data!;
    const invitation = readBack.invitations.find(i => i.actor?.id === existingUserId);
    expect(invitation, 'no invitation was created for the existing user').toBeTruthy();
    expect(invitation!.language).toEqual(suggestedLanguage);

    const emailInvitation = await persistedEmailInvitation(newEmail);
    expect(emailInvitation, 'no email invitation was created for the new address').toBeTruthy();
    expect(emailInvitation!.language).toEqual(suggestedLanguage);
  });

  // Phoenix: every configured language may be suggested (no separate eligible set); a code outside
  // `config.languages` is refused with VALIDATION and nothing is persisted.
  test('SC-008 — a non-eligible language is rejected at compose time', async () => {
    const email = inviteeEmail('rejected');
    const res = await inviteWithSuggestedLanguage({ roleSetID: roleSetId, invitedUserEmails: [email], suggestedLanguage: 'xx' });

    expect(res.error?.errors[0].code).toBe(PhoenixErrorCode.VALIDATION);
    expect(await persistedEmailInvitation(email), 'a rejected invitation must not be persisted').toBeUndefined();
  });
});
