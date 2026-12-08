/**
 * A platform admin changes a user's login e-mail (admin-operations knowledge OPS-45, OPS-47).
 *
 * Phoenix: `adminChangeEmail(user, email, reason, approver)` answers a status and the user (served since develop
 * 78226a9). Every case runs on a throwaway user.
 */
import {
  adminChangeEmail,
  errorCode,
  listActors,
  PhoenixErrorCode,
  registerTestUser,
  TestUser,
  UniqueIDGenerator,
  type TestUserAccount,
} from '@alkemio/tests-lib';

const approver = { name: 'QA automation', role: 'QA lead', organization: 'Alkemio' };
const newAddress = (user: TestUserAccount) => `changed-${UniqueIDGenerator.getID()}@${user.email.split('@')[1]}`.toLowerCase();
const idsWithEmail = async (email: string) =>
  (await listActors({ email }, TestUser.GLOBAL_ADMIN)).data?.actors.edges.map(e => e.node.id) ?? [];

describe('Admin changes a user e-mail', () => {
  test('the change completes: the user is found under the new address and no longer under the old one', async () => {
    const user = await registerTestUser({ prefix: 'email-change' });
    const email = newAddress(user);

    const res = await adminChangeEmail({ user: user.id, email, reason: 'requested by the user', approver }, TestUser.GLOBAL_ADMIN);
    expect(res.error, JSON.stringify(res.error)).toBeUndefined();
    expect(res.data!.adminChangeEmail).toMatchObject({ status: 'COMPLETED', user: { id: user.id } });

    expect(await idsWithEmail(email)).toContain(user.id);
    expect(await idsWithEmail(user.email)).not.toContain(user.id);
  });

  test('an address that another user holds is refused and nothing changes', async () => {
    const user = await registerTestUser({ prefix: 'email-change' });
    const holder = await registerTestUser({ prefix: 'email-holder' });
    const res = await adminChangeEmail({ user: user.id, email: holder.email, reason: 'test', approver }, TestUser.GLOBAL_ADMIN);
    expect(errorCode(res)).toBe(PhoenixErrorCode.CONFLICT);
    expect(await idsWithEmail(user.email)).toContain(user.id);
    expect(await idsWithEmail(holder.email)).toEqual([holder.id]);
  });

  test.each`
    what                    | change
    ${'an invalid address'} | ${{ email: 'not-an-email' }}
    ${'no reason'}          | ${{ reason: '' }}
    ${'no approver name'}   | ${{ approver: { ...approver, name: '' } }}
  `('a change with $what is refused and nothing changes', async ({ change }) => {
    const user = await registerTestUser({ prefix: 'email-change' });
    const res = await adminChangeEmail({ user: user.id, email: newAddress(user), reason: 'test', approver, ...change }, TestUser.GLOBAL_ADMIN);
    expect(errorCode(res)).toBe(PhoenixErrorCode.VALIDATION);
    expect(await idsWithEmail(user.email)).toContain(user.id);
  });

  test('a registered user without a platform role is refused — for another user and for themselves', async () => {
    const user = await registerTestUser({ prefix: 'email-change' });
    const other = await registerTestUser({ prefix: 'email-other' });
    for (const actor of [{ session: other.session }, { session: user.session }]) {
      const res = await adminChangeEmail({ user: user.id, email: newAddress(user), reason: 'test', approver }, actor);
      expect(errorCode(res)).toBe(PhoenixErrorCode.FORBIDDEN);
    }
    expect(await idsWithEmail(user.email)).toContain(user.id);
  });

  test('an unknown user is refused', async () => {
    const res = await adminChangeEmail(
      { user: '00000000-0000-4000-8000-000000000000', email: `nobody-${UniqueIDGenerator.getID()}@alkem.io`.toLowerCase(), reason: 'test', approver },
      TestUser.GLOBAL_ADMIN
    );
    expect(errorCode(res)).toBe(PhoenixErrorCode.NOT_FOUND);
  });
});
