/**
 * A session that outlives its user (contributor-management knowledge CM-26; legacy "deleted user - orphaned bearer",
 * SRA-G5 … SRA-N1).
 *
 * The rule: once an account is deleted, a session the user still holds must never be served as that user, must not
 * be answered with an error that tells an attacker anything about the deleted account, and must not disturb anybody
 * else. The sign-in identity goes with the account.
 *
 * The rule (graphql-guard knowledge GQL-06): a browser session ended on the server — here because the account was
 * deleted — is refused on its next request. Phoenix answers every request on it UNAUTHENTICATED, also for things a
 * visitor may read. (GQL-04, a bearer token of a deleted account answered as a visitor, is about bearer tokens, which
 * these sessions are not.) The sign-in identity is removed shortly after the deletion (in the
 * background), so those reads wait for it (bounded). The plain "session ends" and "delete twice" cases are in
 * delete-user.it-spec.ts.
 */
import {
  deleteIdentity,
  errorCode,
  execute,
  findIdentityByEmail,
  loginWithPassword,
  parkActor,
  ParkMode,
  PhoenixErrorCode,
  readAdminNode,
  TestUser,
  TestUserManager,
} from '@alkemio/tests-lib';
import { plainUser, type Person } from '../../_support/platform-users';
import { newSpace } from '../../journey/conversion/move.support';

const ADMIN = TestUser.GLOBAL_ADMIN;
const VIEWER = 'query OrphanViewer { viewer { id actor { id } platformRoles } }';
const NODE = 'query OrphanNode($id: UUID!) { node(id: $id) { id } }';
const exists = async (id: string) => ((await readAdminNode(id, ADMIN)).data?.node ?? null) !== null;
const signIn = (user: Person) => loginWithPassword(user.email, user.password).then(() => 'signed in', () => 'refused');

describe('A session whose user was deleted', () => {
  let publicSpace: string;

  beforeAll(async () => {
    publicSpace = (await newSpace({ account: (await TestUserManager.user(ADMIN)).accountId }, 'PUBLIC')).id;
  });

  describe.each`
    how                      | deleter
    ${'the user themselves'} | ${(user: Person) => user.actor}
    ${'the platform admin'}  | ${() => ADMIN}
  `('deleted by $how', ({ deleter }) => {
    let user: Person;
    let deletion: Awaited<ReturnType<typeof parkActor>>;

    beforeAll(async () => {
      user = await plainUser('orphan-user');
      // Control: before the deletion the session is served as the user.
      expect((await execute<any, any>(VIEWER as any, {}, user.actor)).data.viewer.actor.id).toBe(user.id);
      deletion = await parkActor(user.id, ParkMode.Scrub, deleter(user));
      expect(deletion.error, JSON.stringify(deletion.error)).toBeUndefined();
    });

    // SRA-G5
    test('the old session is never served as the user', async () => {
      const res = await execute<any, any>(VIEWER as any, {}, user.actor);
      expect(res.data?.viewer?.actor?.id).not.toBe(user.id);
      expect(res.data?.viewer?.platformRoles ?? []).toEqual([]);
    });

    // SRA-R2: one generic refusal, for the viewer and for a public read alike.
    test('every request on it is answered UNAUTHENTICATED, never a code that describes the deleted account', async () => {
      for (const res of [await execute<any, any>(VIEWER as any, {}, user.actor), await execute<any, any>(NODE as any, { id: publicSpace }, user.actor)]) {
        expect(errorCode(res)).toBe(PhoenixErrorCode.UNAUTHENTICATED);
        expect(JSON.stringify(res.error)).not.toContain(user.id);
        expect(JSON.stringify(res.error)).not.toContain(user.email);
      }
      // Control: the same public read is served to a visitor.
      expect((await execute<any, any>(NODE as any, { id: publicSpace }, 'anonymous')).data.node.id).toBe(publicSpace);
    });

    test('it cannot be used to write', async () => {
      expect(errorCode(await parkActor(user.id, ParkMode.Scrub, user.actor))).toBe(PhoenixErrorCode.UNAUTHENTICATED);
    });

    // SRA-N1
    test('the answer to the deletion carries no session or token material', async () => {
      const body = JSON.stringify(deletion.data);
      const secret = user.session.cookieHeader.split('=').slice(1).join('=').split(';')[0];
      expect(secret.length).toBeGreaterThan(10);
      expect(body).not.toContain(secret);
      expect(body.toLowerCase()).not.toMatch(/token|cookie|session/);
    });

    // SRA-E3: there is no way to keep the sign-in identity; it goes with the account.
    test('the sign-in identity is removed and the old password no longer signs in', async () => {
      await expect.poll(async () => !!(await findIdentityByEmail(user.email)), { timeout: 20_000, interval: 500 }).toBe(false);
      expect(await signIn(user)).toBe('refused');
    });
  });

  // SRA-R3
  test('a second user signed in at the same time is untouched by the first user\'s deletion', async () => {
    const [first, second] = [await plainUser('orphan-first'), await plainUser('orphan-second')];
    expect((await parkActor(first.id, ParkMode.Scrub, first.actor)).error).toBeUndefined();

    expect((await execute<any, any>(VIEWER as any, {}, second.actor)).data.viewer.actor.id).toBe(second.id);
    expect(await exists(second.id)).toBe(true);
    expect(await signIn(second)).toBe('signed in');
  });

  // SRA-E1
  test('a user whose sign-in identity is already gone is deleted cleanly', async () => {
    const user = await plainUser('orphan-noidentity');
    await deleteIdentity(user.identityId);
    expect(await findIdentityByEmail(user.email)).toBeUndefined();

    const res = await parkActor(user.id, ParkMode.Scrub, ADMIN);
    expect(res.error, JSON.stringify(res.error)).toBeUndefined();
    expect(await exists(user.id)).toBe(false);
  });
});
