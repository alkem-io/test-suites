import { parkActor, ParkMode, PlatformRole, registerTestUser, UniqueIDGenerator } from '@alkemio/tests-lib';
import { mailsTo, mailText, setPrefs, settle } from '../notification.helpers';
import { eventually, MAIL_WAIT_MS, mailsLike, mark, type Mark } from '../_support/observed';
import { holderWithRole, NOT_ROUTED_ROLES, releaseHolders, type Holder } from './platform-roles.helpers';

/**
 * `platform_admin_user_profile_created` is routed to the holders of the users-admin platform role (legacy Platform
 * Users Admin) — mail "New user registration on Alkemio: <name>". Phoenix: a sign-up through Kratos creates the user
 * (registerTestUser); every holder here is a throwaway with exactly one platform role, so a row can be muted without
 * touching a persona (see platform-roles.helpers.ts). The legacy personas may hold several roles and are ignored.
 *
 * `platform_admin_user_profile_removed` goes to the same role, minus the operator who removed the user (NTF-22,
 * NTF-26). Phoenix: a user is removed with `parkActor(id, SCRUB)`. Its mail does not name the person who left
 * (subject "User profile deleted from the Alkemio platform", body "… User ID: <id>"), where the legacy subject ended
 * in ": <display name>" — the removal cases therefore match the mail of their own removal on the id in the body.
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

describe('Notifications - User removal', () => {
  const REMOVED_SUBJECT = 'User profile deleted from the Alkemio platform';
  let otherUsersAdmin: Holder;

  beforeAll(async () => {
    otherUsersAdmin = await holderWithRole(PlatformRole.USERS_ADMIN);
    for (const h of [usersAdmin, otherUsersAdmin, ...notRouted]) await setPrefs(h, { platform_admin_user_profile_removed: { email: true } });
  });

  afterAll(async () => {
    await releaseHolders([otherUsersAdmin]);
  });

  /** The mails that announce the removal of this one user to `holder`. */
  const removalMails = async (holder: Holder, since: Mark, removedId: string) =>
    (await mailsLike(holder, since, REMOVED_SUBJECT)).filter(m => mailText(m).includes(removedId));

  /** `operator` removes a new throwaway user; returns the mark taken before and the id of the user who left. */
  const removeUserAs = async (operator: Holder, tag: string) => {
    const user = await registerTestUser({ prefix: `removed-${tag}` });
    const since = mark();
    expect((await parkActor(user.id, ParkMode.Scrub, { session: operator.session })).error).toBeUndefined();
    return { since, removedId: user.id };
  };

  test('User removed by Platform Users Admin - the acting operator(0) is left out, the other Users Admin(1) gets notifications', async () => {
    const { since, removedId } = await removeUserAs(usersAdmin, 'fix');

    await eventually(async () => (await removalMails(otherUsersAdmin, since, removedId)).length, 1, MAIL_WAIT_MS, 2_000);
    expect(await removalMails(usersAdmin, since, removedId)).toEqual([]);
    for (const h of notRouted) expect(await removalMails(h, since, removedId), h.role).toEqual([]);
  });

  test('User removed by the other Users Admin - Platform Users Admin(1) gets notifications, the acting operator(0) does not', async () => {
    const { since, removedId } = await removeUserAs(otherUsersAdmin, 'pool');

    await eventually(async () => (await removalMails(usersAdmin, since, removedId)).length, 1, MAIL_WAIT_MS, 2_000);
    expect(await removalMails(otherUsersAdmin, since, removedId)).toEqual([]);
    for (const h of notRouted) expect(await removalMails(h, since, removedId), h.role).toEqual([]);
  });
});
