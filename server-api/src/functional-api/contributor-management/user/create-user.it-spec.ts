/**
 * Creating a user (contributor-management knowledge).
 *
 * Phoenix: there is no admin `createUser` — a user is created when a Kratos self-service registration is verified
 * and core captures the identity (`createUser` in user.request.params.ts drives that). Input validation (address,
 * names) is therefore Kratos's registration form; the display name is derived by core as "<first> <last>".
 */
import { deleteIdentity, listActors, loginWithPasswordOnce, parkActor, ParkMode, registerVerifiedIdentity, TestUser, UniqueIDGenerator } from '@alkemio/tests-lib';
import { createUser, createUserDataOrFail, getUserData } from './user.request.params';

describe('Create User', () => {
  test('should create a user', async () => {
    const uniqueId = UniqueIDGenerator.getID();
    const user = await createUserDataOrFail({ firstName: `first${uniqueId}`, lastName: `last${uniqueId}` });

    expect(user.id).toBeTruthy();
    expect(user.profile.displayName).toEqual(`first${uniqueId} last${uniqueId}`);
    expect(user.handle).toBeTruthy();
  });

  // FIXED DEFECT (server-go#164; seen 2026-12-15 on develop 56a32a3): a user who has just verified the address can
  // be refused at the first sign-in ("Sign-in could not be completed", /login?app_signin=failed), because the platform
  // has not taken the new identity over yet. It passes on an idle stack and fails in waves under load (27 of 501 new
  // users during a four-worker run), so it is skipped, not left to flake. Every other test gets its new users through
  // registerTestUser, which waits this refusal out.
  // Fixed on server-go (issue closed); the case was switched on 2026-12-23 and passes on v1.6.0.
  test('a newly verified user is signed in at the first attempt', async () => {
    const email = `firstsignin${UniqueIDGenerator.getID()}@alkem.io`;
    const identity = await registerVerifiedIdentity(email, { first: 'First', last: 'SignIn' });
    try {
      const session = await loginWithPasswordOnce(email);
      expect(session.cookieHeader).toBeTruthy();
    } finally {
      // This user does not come from registerTestUser, so nothing else removes it: take the platform user out as
      // well as the identity, whether the sign-in worked or not.
      const listed = await listActors({ email }, TestUser.GLOBAL_ADMIN).catch(() => undefined);
      for (const edge of listed?.data?.actors.edges ?? []) {
        await parkActor(edge.node.id, ParkMode.Scrub, TestUser.GLOBAL_ADMIN).catch(() => undefined);
      }
      await deleteIdentity(identity!.identityId).catch(() => undefined);
    }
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

  // CM-05: "First name, last name … display name … are at most 128 characters. A longer value is refused." (The
  // limits are 64 and 63 since the product decision of 2026-12-14, see the boundary cases below; 148 is over both.)
  // Legacy sent a 150-character display name; in Phoenix the name is the two registration names, so the long value
  // goes in as the first name. Control: the same call with a short name creates the user ('should create a user').
  test('should throw error - create user with LONG NAME', async () => {
    const email = `long-name-${UniqueIDGenerator.getID()}@alkem.io`;
    const longName = `very l${'o'.repeat(140)}ng`;

    await expect(createUser({ email, firstName: longName })).rejects.toThrow(/registration of .* failed \(400\)/);

    const listed = await listActors({ email }, TestUser.GLOBAL_ADMIN);
    expect(listed.error).toBeUndefined();
    expect(listed.data!.actors.edges).toHaveLength(0);
  });

  // Product decision 2026-12-14 (page entry V3): "The server's limits stand: 64 for the first name, 63 for the
  // last. Ruling P26 is amended." (Before: P26, provisional, kept CM-05's 128 for the first name, and this case
  // expected a 128-character first name to be accepted.) Signed on the server as FC-SIGNUP-NAME-LIMIT (2026-11-30):
  // the two together fit the 128 of the full name. CM-05 still reads "at most 128" for the first and last name.
  // Boundary value analysis on both limits: the longest accepted value and the first refused one.
  test('a first name of 64 and a last name of 63 characters are accepted', async () => {
    const [firstName, lastName] = ['a'.repeat(64), 'b'.repeat(63)];

    const res = await createUser({ firstName, lastName });

    expect(res.error).toBeUndefined();
    expect(res.data?.createUser.profile.displayName).toEqual(`${firstName} ${lastName}`);
  });

  test.each`
    which           | names
    ${'first name'} | ${{ firstName: 'a'.repeat(65) }}
    ${'last name'}  | ${{ lastName: 'b'.repeat(64) }}
  `('a $which one character over its limit is refused and no user is created', async ({ names }) => {
    const email = `name-limit-${UniqueIDGenerator.getID()}@alkem.io`;

    await expect(createUser({ email, ...names })).rejects.toThrow(/registration of .* failed \(400\)/);

    const listed = await listActors({ email }, TestUser.GLOBAL_ADMIN);
    expect(listed.error).toBeUndefined();
    expect(listed.data!.actors.edges).toHaveLength(0);
  });

  // Phoenix: Kratos's registration form refuses the malformed address; no user is created.
  test('should throw error - create user with invalid email', async () => {
    await expect(createUser({ email: 'testEmail' })).rejects.toThrow();
  });
});
