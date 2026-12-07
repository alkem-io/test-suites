import { deleteIdentity, registerTestUser, type TestUserAccount } from '@alkemio/tests-lib';

/**
 * Disposable users for walks that must not touch the shared personas. Registered through Kratos self-service and
 * verified by mail; core creates the Alkemio user on capture.
 */
const accounts = new Map<string, TestUserAccount>();

/** Registers + verifies a user named `displayName` ("First Last…") at a run-unique-derived address. */
export const registerFixtureUser = async (displayName: string): Promise<{ id: string; email: string }> => {
  const [first, ...rest] = displayName.trim().split(/\s+/);
  const last = rest.join(' ') || 'User';
  const email = `${displayName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')}@alkem.io`;
  const account = await registerTestUser({ email, name: { first, last } });
  accounts.set(account.id, account);
  return { id: account.id, email };
};

/** The full account (session included) of a user registered in this worker. */
export const fixtureAccount = (id: string): TestUserAccount | undefined => accounts.get(id);

/**
 * Removes a disposable user. PHOENIX GAP: there is no user deletion mutation, so only the Kratos identity is
 * removed (the address can be registered again); the Alkemio user stays.
 */
export const deleteFixtureUser = async (id: string): Promise<void> => {
  const account = accounts.get(id);
  if (!account) return;
  await deleteIdentity(account.identityId);
  accounts.delete(id);
};
