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
 * Two ways of asking, both used here:
 *  - real delivery: one throwaway holder for every platform role that can be given to a user, one real event of each
 *    kind, and the mail each holder did or did not get (the `emailRecipients` cases and "left out");
 *  - the recipient preview `notificationRecipients` (served on develop 8483734, not yet on 78226a9; the legacy file
 *    used the query of the same name): who would be told about a fact, per channel, without anything being sent. It
 *    is asked as the throwaway settings admin and is how the in-app and push columns are read — a push cannot be
 *    observed, and four of the five purposes have the three channels on Phoenix with in-app and push off by default
 *    (`platform_admin_user_email_changed` has e-mail only). Every holder has every channel of every purpose on.
 *    The push column is true only while the holder has push budget left in the running minute (the platform option
 *    `notifications.push.max_per_minute`, 10): the holders here are real role holders, so every sign-up, role change
 *    and public space of the whole stack is pushed to them. One file at a time (the nightly) that is a handful; with
 *    other suites running against the same stack the ten are spent and the six push cases read an empty list (seen
 *    2026-12-14: 100+ sign-ups a minute from parallel runs). Run this file on a quiet stack.
 *
 * Proven elsewhere and not repeated: the sign-up and space-created rows being switched off (registration.it-spec.ts,
 * space-creation.it-spec.ts) and the two users admins taking turns removing a user (registration.it-spec.ts).
 *
 * `spaces-reader` has no holder here: it is a role for service accounts and `setPlatformRoles` refuses it for a user
 * (VALIDATION, platform-roles/_support/global-setup.ts).
 */
import {
  adminChangeEmail,
  Audience,
  execute,
  parkActor,
  ParkMode,
  PlatformRole,
  registerTestUser,
  setPlatformRoles,
  TestScenarioFactory,
  TestUser,
  TestUserManager,
  UniqueIDGenerator,
  unwrap,
  ViewerDocument,
  type GraphqlActor,
  type Mail,
} from '@alkemio/tests-lib';
import { platformId } from '../../journey/conversion/move.support';
import { readNotificationPrefs } from '../../push-notifications/push-notifications.request.params';
import { mailText, setPrefs } from '../notification.helpers';
import { eventually, MAIL_WAIT_MS, mailsLike, mark, named, type Mark, type Named } from '../_support/observed';
import { holderWithRole, releaseHolders, ROLE_LABEL, type Holder } from './platform-roles.helpers';

const ROLES = Object.values(PlatformRole).filter(role => role !== PlatformRole.SPACES_READER);
const PURPOSES = [
  'platform_admin_user_global_role_changed',
  'platform_admin_user_email_changed',
  'platform_admin_user_profile_removed',
  'platform_admin_user_profile_created',
  'platform_admin_space_created',
];

/**
 * The shared platform admin persona: the only actor that can create a top-level space here, and a holder of Platform
 * Support and Platform License Manager among its roles. Read, never written.
 */
const OPERATOR = TestUser.GLOBAL_ADMIN;

const holders = new Map<string, Holder>();
const holderOf = (role: string) => holders.get(role)!;
/** The operators: a second holder of the role that may carry out the act, so "the operator" is not the only holder. */
let rolesOperator: Holder;
let usersOperator: Holder;
type OwnSpace = { id: string; name: string; since: Mark };
let made: Promise<OwnSpace> | undefined;
/**
 * A PUBLIC top-level space created by the shared platform admin persona: the event of the delivery case of
 * PLATFORM_ADMIN_SPACE_CREATED and the subject of two preview cases. Made once, by the first case that asks, so each
 * of the three can be run on its own.
 */
const ownSpace = () =>
  (made ??= (async () => {
    const name = `routing-own-space-${UniqueIDGenerator.getID()}`;
    const since = mark();
    const scenario = await TestScenarioFactory.createBaseScenario({ name, creator: OPERATOR, space: { audience: Audience.Public } });
    return { id: scenario.space!.id, name, since };
  })());
/** role → the kinds its holder was seen to receive (filled by each event's case, read by the last case). */
const received = new Map<string, Set<string>>();

beforeAll(async () => {
  for (const role of ROLES) holders.set(role, await holderWithRole(role));
  rolesOperator = await holderWithRole(PlatformRole.ROLES_ADMIN);
  usersOperator = await holderWithRole(PlatformRole.USERS_ADMIN);
  // Every channel a purpose has, on: e-mail is on by default, in-app and push are not.
  const kinds = unwrap(
    await execute<{ config: { notificationKinds: { type: string; channels: string[] }[] } }>('query PlatformAdminKinds { config { notificationKinds { type channels } } }', {}, 'anonymous'),
    'notification kinds'
  ).config.notificationKinds;
  const on = Object.fromEntries(PURPOSES.map(purpose => [purpose, Object.fromEntries(kinds.find(k => k.type === purpose)!.channels.map(channel => [channel, true]))]));
  for (const holder of [...holders.values(), rolesOperator, usersOperator]) await setPrefs(holder, on);
}, 300_000);

afterAll(async () => {
  await releaseHolders([...holders.values(), rolesOperator, usersOperator]);
});

type Event = { since: Mark; mailsOf: (holder: Holder) => Promise<Mail[]> };

const CHANNELS = ['emailRecipients', 'inAppRecipients', 'pushRecipients'] as const;
type Channel = (typeof CHANNELS)[number];
/** A fact as the server records it: its kind, what it is about, and its payload. */
type Fact = { sourceKind: string; purpose: string; entityId: string; triggeredBy?: string; context: Record<string, unknown> };
type Preview = Record<Channel, { id: string }[]> & { endCursor: string | null; hasNextPage: boolean };

const PREVIEW = `query WhoWouldBeTold($eventData: NotificationRecipientsInput!, $after: String) {
  notificationRecipients(eventData: $eventData, first: 100, after: $after) {
    emailRecipients { id } inAppRecipients { id } pushRecipients { id } endCursor hasNextPage
  }
}`;

/**
 * The ids of everyone the server would tell about the fact, per channel. Nothing is sent or stored. The asker must be
 * a settings admin who can read what the fact is about: the throwaway settings admin, or — for a fact about the
 * platform itself, which that holder cannot read — the platform admin persona.
 */
const wouldTell = async (eventData: Fact, asker: GraphqlActor = { session: holderOf(PlatformRole.SETTINGS_ADMIN).session }): Promise<Record<Channel, string[]>> => {
  const told: Record<Channel, string[]> = { emailRecipients: [], inAppRecipients: [], pushRecipients: [] };
  let after: string | null = null;
  do {
    const page: Preview = unwrap(
      await execute<{ notificationRecipients: Preview }, { eventData: Fact; after: string | null }>(PREVIEW, { eventData, after }, asker),
      `recipients of ${eventData.purpose}`
    ).notificationRecipients;
    for (const channel of CHANNELS) told[channel].push(...page[channel].map(face => face.id));
    after = page.hasNextPage ? page.endCursor : null;
  } while (after);
  return told;
};

/** The roles whose holder here is among the ids. */
const rolesAmong = (ids: string[]) => ROLES.filter(role => ids.includes(holderOf(role).id)).sort();

const refs = (actors: string[], subjects: string[]) => ({ actors, subjects });
/** A sign-up of `user`. The fact names nobody else: the person who causes a sign-up is the person who signs up. */
const signUpOf = (user: string): Fact => ({
  sourceKind: 'identity.registered.v1',
  purpose: 'platform_admin_user_profile_created',
  entityId: user,
  triggeredBy: user,
  context: { refs: refs([user], []), actor_facts: {}, authoring: true },
});
/** The creation of the top-level space `space` by `creator`. */
const spaceCreatedBy = (space: string, creator: string): Fact => ({
  sourceKind: 'space.created.v1',
  purpose: 'platform_admin_space_created',
  entityId: space,
  triggeredBy: creator,
  context: { attribution: { effective: creator }, authoring: true, occurred_at: new Date().toISOString(), refs: refs([creator], [space]), subject_id: space },
});
/** `operator` gives the platform role `added` to `target`. */
const roleGivenBy = (target: string, operator: string, added: string): Fact => ({
  sourceKind: 'platform.role.changed.v1',
  purpose: 'platform_admin_user_global_role_changed',
  entityId: target,
  triggeredBy: operator,
  context: { actor_id: operator, attribution: { effective: operator }, occurred_at: new Date().toISOString(), refs: refs([target, operator], [target]), authoring: true, added: [added], removed: [] },
});
/** `operator` removes the profile of `removed`. The fact is about the platform. */
const profileRemovedBy = async (removed: string, operator: string): Promise<Fact> => ({
  sourceKind: 'identity.user_profile_removed.v1',
  purpose: 'platform_admin_user_profile_removed',
  entityId: await platformId(),
  triggeredBy: operator,
  context: { removed_user_id: removed, operator_id: operator, refs: refs([], [removed]), authoring: false },
});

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
      // NTF-23: the mail says whether the role was given or removed, and shows the role by its name — the label, not
      // the slug (the subject carried the slug `audit-reader` until server-go #113, develop 3fa5410 of 2026-12-13,
      // restored the legacy copy; this case and the four that depend on it were red from then until 2026-12-14).
      event = {
        since,
        mailsOf: holder => mailsLike(holder, since, `Global role change on Alkemio: ${target.displayName}`, `added - ${ROLE_LABEL[PlatformRole.AUDIT_READER]}`),
      };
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

    // Ruled on 2026-12-11 (CTO verdicts on the notification run; closes register RUL-11): the acting platform admin
    // keeps e-mail and in-app and is left out of push only, as on the old server. The other holder of the role is the
    // control: named on all three channels.
    // No real event can show this: a sign-up is caused by the new user, who holds no platform role at that moment.
    // The preview is asked about a fact that could not occur as such — the sign-up of someone who is a users admin.
    test('the acting operator keeps e-mail and in-app and is left out of push only', async () => {
      const told = await wouldTell(signUpOf(usersOperator.id));

      for (const channel of CHANNELS) expect(told[channel], `${channel}: the other users admin`).toContain(holderOf(PlatformRole.USERS_ADMIN).id);
      for (const channel of CHANNELS) {
        if (channel === 'pushRecipients') expect(told[channel], 'push: the users admin who signed up').not.toContain(usersOperator.id);
        else expect(told[channel], `${channel}: the users admin who signed up`).toContain(usersOperator.id);
      }
    });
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

    // NTF-16, by real delivery. A throwaway holder cannot create a top-level space (`createSpace` answers ENTITLEMENT
    // on their own account and FORBIDDEN on another's; so does the shared Platform Support persona), so the operator
    // is the shared platform admin persona, which holds Platform Support and Platform License Manager among its
    // roles. Nothing of the persona is written: its roles and its row are read, and the case fails on the spot if the
    // row is off. The controls are the throwaway holders of the two routed roles, told about the same space. Only
    // e-mail can be shown this way: the persona's in-app and push rows are off and are not a test's to switch on —
    // the three channels together are the next case.
    test('the acting operator is NOT left out by e-mail: a Platform Support holder who creates a space is mailed like the others', async () => {
      const operator = await TestUserManager.user(OPERATOR);
      expect(unwrap(await execute(ViewerDocument, {}, OPERATOR), 'operator').viewer.platformRoles).toEqual(expect.arrayContaining([PlatformRole.SUPPORT, PlatformRole.LICENSE_MANAGER]));
      const row = (await readNotificationPrefs(operator.id, OPERATOR)).platform_admin_space_created;
      expect(row?.email, 'the e-mail row of the shared platform admin persona is off: switch it back on by hand, a test never writes it').toBe(true);

      const { name, since } = await ownSpace();
      const subject = `New space created - ${name} L0`;

      for (const role of [PlatformRole.SUPPORT, PlatformRole.LICENSE_MANAGER]) {
        await eventually(async () => (await mailsLike(holderOf(role), since, subject)).length, 1, MAIL_WAIT_MS, 2_000);
      }
      await eventually(async () => (await mailsLike(OPERATOR, since, subject)).length, 1, MAIL_WAIT_MS, 2_000);
    });

    // Ruled on 2026-12-11 (CTO verdicts on the notification run; closes register RUL-11): the person who creates a
    // space keeps e-mail and in-app and is left out of push only, as on the old server. The License Manager holder is
    // the control: named on all three channels.
    // The fact is the creation of the space of the case above, told as if the throwaway Support holder had made it.
    test('the acting operator keeps e-mail and in-app and is left out of push only', async () => {
      const creator = holderOf(PlatformRole.SUPPORT);
      const told = await wouldTell(spaceCreatedBy((await ownSpace()).id, creator.id));

      for (const channel of CHANNELS) expect(told[channel], `${channel}: the license manager`).toContain(holderOf(PlatformRole.LICENSE_MANAGER).id);
      for (const channel of CHANNELS) {
        if (channel === 'pushRecipients') expect(told[channel], 'push: the support holder who created the space').not.toContain(creator.id);
        else expect(told[channel], `${channel}: the support holder who created the space`).toContain(creator.id);
      }
    });
  });

  describe('in-app and push', () => {
    let someone: Named;
    const rows: [string, { routed: string[]; elsewhere?: string[]; asker?: GraphqlActor; fact: () => Fact | Promise<Fact> }][] = [
      ['PLATFORM_ADMIN_GLOBAL_ROLE_CHANGED', { routed: [PlatformRole.ROLES_ADMIN], fact: () => roleGivenBy(someone.id, rolesOperator.id, PlatformRole.AUDIT_READER) }],
      [
        'USER_EMAIL_CHANGE_GLOBAL_ADMIN_NOTIFICATION',
        {
          routed: [PlatformRole.USERS_ADMIN],
          elsewhere: [],
          fact: () => ({
            sourceKind: 'identity.email_changed.v1',
            purpose: 'platform_admin_user_email_changed',
            entityId: someone.id,
            triggeredBy: usersOperator.id,
            context: {
              refs: refs([someone.id, usersOperator.id], [someone.id]),
              actor_facts: { [someone.id]: { old_email: someone.email, new_email: `moved-${someone.email}` } },
              correlation_id: someone.id,
              approver: { name: 'QA automation', role: 'QA lead' },
              reason: 'requested by the user',
              authoring: true,
            },
          }),
        },
      ],
      ['PLATFORM_ADMIN_USER_PROFILE_CREATED', { routed: [PlatformRole.USERS_ADMIN], fact: () => signUpOf(someone.id) }],
      ['PLATFORM_ADMIN_USER_PROFILE_REMOVED', { routed: [PlatformRole.USERS_ADMIN], asker: TestUser.GLOBAL_ADMIN, fact: () => profileRemovedBy(someone.id, usersOperator.id) }],
      [
        'PLATFORM_ADMIN_SPACE_CREATED',
        { routed: [PlatformRole.SUPPORT, PlatformRole.LICENSE_MANAGER], fact: async () => spaceCreatedBy((await ownSpace()).id, (await TestUserManager.user(OPERATOR)).id) },
      ],
    ];

    beforeAll(async () => {
      someone = await named('Someone');
    });

    describe.each(rows)('%s', (_kind, row) => {
      test.each(['inAppRecipients', 'pushRecipients'] as const)('%s: resolves the routed roles and no other role holder', async channel => {
        const told = await wouldTell(await row.fact(), row.asker);

        expect(rolesAmong(told.emailRecipients), 'emailRecipients (the control)').toEqual(row.routed.slice().sort());
        expect(rolesAmong(told[channel]), channel).toEqual((row.elsewhere ?? row.routed).slice().sort());
      });
    });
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

// Reported fixed by server-go #26 (CTO verdicts, 2026-12-11): the skip is off since that date. What was seen before:
// PHOENIX DEFECT (seen 2026-12-08 on develop 78226a9): giving or removing a FEATURE role is announced like a platform
// role change — the roles admins are mailed "Global role change on Alkemio: <name> - added - feature-beta-tester"
// (the server's delivery table holds one e-mail per roles admin for it). NTF-23 / legacy 065 FR-013: feature grants
// are routine entitlements and notify nobody. The control is a platform role given to the same user right after.
describe('platform-admin notification routing — feature roles', () => {
  test('giving a feature role notifies nobody; giving a platform role to the same user does', async () => {
    const target = await named('Featured');
    const since = mark();
    const operator = { session: rolesOperator.session };
    expect((await setPlatformRoles(target.id, [PlatformRole.FEATURE_BETA_TESTER], operator)).error).toBeUndefined();
    expect((await setPlatformRoles(target.id, [PlatformRole.FEATURE_BETA_TESTER, PlatformRole.AUDIT_READER], operator)).error).toBeUndefined();
    try {
      const about = (fragment: string) => mailsLike(holderOf(PlatformRole.ROLES_ADMIN), since, `Global role change on Alkemio: ${target.displayName}`, fragment);
      await eventually(async () => (await about(ROLE_LABEL[PlatformRole.AUDIT_READER])).length, 1, MAIL_WAIT_MS, 2_000);
      // A mail about the feature role would name it by its label; the slug is looked for as well, the form it had
      // when the defect was seen. The roles admin got exactly one mail about this user: the platform role's.
      expect(await about(ROLE_LABEL[PlatformRole.FEATURE_BETA_TESTER])).toEqual([]);
      expect(await about(PlatformRole.FEATURE_BETA_TESTER)).toEqual([]);
      expect((await about('')).map(m => m.subject)).toEqual([`Global role change on Alkemio: ${target.displayName} - added - ${ROLE_LABEL[PlatformRole.AUDIT_READER]}`]);
    } finally {
      await setPlatformRoles(target.id, [], TestUser.GLOBAL_ADMIN);
    }
  });
});
