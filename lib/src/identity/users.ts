import { testConfig } from '../config/config';
import { loginWithPassword, type Session } from '../client/session';
import { execute, unwrap } from '../client/graphql';
import { ViewerDocument } from '../generated/graphql';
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
 */
export const registerTestUser = async (
  options: { prefix?: string; name?: NameTraits; email?: string; password?: string } = {},
): Promise<TestUserAccount> => {
  const email = options.email ?? `${options.prefix ?? 'qa'}-${UniqueIDGenerator.getID()}@${testConfig.personaEmailDomain}`;
  const password = options.password ?? testConfig.password;
  const identity = await registerVerifiedIdentity(email, options.name ?? { first: 'QA', last: 'User' }, password);
  if (!identity) throw new Error(`registerTestUser: ${email} already has an identity`);
  try {
    const session = await loginWithPassword(email, password);
    const viewer = unwrap(await execute(ViewerDocument, {}, { session }), `viewer of ${email}`).viewer;
    if (!viewer.actor || !viewer.account) throw new Error(`registerTestUser: core has no user for ${email}`);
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
