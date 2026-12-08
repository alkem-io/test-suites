 
import {
  invite,
  readPlatformConfig,
  readRequests,
  readUserSettings,
  registerTestUser,
  setSetting,
  TestUser,
  type GraphqlActor,
  type GraphqlResult,
} from '@alkemio/tests-lib';

/**
 * Language over Phoenix (language knowledge; FC ledger GAP-009, GAP-VIEWER-ACTOR-PREFERENCES):
 * - the per-user language is `settings.language` in the `core.user_settings` setting (enum of the platform's
 *   languages), with the one-way latch `language_offer_answered` (schema `const: true`); `viewer.language` reads it;
 * - `setSettings(id, 'core', 'user_settings', value)` REPLACES the whole `user_settings` object, so a partial write
 *   is merged here with the stored keys first (a client does the same);
 * - the platform languages are `config.languages` / `config.defaultLanguage` (Phoenix has no separate "eligible"
 *   set: every configured language may be chosen or suggested);
 * - an invitation carries its suggestion as `MembershipRequest.language` (`invite(input.language)`).
 */

/** The keys of the `core.user_settings` JSON schema (migrations/0001_initial.up.sql). */
const USER_SETTINGS_KEYS = [
  'language',
  'dashboard',
  'home_space',
  'profile_visibility',
  'notification_sounds',
  'language_offer_answered',
  'contribution_roles_publicly_visible',
];

export type LanguageSettings = { language: string | null; languageOfferAnswered: boolean };

const toLanguage = (settings: Record<string, any> | null | undefined): LanguageSettings => ({
  language: settings?.language ?? null,
  languageOfferAnswered: settings?.language_offer_answered === true,
});

/** A user's language settings as `userRole` reads them (`settings` null when not readable). */
export const getUserLanguageSettings = async (
  userID: string,
  userRole: GraphqlActor = TestUser.GLOBAL_ADMIN
): Promise<GraphqlResult<{ settings: LanguageSettings | null; raw: Record<string, any> | null }>> => {
  const res = await readUserSettings(userID, userRole);
  if (res.error) return { error: res.error };
  const raw = res.data.user?.settings ?? null;
  return { data: { settings: raw ? toLanguage(raw) : null, raw } };
};

/**
 * Writes the language and/or the offer latch, merged into the stored `user_settings` (read as the platform admin so
 * a foreign writer is refused by the write, not by the read).
 */
export const updateUserLanguageSettings = async (
  userID: string,
  settings: { language?: string | null; languageOfferAnswered?: boolean },
  userRole: GraphqlActor = TestUser.GLOBAL_ADMIN
) => {
  const stored = (await readUserSettings(userID, TestUser.GLOBAL_ADMIN)).data?.user?.settings ?? {};
  const value: Record<string, unknown> = Object.fromEntries(
    Object.entries(stored).filter(([k]) => USER_SETTINGS_KEYS.includes(k))
  );
  if ('language' in settings) value.language = settings.language;
  if ('languageOfferAnswered' in settings) value.language_offer_answered = settings.languageOfferAnswered;
  const res = await setSetting(userID, 'core', 'user_settings', value, userRole);
  if (res.error) return { error: res.error };
  return { data: { settings: toLanguage((res.data.setSettings as { settings?: Record<string, any> }).settings) } };
};

/** The platform's languages and default (anonymous `config`). */
export const getLanguageConfig = async () => {
  const res = await readPlatformConfig('anonymous');
  if (res.error) return { error: res.error };
  return { data: { languages: res.data.config.languages, default: res.data.config.defaultLanguage } };
};

/** Invites actors and/or addresses to a space, optionally suggesting a language (`InviteInput.language`). */
export const inviteWithSuggestedLanguage = (
  options: { roleSetID: string; invitedActorIDs?: string[]; invitedUserEmails?: string[]; suggestedLanguage?: string; welcomeMessage?: string },
  userRole: GraphqlActor = TestUser.GLOBAL_ADMIN
) =>
  invite(
    options.roleSetID,
    {
      actors: options.invitedActorIDs,
      emails: options.invitedUserEmails,
      message: options.welcomeMessage ?? 'Please join us.',
      ...(options.suggestedLanguage !== undefined ? { language: options.suggestedLanguage } : {}),
    },
    userRole
  );

/** Every request on a space with its language (persisted state, read as the admin). */
export const getRoleSetInvitationLanguages = async (roleSetID: string, userRole: GraphqlActor = TestUser.GLOBAL_ADMIN) => {
  const res = await readRequests({ resource: roleSetID }, userRole);
  if (res.error) return { error: res.error };
  const all = res.data.requests.edges.map(e => e.node);
  return {
    data: {
      invitations: all.filter(r => r.direction === 'OUTBOUND' && r.actor).map(r => ({ id: r.id, state: r.state, language: r.language ?? null, actor: r.actor })),
      platformInvitations: all.filter(r => r.direction === 'OUTBOUND' && r.email).map(r => ({ id: r.id, state: r.state, language: r.language ?? null, email: r.email as string })),
    },
  };
};

/** Registers a throwaway user (Kratos registration + verification; core captures it). */
export const createUserWithEmail = async (email: string, firstName: string, lastName: string) =>
  registerTestUser({ email, name: { first: firstName, last: lastName } });
