import { PlatformRole, registerTestUser, UniqueIDGenerator } from '@alkemio/tests-lib';
import { mailsTo, setPrefs, settle } from '../notification.helpers';
import { holderWithRole, NOT_ROUTED_ROLES, releaseHolders, type Holder } from './platform-roles.helpers';

/**
 * `platform_admin_user_profile_created` is routed to the holders of the users-admin platform role (legacy Platform
 * Users Admin) — mail "New user registration on Alkemio: <name>". Phoenix: a sign-up through Kratos creates the user
 * (registerTestUser); every holder here is a throwaway with exactly one platform role, so a row can be muted without
 * touching a persona (see platform-roles.helpers.ts). The legacy personas may hold several roles and are ignored.
 *
 * PHOENIX GAP (removal): `platform_admin_user_profile_removed` has no handler in core and there is no delete-user
 * mutation (lib actors.ts), so the two removal cases are skipped.
 */
const uniqueId = UniqueIDGenerator.getID();
let usersAdmin: Holder;
let notRouted: Holder[];

beforeAll(async () => {
  usersAdmin = await holderWithRole(PlatformRole.USERS_ADMIN);
  notRouted = await Promise.all(NOT_ROUTED_ROLES.map(holderWithRole));
  for (const h of [usersAdmin, ...notRouted]) await setPrefs(h, { platform_admin_user_profile_created: { email: true } });
});

afterAll(async () => {
  await releaseHolders([usersAdmin, ...(notRouted ?? [])]);
});

/** Signs a user up with a run-unique name; returns the subject of the mail it triggers. */
const signUp = async (tag: string) => {
  const last = `${tag}${uniqueId}`.replace(/[^a-z0-9]/gi, '');
  await registerTestUser({ prefix: `reg-${tag}`, name: { first: 'Reg', last } });
  return `New user registration on Alkemio: Reg ${last}`;
};

describe('Notifications - User registration', () => {
  test('User sign up - Platform Users Admin(1) gets notifications; no other role holder', async () => {
    const since = Date.now() - 1_000;
    const subject = await signUp('signup');
    await settle();

    expect((await mailsTo(usersAdmin, since, subject)).map(m => m.subject)).toEqual([subject]);
    for (const h of notRouted) expect(await mailsTo(h, since, subject), h.role).toEqual([]);
  });

  test('User sign up - Platform Users Admin(0) with the row switched off, nobody else either', async () => {
    await setPrefs(usersAdmin, { platform_admin_user_profile_created: { email: false } });
    try {
      const since = Date.now() - 1_000;
      const subject = await signUp('muted');
      await settle();

      for (const h of [usersAdmin, ...notRouted]) expect(await mailsTo(h, since, subject), h.role).toEqual([]);
    } finally {
      await setPrefs(usersAdmin, { platform_admin_user_profile_created: { email: true } });
    }
  });
});

// PHOENIX GAP: `platform_admin_user_profile_removed` has no handler in core and there is no delete-user mutation.
describe('Notifications - User removal', () => {
  test.skip('User removed by Platform Users Admin - the acting operator(0) is left out, the other Users Admin(1) gets notifications', () => {});
  test.skip('User removed by the other Users Admin - Platform Users Admin(1) gets notifications, the acting operator(0) does not', () => {});
});
