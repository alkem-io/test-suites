/**
 * Organisations in a space community (roles-and-membership knowledge; legacy 061 "GATE 0", R32, FR-010).
 *
 * Phoenix: an organisation gets a space role only by invitation — `invite(space, { actors: [org], roles })` — and the
 * invitation is answered by somebody who acts for the organisation (its admin or owner) with `respondToRequest`.
 * Nobody adds an organisation directly; once it is in, the space admin changes its roles with `setRoles` and removes
 * it by setting its roles to none. Each organisation is created by a throwaway "organisation creator", so the platform admin persona
 * is never part of it.
 */
import {
  createOrganization,
  invite,
  leave,
  PlatformRole,
  readAdminNode,
  readMembers,
  readRequests,
  RequestEvent,
  RequestState,
  respondToRequest,
  setRoles,
  setSetting,
  TestUser,
  TestUserManager,
  UniqueIDGenerator,
} from '@alkemio/tests-lib';
import { plainUser, platformUser, type Person } from '../../_support/platform-users';
import { newSpace, seat, type SpaceRef } from '../../journey/conversion/move.support';

const ADMIN = TestUser.GLOBAL_ADMIN;
const uid = () => `orgsp${UniqueIDGenerator.getID()}`.toLowerCase();

type Org = { id: string; admin: Person };

/** An organisation whose only person is `admin` (its creator: associate + admin). */
const newOrganization = async (): Promise<Org> => {
  const admin = await platformUser('orgsp-creator', PlatformRole.FEATURE_ORGANIZATION_CREATOR);
  const name = uid();
  const res = await createOrganization({ displayName: name, handle: name }, admin.actor);
  expect(res.error, JSON.stringify(res.error)).toBeUndefined();
  return { id: res.data!.createOrganization.node.id, admin };
};

/** A person in the organisation with the given roles (invited by its admin, accepted, then promoted). */
const personIn = async (org: Org, prefix: string, roles: string[]): Promise<Person> => {
  const user = await plainUser(prefix);
  const sent = (await invite(org.id, { actors: [user.id] }, org.admin.actor)).data!.invite[0] as any;
  expect(sent.outcome).toBe('SENT');
  expect((await respondToRequest(sent.request.id, RequestEvent.ACCEPT, user.actor)).error).toBeUndefined();
  if (roles.join() !== 'associate') expect((await setRoles(org.id, user.id, roles, org.admin.actor)).error, roles.join()).toBeUndefined();
  return user;
};

const rolesIn = async (space: string, subject: string) =>
  [...((await readMembers(space, ADMIN)).data!.members.edges.find(e => e.node.actor.id === subject)?.node.roles ?? [])]
    .filter(r => r !== 'invitee')
    .sort();

/** Without `state`: the default list, which leaves out cancelled and archived requests (server-go#204). */
const requestsFor = async (space: string, subject: string, state?: RequestState) =>
  (await readRequests({ resource: space, state }, ADMIN)).data!.requests.edges
    .filter(e => e.node.actor?.id === subject)
    .map(e => ({ id: e.node.id, state: e.node.state as string, roles: [...(e.node.roles ?? [])].sort() }));

const inviteOrg = async (space: string, org: string, roles: string[] = ['member'], actor: any = ADMIN) => {
  const res = await invite(space, { actors: [org], roles }, actor);
  expect(res.error, JSON.stringify(res.error)).toBeUndefined();
  return res.data!.invite[0] as { outcome: string; request: { id: string } | null; noOrganizationAdmin: boolean };
};

/** The organisation is in the space with `roles`: invited by the platform admin, accepted by the organisation admin. */
const orgIn = async (space: string, org: Org, roles: string[] = ['member']) => {
  const sent = await inviteOrg(space, org.id, roles);
  expect(sent.outcome).toBe('SENT');
  expect((await respondToRequest(sent.request!.id, RequestEvent.ACCEPT, org.admin.actor)).error).toBeUndefined();
};

describe('Organisations in a space community', () => {
  let space: SpaceRef;

  beforeAll(async () => {
    space = await newSpace({ account: (await TestUserManager.user(ADMIN)).accountId }, 'PUBLIC');
  });

  describe('invitation and answer', () => {
    // GATE 0
    test('a space admin invites an organisation as member; its admin accepts and the organisation is a member', async () => {
      const org = await newOrganization();
      const sent = await inviteOrg(space.id, org.id);
      expect(sent.outcome).toBe('SENT');
      expect(await requestsFor(space.id, org.id)).toEqual([{ id: sent.request!.id, state: 'INVITED', roles: ['member'] }]);
      expect(await rolesIn(space.id, org.id)).toEqual([]);

      expect((await respondToRequest(sent.request!.id, RequestEvent.ACCEPT, org.admin.actor)).error).toBeUndefined();
      expect(await rolesIn(space.id, org.id)).toEqual(['member']);
    });

    test('the organisation owner can accept for the organisation', async () => {
      const org = await newOrganization();
      const owner = await personIn(org, 'orgsp-owner', ['associate', 'owner']);
      const sent = await inviteOrg(space.id, org.id);
      expect((await respondToRequest(sent.request!.id, RequestEvent.ACCEPT, owner.actor)).error).toBeUndefined();
      expect(await rolesIn(space.id, org.id)).toEqual(['member']);
    });

    test('an invitation as member and lead gives both roles on accept', async () => {
      const org = await newOrganization();
      const sent = await inviteOrg(space.id, org.id, ['member', 'lead']);
      expect(sent.outcome).toBe('SENT');
      expect((await respondToRequest(sent.request!.id, RequestEvent.ACCEPT, org.admin.actor)).error).toBeUndefined();
      expect(await rolesIn(space.id, org.id)).toEqual(['lead', 'member']);
    });

    test('a plain associate of the organisation cannot accept or reject for it', async () => {
      const org = await newOrganization();
      const associate = await personIn(org, 'orgsp-assoc', ['associate']);
      const sent = await inviteOrg(space.id, org.id);
      for (const event of [RequestEvent.ACCEPT, RequestEvent.REJECT]) {
        expect((await respondToRequest(sent.request!.id, event, associate.actor)).error).toBeDefined();
      }
      expect(await rolesIn(space.id, org.id)).toEqual([]);
      expect((await requestsFor(space.id, org.id))[0].state).toBe('INVITED');
    });

    // FR-010: the platform admin is not the organisation. It may take the invitation back, not answer it.
    test('the platform admin cannot accept for the organisation, but can take the invitation back', async () => {
      const org = await newOrganization();
      const sent = await inviteOrg(space.id, org.id);
      expect((await respondToRequest(sent.request!.id, RequestEvent.ACCEPT, ADMIN)).error).toBeDefined();
      expect((await requestsFor(space.id, org.id))[0].state).toBe('INVITED');

      expect((await respondToRequest(sent.request!.id, RequestEvent.CANCEL, ADMIN)).error).toBeUndefined();
      expect(await requestsFor(space.id, org.id)).toEqual([]);
      expect((await requestsFor(space.id, org.id, RequestState.Cancelled)).map(r => r.id)).toEqual([sent.request!.id]);
      expect(await rolesIn(space.id, org.id)).toEqual([]);
    });

    // PRODUCT RULING P4 (confirmed 2026-12-14): "No, it can only take it back. Only the invited side declines."
    // server-go follows it since 2026-12-15 (develop 7589288); before, the inviting side's reject succeeded. Legacy
    // FR-010: only the organisation rejects; the inviting side can only take the invitation back.
    test('the platform admin cannot reject for the organisation', async () => {
      const org = await newOrganization();
      const sent = await inviteOrg(space.id, org.id);
      expect((await respondToRequest(sent.request!.id, RequestEvent.REJECT, ADMIN)).error).toBeDefined();
      expect((await requestsFor(space.id, org.id))[0].state).toBe('INVITED');
    });

    test('a rejection by the organisation admin leaves the organisation out, and it can be invited again', async () => {
      const org = await newOrganization();
      const sent = await inviteOrg(space.id, org.id);
      expect((await respondToRequest(sent.request!.id, RequestEvent.REJECT, org.admin.actor)).error).toBeUndefined();
      expect(await rolesIn(space.id, org.id)).toEqual([]);
      expect((await inviteOrg(space.id, org.id)).outcome).toBe('SENT');
    });

    test('an outsider cannot answer the invitation', async () => {
      const org = await newOrganization();
      const outsider = await plainUser('orgsp-outsider');
      const sent = await inviteOrg(space.id, org.id);
      expect((await respondToRequest(sent.request!.id, RequestEvent.ACCEPT, outsider.actor)).error).toBeDefined();
      expect(await rolesIn(space.id, org.id)).toEqual([]);
    });
  });

  describe('outcomes that make no invitation', () => {
    test('an organisation that is already invited answers ALREADY_INVITED and keeps the one invitation', async () => {
      const org = await newOrganization();
      const first = await inviteOrg(space.id, org.id);
      expect((await inviteOrg(space.id, org.id)).outcome).toBe('ALREADY_INVITED');
      expect((await requestsFor(space.id, org.id)).map(r => r.id)).toEqual([first.request!.id]);
    });

    test('an organisation that is already a member answers ALREADY_MEMBER', async () => {
      const org = await newOrganization();
      await orgIn(space.id, org);
      expect((await inviteOrg(space.id, org.id)).outcome).toBe('ALREADY_MEMBER');
    });

    // The Admin role of a space is for users only.
    test('an organisation cannot be invited as admin of the space', async () => {
      const org = await newOrganization();
      const res = await invite(space.id, { actors: [org.id], roles: ['member', 'admin'] }, ADMIN);
      const refused = !!res.error || res.data!.invite[0].outcome !== 'SENT';
      expect(refused, JSON.stringify(res.data)).toBe(true);
      expect(await requestsFor(space.id, org.id)).toEqual([]);
    });

    test('an organisation that does not accept space invitations answers ORGANIZATION_NOT_ACCEPTING_INVITATIONS', async () => {
      const org = await newOrganization();
      const settings = ((await readAdminNode(org.id, ADMIN)).data!.node as any).settings as Record<string, unknown>;
      expect((settings.membership as Record<string, unknown>).allow_space_invitations).toBe(true);
      const { security: _security, ...writable } = settings;
      const off = { ...writable, membership: { ...(settings.membership as object), allow_space_invitations: false } };
      expect((await setSetting(org.id, 'core', 'org_settings', off, org.admin.actor)).error).toBeUndefined();

      expect((await inviteOrg(space.id, org.id)).outcome).toBe('ORGANIZATION_NOT_ACCEPTING_INVITATIONS');
      expect(await requestsFor(space.id, org.id)).toEqual([]);
    });

    test('a space member who is not an admin cannot invite an organisation', async () => {
      const org = await newOrganization();
      const member = await plainUser('orgsp-member');
      await seat(member, [space]);
      const res = await invite(space.id, { actors: [org.id], roles: ['member'] }, member.actor);
      const refused = !!res.error || res.data!.invite[0].outcome !== 'SENT';
      expect(refused, JSON.stringify(res.data)).toBe(true);
      expect(await requestsFor(space.id, org.id)).toEqual([]);
    });

    // Zero-admin notice: the invitation is made, with a flag that nobody can answer it yet.
    test('the invitation of an organisation that has an admin carries no "nobody can answer" notice', async () => {
      const org = await newOrganization();
      const sent = await inviteOrg(space.id, org.id);
      expect(sent.outcome).toBe('SENT');
      expect(sent.noOrganizationAdmin).toBe(false);
    });

    test('an organisation whose only admin stepped down is still invited, with the notice that nobody can answer', async () => {
      const org = await newOrganization();
      const other = await personIn(org, 'orgsp-assoc', ['associate']);
      expect((await setRoles(org.id, org.admin.id, ['associate'], org.admin.actor)).error).toBeUndefined();
      const sent = await inviteOrg(space.id, org.id);
      expect(sent.outcome).toBe('SENT');
      expect(sent.noOrganizationAdmin).toBe(true);
      // Nobody acts for it: neither former admin nor associate can accept.
      for (const actor of [org.admin.actor, other.actor]) {
        expect((await respondToRequest(sent.request!.id, RequestEvent.ACCEPT, actor)).error).toBeDefined();
      }
    });
  });

  // Legacy: at most two lead organisations; granted and pending both count.
  describe('lead organisations are limited', () => {
    test('a third lead organisation is refused while two leads or offers stand; taking one back frees the place', async () => {
      const own = await newSpace({ account: (await TestUserManager.user(ADMIN)).accountId }, 'PUBLIC');
      const first = await newOrganization();
      await orgIn(own.id, first, ['member', 'lead']);
      const second = await newOrganization();
      const pending = await inviteOrg(own.id, second.id, ['member', 'lead']);
      expect(pending.outcome).toBe('SENT');

      const third = await newOrganization();
      const over = await inviteOrg(own.id, third.id, ['member', 'lead']);
      expect(['ORGANIZATION_LEAD_ROLE_LIMIT_REACHED', 'ROLE_LIMIT_REACHED']).toContain(over.outcome);
      expect(await requestsFor(own.id, third.id)).toEqual([]);

      expect((await respondToRequest(pending.request!.id, RequestEvent.CANCEL, ADMIN)).error).toBeUndefined();
      expect((await inviteOrg(own.id, third.id, ['member', 'lead'])).outcome).toBe('SENT');
    });
  });

  // R32: once the organisation is in, the space admin manages it; nobody adds one directly.
  describe('the space admin manages an organisation that is in', () => {
    let org: Org;

    beforeAll(async () => {
      org = await newOrganization();
      await orgIn(space.id, org);
    });

    test('promotes it to lead and demotes it again', async () => {
      expect((await setRoles(space.id, org.id, ['member', 'lead'], ADMIN)).error).toBeUndefined();
      expect(await rolesIn(space.id, org.id)).toEqual(['lead', 'member']);
      expect((await setRoles(space.id, org.id, ['member'], ADMIN)).error).toBeUndefined();
      expect(await rolesIn(space.id, org.id)).toEqual(['member']);
    });

    test('a space member who is not an admin can neither promote nor remove it', async () => {
      const member = await plainUser('orgsp-member');
      await seat(member, [space]);
      expect((await setRoles(space.id, org.id, ['member', 'lead'], member.actor)).error).toBeDefined();
      expect((await leave(space.id, member.actor, org.id)).error).toBeDefined();
      expect(await rolesIn(space.id, org.id)).toEqual(['member']);
    });

    test('an organisation that is not in the space cannot be added directly', async () => {
      const other = await newOrganization();
      expect((await setRoles(space.id, other.id, ['member'], ADMIN)).error).toBeDefined();
      expect(await rolesIn(space.id, other.id)).toEqual([]);
    });

    test('removes it from the space', async () => {
      expect((await setRoles(space.id, org.id, [], ADMIN)).error).toBeUndefined();
      expect(await rolesIn(space.id, org.id)).toEqual([]);
    });
  });

  // organization-self-removal US3: whoever acts for the organisation may take it out of a space.
  describe('the organisation leaves by itself', () => {
    test('its admin takes the organisation out of the space; a plain associate and an outsider cannot', async () => {
      const org = await newOrganization();
      await orgIn(space.id, org);
      const associate = await personIn(org, 'orgsp-assoc', ['associate']);
      const outsider = await plainUser('orgsp-outsider');

      for (const actor of [associate.actor, outsider.actor]) {
        expect((await leave(space.id, actor, org.id)).error).toBeDefined();
      }
      expect(await rolesIn(space.id, org.id)).toEqual(['member']);

      expect((await leave(space.id, org.admin.actor, org.id)).error).toBeUndefined();
      expect(await rolesIn(space.id, org.id)).toEqual([]);
    });

    test('the admin of another organisation cannot take this one out', async () => {
      const org = await newOrganization();
      const other = await newOrganization();
      await orgIn(space.id, org);
      expect((await leave(space.id, other.admin.actor, org.id)).error).toBeDefined();
      expect(await rolesIn(space.id, org.id)).toEqual(['member']);
    });
  });
});
