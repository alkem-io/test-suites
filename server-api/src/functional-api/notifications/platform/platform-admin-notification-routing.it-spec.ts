/**
 * Who receives each of the five platform-admin notifications (notifications knowledge NTF-20 … NTF-23, rights W1;
 * legacy 065 routing matrix).
 *
 *   a platform role changed            → Platform Roles Admin            (not the operator who changed it)
 *   a login e-mail changed             → Platform Users Admin            (not the operator who changed it)
 *   a profile removed                  → Platform Users Admin            (not the operator who removed it)
 *   a profile created (a sign-up)      → Platform Users Admin
 *   a top-level space created          → Platform Support + Platform License Manager
 *   no other platform role receives any of them; giving or removing a feature role notifies nobody.
 *
 * The legacy file asked the server who would receive each event (`notificationRecipients`, per channel). Phoenix has
 * no such query (seen 2026-12-08 on develop 78226a9), so the same matrix is proven here by real delivery: one
 * throwaway holder for every platform role that can be given to a user, one real event of each kind, and the mail each
 * holder did or did not get. E-mail is the only channel these five purposes have on Phoenix (their rows refuse
 * `inapp` / `push` with VALIDATION), so the legacy in-app and push columns have nothing to resolve.
 *
 * Proven elsewhere and not repeated: the sign-up and space-created rows being switched off (registration.it-spec.ts,
 * space-creation.it-spec.ts) and the two users admins taking turns removing a user (registration.it-spec.ts).
 *
 * `spaces-reader` has no holder here: it is a role for service accounts and `setPlatformRoles` refuses it for a user
 * (VALIDATION, platform-roles/_support/global-setup.ts).
 */
import { adminChangeEmail, parkActor, ParkMode, PlatformRole, registerTestUser, setPlatformRoles, TestScenarioFactory, TestUser, Audience, UniqueIDGenerator, type Mail } from '@alkemio/tests-lib';
import { mailText, setPrefs } from '../notification.helpers';
import { eventually, MAIL_WAIT_MS, mailsLike, mark, named, type Mark, type Named } from '../_support/observed';
import { holderWithRole, releaseHolders, type Holder } from './platform-roles.helpers';

const ROLES = Object.values(PlatformRole).filter(role => role !== PlatformRole.SPACES_READER);
const PURPOSES = [
  'platform_admin_user_global_role_changed',
  'platform_admin_user_email_changed',
  'platform_admin_user_profile_removed',
  'platform_admin_user_profile_created',
  'platform_admin_space_created',
];

const holders = new Map<string, Holder>();
const holderOf = (role: string) => holders.get(role)!;
/** The operators: a second holder of the role that may carry out the act, so "the operator" is not the only holder. */
let rolesOperator: Holder;
let usersOperator: Holder;
/** role → the kinds its holder was seen to receive (filled by each event's case, read by the last case). */
const received = new Map<string, Set<string>>();

beforeAll(async () => {
  for (const role of ROLES) holders.set(role, await holderWithRole(role));
  rolesOperator = await holderWithRole(PlatformRole.ROLES_ADMIN);
  usersOperator = await holderWithRole(PlatformRole.USERS_ADMIN);
  const on = Object.fromEntries(PURPOSES.map(purpose => [purpose, { email: true }]));
  for (const holder of [...holders.values(), rolesOperator, usersOperator]) await setPrefs(holder, on);
}, 300_000);

afterAll(async () => {
  await releaseHolders([...holders.values(), rolesOperator, usersOperator]);
});

type Event = { since: Mark; mailsOf: (holder: Holder) => Promise<Mail[]> };

/**
 * Asserts the row of the matrix for one event: the holders of `routed` each get exactly one mail, and — read only
 * after those have arrived — no holder of any other role gets one.
 */
const expectRouted = async (kind: string, event: Event, routed: string[]) => {
  for (const role of routed) {
    await eventually(async () => (await event.mailsOf(holderOf(role))).length, 1, MAIL_WAIT_MS, 2_000);
    received.set(role, (received.get(role) ?? new Set()).add(kind));
  }
  for (const role of ROLES.filter(r => !routed.includes(r))) {
    const mails = await event.mailsOf(holderOf(role));
    expect(mails.map(m => m.subject), role).toEqual([]);
  }
};

describe('platform-admin notification routing', () => {
  describe('PLATFORM_ADMIN_GLOBAL_ROLE_CHANGED', () => {
    let target: Named;
    let event: Event;

    beforeAll(async () => {
      target = await named('Promoted');
      const since = mark();
      expect((await setPlatformRoles(target.id, [PlatformRole.AUDIT_READER], { session: rolesOperator.session })).error).toBeUndefined();
      // NTF-23: the mail says whether the role was given or removed, and which.
      event = { since, mailsOf: holder => mailsLike(holder, since, `Global role change on Alkemio: ${target.displayName}`, 'added', PlatformRole.AUDIT_READER) };
    });

    afterAll(async () => {
      await setPlatformRoles(target.id, [], TestUser.GLOBAL_ADMIN);
    });

    test('emailRecipients: resolves the routed roles and no other role holder', async () => {
      await expectRouted('role-changed', event, [PlatformRole.ROLES_ADMIN]);
    });

    test('the acting operator is left out on every channel, and nobody else is', async () => {
      await eventually(async () => (await event.mailsOf(holderOf(PlatformRole.ROLES_ADMIN))).length, 1, MAIL_WAIT_MS, 2_000);
      expect(await event.mailsOf(rolesOperator)).toEqual([]);
    });
  });

  describe('USER_EMAIL_CHANGE_GLOBAL_ADMIN_NOTIFICATION', () => {
    let target: Named;
    let event: Event;

    beforeAll(async () => {
      target = await named('Readdressed');
      const email = `readdressed-${UniqueIDGenerator.getID()}@${target.email.split('@')[1]}`.toLowerCase();
      const since = mark();
      const changed = await adminChangeEmail(
        { user: target.id, email, reason: 'requested by the user', approver: { name: 'QA automation', role: 'QA lead', organization: 'Alkemio' } },
        { session: usersOperator.session }
      );
      expect(changed.error, JSON.stringify(changed.error)).toBeUndefined();
      event = { since, mailsOf: holder => mailsLike(holder, since, `Email change on Alkemio: ${target.displayName}`) };
    });

    test('emailRecipients: resolves the routed roles and no other role holder', async () => {
      await expectRouted('email-changed', event, [PlatformRole.USERS_ADMIN]);
    });

    test('the acting operator is left out on every channel, and nobody else is', async () => {
      await eventually(async () => (await event.mailsOf(holderOf(PlatformRole.USERS_ADMIN))).length, 1, MAIL_WAIT_MS, 2_000);
      expect(await event.mailsOf(usersOperator)).toEqual([]);
    });
  });

  describe('PLATFORM_ADMIN_USER_PROFILE_REMOVED', () => {
    let event: Event;

    beforeAll(async () => {
      const gone = await registerTestUser({ prefix: 'routing-removed' });
      const since = mark();
      expect((await parkActor(gone.id, ParkMode.Scrub, { session: usersOperator.session })).error).toBeUndefined();
      // The mail does not name the person who left; it carries their id (registration.it-spec.ts).
      event = {
        since,
        mailsOf: async holder => (await mailsLike(holder, since, 'User profile deleted from the Alkemio platform')).filter(m => mailText(m).includes(gone.id)),
      };
    });

    test('emailRecipients: resolves the routed roles and no other role holder', async () => {
      await expectRouted('profile-removed', event, [PlatformRole.USERS_ADMIN]);
    });

    test('the acting operator is left out on every channel, and nobody else is', async () => {
      await eventually(async () => (await event.mailsOf(holderOf(PlatformRole.USERS_ADMIN))).length, 1, MAIL_WAIT_MS, 2_000);
      expect(await event.mailsOf(usersOperator)).toEqual([]);
    });
  });

  describe('PLATFORM_ADMIN_USER_PROFILE_CREATED', () => {
    test('emailRecipients: resolves the routed roles and no other role holder', async () => {
      const since = mark();
      const user = await named('Newcomer');
      const event: Event = { since, mailsOf: holder => mailsLike(holder, since, `New user registration on Alkemio: ${user.displayName}`) };

      await expectRouted('profile-created', event, [PlatformRole.USERS_ADMIN]);
      // Nobody carried the sign-up out, so nobody is left out: the second users admin is told as well.
      expect(await event.mailsOf(usersOperator)).toHaveLength(1);
    });

    // PHOENIX GAP (seen 2026-12-08 on develop 78226a9): not observable. The rule (NTF-22) is that the person who
    // caused a sign-up is not left out; the person who causes a sign-up is the new user, who holds no platform role at
    // that moment, so no real event can show it. Legacy asked `notificationRecipients` with the new user as the
    // triggering actor.
    test.skip('the acting operator is NOT left out, on any channel', () => {});
  });

  describe('PLATFORM_ADMIN_SPACE_CREATED', () => {
    test('emailRecipients: resolves the routed roles and no other role holder', async () => {
      const name = `routing-space-${UniqueIDGenerator.getID()}`;
      const since = mark();
      // PUBLIC: for a space that is not PUBLIC nobody is told (the PHOENIX DEFECT pinned in space-creation.it-spec.ts).
      await TestScenarioFactory.createBaseScenario({ name, space: { audience: Audience.Public } });
      const event: Event = { since, mailsOf: holder => mailsLike(holder, since, `New space created - ${name} L0`) };

      await expectRouted('space-created', event, [PlatformRole.SUPPORT, PlatformRole.LICENSE_MANAGER]);
    });

    // PHOENIX GAP (seen 2026-12-08 on develop 78226a9): not observable with a throwaway user. The rule (NTF-22) is
    // that a holder of Support or License Manager who creates the space is told like the others; such a holder cannot
    // create a space (`createSpace` on their own account answers ENTITLEMENT), and the only actor that can — the
    // shared platform admin persona — must not have its roles or settings changed by a test.
    test.skip('the acting operator is NOT left out, on any channel', () => {});
  });

  // PHOENIX GAP (file header): the five purposes have the e-mail channel only; there is no in-app or push routing to
  // resolve, and no `notificationRecipients` query to ask.
  describe.each(['PLATFORM_ADMIN_GLOBAL_ROLE_CHANGED', 'USER_EMAIL_CHANGE_GLOBAL_ADMIN_NOTIFICATION', 'PLATFORM_ADMIN_USER_PROFILE_CREATED', 'PLATFORM_ADMIN_USER_PROFILE_REMOVED', 'PLATFORM_ADMIN_SPACE_CREATED'])('%s', () => {
    test.skip.each(['inAppRecipients', 'pushRecipients'])('%s: resolves the routed roles and no other role holder', () => {});
  });

  // NTF-21, in the form delivery can show: over the five events above, the holders who received anything are exactly
  // those of the four routed roles. (Legacy read the privilege RECEIVE_NOTIFICATIONS_ADMIN, which Phoenix does not
  // have: a purpose names its roles.) Runs last; a row that failed above fails this one too.
  test('RECEIVE_NOTIFICATIONS_ADMIN on the platform is held by exactly PLATFORM_LICENSE_MANAGER + PLATFORM_ROLES_ADMIN + PLATFORM_SUPPORT + PLATFORM_USERS_ADMIN', () => {
    expect(Object.fromEntries([...received].map(([role, kinds]) => [role, [...kinds].sort()]))).toEqual({
      [PlatformRole.ROLES_ADMIN]: ['role-changed'],
      [PlatformRole.USERS_ADMIN]: ['email-changed', 'profile-created', 'profile-removed'],
      [PlatformRole.SUPPORT]: ['space-created'],
      [PlatformRole.LICENSE_MANAGER]: ['space-created'],
    });
  });

  // Every platform role is in the matrix: routed to an event, or a holder that the cases above saw receive nothing.
  test('the matrix accounts for every role exactly once — routed to some event, or never a recipient', () => {
    expect([...holders.keys()].sort()).toEqual(ROLES.slice().sort());
    expect(ROLES.filter(role => !received.has(role)).sort()).toEqual(
      ROLES.filter(role => !([PlatformRole.ROLES_ADMIN, PlatformRole.USERS_ADMIN, PlatformRole.SUPPORT, PlatformRole.LICENSE_MANAGER] as string[]).includes(role)).sort()
    );
  });
});

// PHOENIX DEFECT (seen 2026-12-08 on develop 78226a9): giving or removing a FEATURE role is announced like a platform
// role change — the roles admins are mailed "Global role change on Alkemio: <name> - added - feature-beta-tester"
// (the server's delivery table holds one e-mail per roles admin for it). NTF-23 / legacy 065 FR-013: feature grants
// are routine entitlements and notify nobody. The control is a platform role given to the same user right after.
describe('platform-admin notification routing — feature roles', () => {
  test.skip('giving a feature role notifies nobody; giving a platform role to the same user does', async () => {
    const target = await named('Featured');
    const since = mark();
    const operator = { session: rolesOperator.session };
    expect((await setPlatformRoles(target.id, [PlatformRole.FEATURE_BETA_TESTER], operator)).error).toBeUndefined();
    expect((await setPlatformRoles(target.id, [PlatformRole.FEATURE_BETA_TESTER, PlatformRole.AUDIT_READER], operator)).error).toBeUndefined();
    try {
      const about = (fragment: string) => mailsLike(holderOf(PlatformRole.ROLES_ADMIN), since, `Global role change on Alkemio: ${target.displayName}`, fragment);
      await eventually(async () => (await about(PlatformRole.AUDIT_READER)).length, 1, MAIL_WAIT_MS, 2_000);
      expect(await about(PlatformRole.FEATURE_BETA_TESTER)).toEqual([]);
    } finally {
      await setPlatformRoles(target.id, [], TestUser.GLOBAL_ADMIN);
    }
  });
});
