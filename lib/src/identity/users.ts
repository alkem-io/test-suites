import { testConfig } from '../config/config';
import { firstLoginWithPassword, type Session } from '../client/session';
import { execute, unwrap } from '../client/graphql';
import { SetSettingsDocument, ViewerDocument } from '../generated/graphql';
import { UniqueIDGenerator } from '../utils/uniqueId';
import { deleteIdentity, registerVerifiedIdentity, type NameTraits } from './kratos';

export type TestUserAccount = {
  email: string;
  password: string;
  identityId: string;
  /** The Alkemio user (actor) id. */
  id: string;
  accountId: string;
  handle: string | null;
  session: Session;
};

/**
 * Registers a throwaway user (run-unique address), verifies it and signs it in. Use it for anything that changes
 * a user: personas are shared and must never be mutated.
 *
 * The user's "new forum discussion" e-mail is switched OFF here unless `forumMail: true` is given. On server-go a
 * published forum discussion mails every registered user who has that row on, and the row starts with e-mail on
 * (in-app and push off): with thousands of throwaway users on a long-lived stack, each discussion a suite publishes
 * queued one mail per user ever registered and held up every mail-waiting test behind it. The write is one
 * `setSettings(core, notification_prefs)` by the user itself on the session it was just given (no extra sign-in;
 * measured 2026-12-14: under 10 ms); it names this one row and channel, so every other row keeps its default. A test
 * that asserts the forum-discussion e-mail passes `forumMail: true` or switches the row on for its own user.
 */
export const registerTestUser = async (
  options: { prefix?: string; name?: NameTraits; email?: string; password?: string; forumMail?: boolean } = {},
): Promise<TestUserAccount> => {
  const email = options.email ?? `${options.prefix ?? 'qa'}-${UniqueIDGenerator.getID()}@${testConfig.personaEmailDomain}`;
  const password = options.password ?? testConfig.password;
  const identity = await registerVerifiedIdentity(email, options.name ?? { first: 'QA', last: 'User' }, password);
  if (!identity) throw new Error(`registerTestUser: ${email} already has an identity`);
  try {
    // A new user's first sign-in can be refused for a moment (server-go#164): see firstLoginWithPassword.
    const session = await firstLoginWithPassword(email, password);
    const viewer = unwrap(await execute(ViewerDocument, {}, { session }), `viewer of ${email}`).viewer;
    if (!viewer.actor || !viewer.account) throw new Error(`registerTestUser: core has no user for ${email}`);
    if (!options.forumMail) {
      const prefs = { forum_discussion: { email: false } };
      unwrap(
        await execute(SetSettingsDocument, { id: viewer.id, namespace: 'core', name: 'notification_prefs', value: prefs }, { session }),
        `forum-discussion e-mail off for ${email}`,
      );
    }
    return {
      email,
      password,
      identityId: identity.identityId,
      id: viewer.id,
      accountId: viewer.account.id,
      handle: (viewer.actor as { handle?: string }).handle ?? null,
      session,
    };
  } catch (error) {
    // The caller never learns the identity's id, so it cannot clean it up: remove it (best effort) before failing.
    await deleteIdentity(identity.identityId).catch(() => undefined);
    throw error;
  }
};
