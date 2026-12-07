/**
 * Account deletion: the recent-sign-in condition (contributor-management knowledge CM-24; legacy 054 "portable
 * delta", TC-01 / TC-02).
 *
 * The rule: a user may delete their own account only on a session that signed in recently; the check before the
 * deletion says whether the session is recent enough.
 *
 * Phoenix: `deletePreflight(id).sessionFresh`. The blockers (TC-05) are in delete-own-account.it-spec.ts and "a user
 * cannot delete somebody else" (TC-18) is in delete-user.it-spec.ts; neither is repeated here.
 */
import { parkActor, ParkMode, readAdminNode, readDeletePreflight, TestUser } from '@alkemio/tests-lib';
import { plainUser } from '../../_support/platform-users';

const ADMIN = TestUser.GLOBAL_ADMIN;

describe('Account deletion and the age of the session', () => {
  // TC-02
  test('right after signing in the check reports the session as recent, and the deletion goes through', async () => {
    const user = await plainUser('delage-fresh');
    const check = await readDeletePreflight(user.id, user.actor);
    expect(check.error, JSON.stringify(check.error)).toBeUndefined();
    expect(check.data!.deletePreflight).toMatchObject({ allowed: true, sessionFresh: true });

    expect((await parkActor(user.id, ParkMode.Scrub, user.actor)).error).toBeUndefined();
    expect(((await readAdminNode(user.id, ADMIN)).data?.node ?? null)).toBeNull();
  });

  test('the recent-sign-in answer is about the reader\'s own deletion: the platform admin checking a user is not told the user\'s session is recent', async () => {
    const user = await plainUser('delage-other');
    const check = await readDeletePreflight(user.id, ADMIN);
    expect(check.error, JSON.stringify(check.error)).toBeUndefined();
    expect(check.data!.deletePreflight.allowed).toBe(true);
    expect(check.data!.deletePreflight.sessionFresh).not.toBe(true);
  });

  // TC-01: the refusal on an old session. A test cannot make a session old: the limit is counted from the sign-in
  // and nothing in the API moves that moment. It needs either a waiting test (as long as the limit) or a server-side
  // switch for the limit; until one exists the negative half of the rule is checked by hand.
  test.todo('a deletion on a session older than the limit is refused, also when called directly, and the check reports the session as not recent');
});
