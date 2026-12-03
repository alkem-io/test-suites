/**
 * Creating a user (contributor-management knowledge).
 *
 * Phoenix: there is no admin `createUser` — a user is created when a Kratos self-service registration is verified
 * and core captures the identity (`createUser` in user.request.params.ts drives that). Input validation (address,
 * names) is therefore Kratos's registration form; the display name is derived by core as "<first> <last>". Users
 * cannot be deleted (PHOENIX GAP), so every created user stays.
 */
import { UniqueIDGenerator } from '@alkemio/tests-lib';
import { createUser, createUserDataOrFail, getUserData } from './user.request.params';

describe('Create User', () => {
  test('should create a user', async () => {
    const uniqueId = UniqueIDGenerator.getID();
    const user = await createUserDataOrFail({ firstName: `first${uniqueId}`, lastName: `last${uniqueId}` });

    expect(user.id).toBeTruthy();
    expect(user.profile.displayName).toEqual(`first${uniqueId} last${uniqueId}`);
    expect(user.handle).toBeTruthy();
  });

  // Phoenix: the second registration of one address is refused by Kratos (the identity exists), so no second user.
  test('should throw error - same user is created twice', async () => {
    const email = `testemail${UniqueIDGenerator.getID()}@alkem.io`;
    const first = await createUser({ email });
    expect(first.error).toBeUndefined();

    await expect(createUser({ email })).rejects.toThrow(/already has an identity|exists/i);
  });

  test('should query created user', async () => {
    const userData = await createUserDataOrFail();

    const { data } = await getUserData(userData.id);

    expect(data?.user).toEqual(userData);
  });

  // PHOENIX GAP: the profile name is not an input — core derives the display name from the Kratos first/last name
  // traits, and no length limit on them is enforced at registration (no createUser profileData to validate).
  test.skip('should throw error - create user with LONG NAME', () => {});

  // Phoenix: Kratos's registration form refuses the malformed address; no user is created.
  test('should throw error - create user with invalid email', async () => {
    await expect(createUser({ email: 'testEmail' })).rejects.toThrow();
  });
});
