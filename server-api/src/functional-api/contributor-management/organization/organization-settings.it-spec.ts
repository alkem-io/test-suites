/**
 * Organisation settings (contributor-management knowledge CM-10, CM-38..CM-40).
 *
 * Phoenix: the settings are one object, `setSettings(id, "core", "org_settings", value)`; `security` is read-only and
 * is left out of the write. Joining by e-mail domain is `joinOrganization(actor, organization)` by the user
 * themselves, and the same rule is applied when a user registers (FC-D37). Each domain case uses a run-unique e-mail
 * domain, so no other test user can match the organisation.
 */
import {
  createOrganization,
  errorCode,
  joinOrganization,
  PhoenixErrorCode,
  readAdminNode,
  readRolesOf,
  registerTestUser,
  setOrganizationVerification,
  setSetting,
  TestUser,
  UniqueIDGenerator,
  VerificationEvent,
  type TestUserAccount,
} from '@alkemio/tests-lib';
import { newOrganization as newOrganizationWithAdmin, personIn } from '../../roleset/_support/organizations';
import { readNotificationPrefs, updateNotificationPrefs, type NotificationPrefs } from '../../push-notifications/push-notifications.request.params';

const uid = () => `orgset${UniqueIDGenerator.getID()}`.toLowerCase();

const newOrganization = async (domain?: string) => {
  const name = uid();
  const res = await createOrganization({ displayName: name, handle: name, domain }, TestUser.GLOBAL_ADMIN);
  expect(res.error, JSON.stringify(res.error)).toBeUndefined();
  return res.data!.createOrganization.node.id;
};

const settingsOf = async (id: string): Promise<Record<string, any>> =>
  ((await readAdminNode(id, TestUser.GLOBAL_ADMIN)).data!.node as any).settings;

const writeSettings = async (id: string, change: Record<string, unknown>, actor: any = TestUser.GLOBAL_ADMIN) => {
  const { security: _security, ...writable } = await settingsOf(id);
  return setSetting(id, 'core', 'org_settings', { ...writable, ...change }, actor);
};

const verify = async (id: string) => {
  expect((await setOrganizationVerification(id, VerificationEvent.Request, TestUser.GLOBAL_ADMIN)).error).toBeUndefined();
  expect((await setOrganizationVerification(id, VerificationEvent.Verify, TestUser.GLOBAL_ADMIN)).error).toBeUndefined();
};

/**
 * An associate who holds no admin or owner role tries `change` on the organisation's settings: refused, nothing
 * changes; the organisation's admin then makes the very same write (so the missing role is what was in the way).
 */
const associateIsRefused = async (pick: (settings: Record<string, any>) => unknown, change: (settings: Record<string, any>) => Record<string, unknown>) => {
  const org = await newOrganizationWithAdmin();
  const associate = await personIn(org, 'orgset-associate');
  expect(await readRolesOf(org.id, associate.id, TestUser.GLOBAL_ADMIN)).toEqual(['associate']);
  const before = await settingsOf(org.id);

  const refused = await writeSettings(org.id, change(before), associate.actor);

  expect(errorCode(refused)).toBe(PhoenixErrorCode.FORBIDDEN);
  expect(await settingsOf(org.id)).toEqual(before);

  const byAdmin = await writeSettings(org.id, change(before), org.admin.actor);
  expect(byAdmin.error, JSON.stringify(byAdmin.error)).toBeUndefined();
  expect(pick(await settingsOf(org.id))).toBe(!pick(before));
};

/** A new user's own choices for `purposes` switch all channels off and on again; what is stored reads back. */
const ALL_ON = { email: true, inapp: true, push: true };
const ALL_OFF = { email: false, inapp: false, push: false };
const only = (prefs: NotificationPrefs, purposes: string[]) => Object.fromEntries(purposes.map(p => [p, prefs[p]]));
const roundTrip = async (purposes: string[]) => {
  const user = await registerTestUser({ prefix: 'orgset-notif' });
  const self = { session: user.session };
  const all = (channels: typeof ALL_ON) => Object.fromEntries(purposes.map(p => [p, channels]));
  // The row next to them keeps its value through both writes.
  const neighbour = 'mention';
  const neighbourBefore = (await readNotificationPrefs(user.id, self))[neighbour];

  expect(only(await readNotificationPrefs(user.id, self), purposes), 'default').toEqual(all(ALL_ON));
  expect(only(await updateNotificationPrefs(user.id, all(ALL_OFF), self), purposes), 'off').toEqual(all(ALL_OFF));
  expect(only(await readNotificationPrefs(user.id, self), purposes), 'off, read again').toEqual(all(ALL_OFF));
  expect(only(await updateNotificationPrefs(user.id, all(ALL_ON), self), purposes), 'on').toEqual(all(ALL_ON));
  expect((await readNotificationPrefs(user.id, self))[neighbour]).toEqual(neighbourBefore);
};

const userAt = (domain: string) => registerTestUser({ email: `${uid()}@${domain}` });
const rolesOf = (organization: string, user: TestUserAccount) => readRolesOf(organization, user.id, TestUser.GLOBAL_ADMIN);

describe('Organization settings', () => {
  describe('who may update organization settings', () => {
    let organizationId: string;
    let plainUser: TestUserAccount;

    beforeAll(async () => {
      organizationId = await newOrganization();
      plainUser = await registerTestUser({ prefix: 'orgset-plain' });
    });

    test('User: "GLOBAL_ADMIN" is able to update organization settings', async () => {
      const res = await writeSettings(organizationId, { allow_domain_join: true });
      expect(res.error, JSON.stringify(res.error)).toBeUndefined();
      expect((await settingsOf(organizationId)).allow_domain_join).toBe(true);
    });

    test('a registered user without a role is refused, when intend to update organization settings', async () => {
      const before = await settingsOf(organizationId);
      const res = await writeSettings(organizationId, { allow_domain_join: !before.allow_domain_join }, { session: plainUser.session });
      expect(res.error).toBeDefined();
      expect(await settingsOf(organizationId)).toEqual(before);
    });
  });

  // CM-10: a user joins by e-mail domain only when the organisation is verified AND the setting is on.
  describe('Unverified organization - domain match', () => {
    test("don't assign new user to organization,domain setting enabled", async () => {
      const domain = `${uid()}.test`;
      const organizationId = await newOrganization(domain);
      expect((await writeSettings(organizationId, { allow_domain_join: true })).error).toBeUndefined();
      const user = await userAt(domain);
      expect(await rolesOf(organizationId, user)).toEqual([]);
      expect(errorCode(await joinOrganization(organizationId, user.id, { session: user.session }))).toBe(PhoenixErrorCode.FORBIDDEN);
      expect(await rolesOf(organizationId, user)).toEqual([]);
    });

    test("don't assign new user to organization, domain setting disabled", async () => {
      const domain = `${uid()}.test`;
      const organizationId = await newOrganization(domain);
      const user = await userAt(domain);
      expect(errorCode(await joinOrganization(organizationId, user.id, { session: user.session }))).toBe(PhoenixErrorCode.FORBIDDEN);
      expect(await rolesOf(organizationId, user)).toEqual([]);
    });
  });

  describe('Verified organization - domain match', () => {
    // FIXED DEFECT (seen 2026-12-07 on develop 78226a9): the domain rule is applied only while the
    // "registered" event is handled, and only if the address is already verified at that moment. The events are sent
    // out once a second; when the address is verified after the tick that carried "registered", the user is never
    // joined (the "verified" event converts invitations but does not join). Outbox rows of 2026-12-07 show both
    // orders within one run, so this case passes or fails by timing. CM-10 and Phoenix's own FC-D37 say registration
    // applies the rule.
    // Issue: alkem-io/server-go#207 (filed 2026-12-15).
    // Fixed on server-go (issue closed); the case was switched on 2026-12-23 and passes on v1.6.0.
    test('assign new user to organization,domain setting enabled', async () => {
      const domain = `${uid()}.test`;
      const organizationId = await newOrganization(domain);
      await verify(organizationId);
      expect((await writeSettings(organizationId, { allow_domain_join: true })).error).toBeUndefined();
      const registered = await userAt(domain);
      await expect.poll(() => rolesOf(organizationId, registered), { timeout: 20_000 }).toEqual(['associate']);
    });

    test('a user with a matching domain joins by asking, and a second join changes nothing', async () => {
      const domain = `${uid()}.test`;
      const organizationId = await newOrganization(domain);
      await verify(organizationId);
      expect((await writeSettings(organizationId, { allow_domain_join: true })).error).toBeUndefined();
      const user = await userAt(domain);

      const joined = await joinOrganization(organizationId, user.id, { session: user.session });
      expect(joined.error, JSON.stringify(joined.error)).toBeUndefined();
      expect(await rolesOf(organizationId, user)).toEqual(['associate']);

      const again = await joinOrganization(organizationId, user.id, { session: user.session });
      expect(again.error, JSON.stringify(again.error)).toBeUndefined();
      expect(await rolesOf(organizationId, user)).toEqual(['associate']);
    });

    test('a user registered before the setting was switched on joins by asking', async () => {
      const domain = `${uid()}.test`;
      const organizationId = await newOrganization(domain);
      await verify(organizationId);
      const user = await userAt(domain);
      expect(await rolesOf(organizationId, user)).toEqual([]);
      expect((await writeSettings(organizationId, { allow_domain_join: true })).error).toBeUndefined();

      const res = await joinOrganization(organizationId, user.id, { session: user.session });
      expect(res.error, JSON.stringify(res.error)).toBeUndefined();
      expect(await rolesOf(organizationId, user)).toContain('associate');
    });

    test("don't assign new user to organization, domain setting disabled", async () => {
      const domain = `${uid()}.test`;
      const organizationId = await newOrganization(domain);
      await verify(organizationId);
      const user = await userAt(domain);
      expect(await rolesOf(organizationId, user)).toEqual([]);
      expect(errorCode(await joinOrganization(organizationId, user.id, { session: user.session }))).toBe(PhoenixErrorCode.FORBIDDEN);
      expect(await rolesOf(organizationId, user)).toEqual([]);
    });

    test("don't assign new user with different domain to organization,domain setting enabled", async () => {
      const organizationId = await newOrganization(`${uid()}.test`);
      await verify(organizationId);
      expect((await writeSettings(organizationId, { allow_domain_join: true })).error).toBeUndefined();
      const user = await userAt(`${uid()}.test`);
      expect(await rolesOf(organizationId, user)).toEqual([]);
      expect(errorCode(await joinOrganization(organizationId, user.id, { session: user.session }))).toBe(PhoenixErrorCode.FORBIDDEN);
      expect(await rolesOf(organizationId, user)).toEqual([]);
    });

    // Nobody can add someone else through the domain join, not even a platform admin.
    test('a platform admin cannot domain-join a user on their behalf', async () => {
      const domain = `${uid()}.test`;
      const organizationId = await newOrganization(domain);
      await verify(organizationId);
      const user = await userAt(domain);
      expect((await writeSettings(organizationId, { allow_domain_join: true })).error).toBeUndefined();
      expect(errorCode(await joinOrganization(organizationId, user.id, TestUser.GLOBAL_ADMIN))).toBe(PhoenixErrorCode.FORBIDDEN);
      expect(await rolesOf(organizationId, user)).toEqual([]);
    });
  });
});

// CM-39
describe('Organization settings — allowSpaceInvitations (061)', () => {
  let organizationId: string;
  beforeAll(async () => {
    organizationId = await newOrganization();
  });

  test('a fresh organization reads allowSpaceInvitations as true by default', async () => {
    expect((await settingsOf(organizationId)).membership.allow_space_invitations).toBe(true);
  });

  test('allowSpaceInvitations round-trips false then true', async () => {
    for (const value of [false, true]) {
      expect((await writeSettings(organizationId, { membership: { allow_space_invitations: value } })).error).toBeUndefined();
      expect((await settingsOf(organizationId)).membership.allow_space_invitations).toBe(value);
    }
  });

  test('an update carrying only allowUsersMatchingDomainToJoin leaves allowSpaceInvitations unchanged', async () => {
    expect((await writeSettings(organizationId, { membership: { allow_space_invitations: false } })).error).toBeUndefined();
    expect((await writeSettings(organizationId, { allow_domain_join: true })).error).toBeUndefined();
    const settings = await settingsOf(organizationId);
    expect(settings.allow_domain_join).toBe(true);
    expect(settings.membership.allow_space_invitations).toBe(false);
  });

  test('an ASSOCIATE with no manager credential cannot update organization settings', async () => {
    await associateIsRefused(
      s => s.membership.allow_space_invitations,
      s => ({ membership: { ...s.membership, allow_space_invitations: !s.membership.allow_space_invitations } })
    );
  });
});

// Phoenix: a user's notification choices are one map purpose → { email, inapp, push } (`notification_prefs`); the
// legacy row `organization.adminSpaceCommunityInvitation` is the purpose `organization_invited_to_space`. The writes
// are made by a throwaway user on itself, never a shared persona.
describe('User notification settings — organisation invited to a Space (US2-AS6)', () => {
  test('adminSpaceCommunityInvitation round-trips off then on', async () => {
    await roundTrip(['organization_invited_to_space']);
  });
});

// CM-40
describe('Organization settings — allowApplications (062, US5-AS4/US6-AS1)', () => {
  let organizationId: string;
  beforeAll(async () => {
    organizationId = await newOrganization();
  });

  test('a fresh organization reads allowApplications as true by default', async () => {
    expect((await settingsOf(organizationId)).allow_applications).toBe(true);
  });

  test('allowApplications round-trips false then true', async () => {
    for (const value of [false, true]) {
      expect((await writeSettings(organizationId, { allow_applications: value })).error).toBeUndefined();
      expect((await settingsOf(organizationId)).allow_applications).toBe(value);
    }
  });

  test('an update carrying only allowUsersMatchingDomainToJoin leaves allowApplications unchanged (nullable input)', async () => {
    expect((await writeSettings(organizationId, { allow_applications: false })).error).toBeUndefined();
    expect((await writeSettings(organizationId, { allow_domain_join: true })).error).toBeUndefined();
    const settings = await settingsOf(organizationId);
    expect(settings.allow_domain_join).toBe(true);
    expect(settings.allow_applications).toBe(false);
  });

  test('an ASSOCIATE with no manager credential cannot update allowApplications (US5-AS4 API half)', async () => {
    await associateIsRefused(
      s => s.allow_applications,
      s => ({ allow_applications: !s.allow_applications })
    );
  });
});

// The five legacy rows and their Phoenix purposes: user.membership.organizationAssociateInvitationReceived,
// user.membership.organizationAssociateApplicationDecided, organization.adminAssociateInvitationResponse,
// organization.adminAssociateApplicationReceived, organization.adminAssociateJoined.
describe('User notification settings — the five new associate rows (062, US6-AS1/AS3)', () => {
  test('the five rows read on by default and round-trip off then on', async () => {
    await roundTrip([
      'user_membership_organization_associate_invitation_received',
      'user_membership_organization_associate_application_decided',
      'organization_admin_associate_invitation_response',
      'organization_associate_application',
      'organization_admin_associate_joined',
    ]);
  });

  // Not a Phoenix matter (re-checked 2026-12-14 on develop 3f4861a): the legacy case strips the five keys from the
  // stored row with SQL to prove a load-time backstop of the old server. Specs here do not touch the database, and
  // Phoenix stores only the choices a user made — a purpose without a stored choice reads its registry default, which
  // the case above proves for a user who never chose ('read on by default').
  test.skip('a user row SQL-stripped of the five keys reads all-on (@AfterLoad backstop, US6-AS3)', () => {});
});
