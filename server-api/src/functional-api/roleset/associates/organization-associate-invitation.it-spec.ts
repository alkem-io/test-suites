/**
 * Invitations to an organisation (roles-and-membership knowledge; legacy 061 US1 / US2, 081, 090).
 *
 * Phoenix: `invite(resource: <organisation>, input: { actors | emails, roles })` answers one outcome per invitee; the
 * entry role `associate` is the default; `admin` and `owner` cannot be offered in an invitation
 * (they have no invite entry mode; the outcome is NOT_ALLOWED) — they are given with `setRoles` to somebody already in. The invitee answers
 * with `respondToRequest(id, accept | reject)`; the inviting side takes the invitation back with `cancel`. Nobody is
 * put into an organisation without their consent: `setRoles` only changes the roles of somebody who is already in.
 * Every case works on an organisation it creates.
 */
import {
  apply,
  createOrganization,
  errorCode,
  invite,
  PhoenixErrorCode,
  PlatformRole,
  readMembers,
  readPendingMemberships,
  readRequests,
  RequestEvent,
  respondToRequest,
  setRoles,
  TestUser,
  UniqueIDGenerator,
} from '@alkemio/tests-lib';
import { plainUser, platformUser, type Person } from '../../_support/platform-users';

const ADMIN = TestUser.GLOBAL_ADMIN;
const uid = () => `orginv${UniqueIDGenerator.getID()}`.toLowerCase();

const newOrganization = async () => {
  const name = uid();
  const res = await createOrganization({ displayName: name, handle: name }, ADMIN);
  expect(res.error, JSON.stringify(res.error)).toBeUndefined();
  return res.data!.createOrganization.node.id;
};

const rolesOf = async (org: string, user: string) =>
  [...((await readMembers(org, ADMIN)).data!.members.edges.find(e => e.node.actor.id === user)?.node.roles ?? [])].sort();

const requestsOf = async (org: string) =>
  (await readRequests({ resource: org }, ADMIN)).data!.requests.edges.map(e => ({
    id: e.node.id,
    state: e.node.state as string,
    actor: e.node.actor?.id,
    roles: [...(e.node.roles ?? [])].sort(),
  }));

/** Invites and returns the single outcome. */
const inviteOne = async (org: string, input: { actors?: string[]; emails?: string[]; roles?: string[] }, actor: any = ADMIN) => {
  const res = await invite(org, input, actor);
  expect(res.error, JSON.stringify(res.error)).toBeUndefined();
  return res.data!.invite[0] as { outcome: string; request: { id: string; state: string } | null };
};

/** A user who is in the organisation (invited, accepted) and then given the extra roles by the platform admin. */
const memberWith = async (org: string, prefix: string, extra: string[] = []): Promise<Person> => {
  const user = await plainUser(prefix);
  const sent = await inviteOne(org, { actors: [user.id] });
  expect(sent.outcome).toBe('SENT');
  expect((await respondToRequest(sent.request!.id, RequestEvent.ACCEPT, user.actor)).error).toBeUndefined();
  if (extra.length) expect((await setRoles(org, user.id, ['associate', ...extra], ADMIN)).error).toBeUndefined();
  return user;
};

describe('Organization associate invitations', () => {
  describe('inviting', () => {
    let org: string;
    let orgAdmin: Person;
    let associate: Person;

    beforeAll(async () => {
      org = await newOrganization();
      orgAdmin = await memberWith(org, 'orginv-admin', ['admin']);
      associate = await memberWith(org, 'orginv-assoc');
    });

    // US1-AS2: the invitation is pending, listed for the organisation, and the invitee is not in yet.
    test('an organisation admin invites a user: the invitation is pending and the user is not an associate yet', async () => {
      const invitee = await plainUser('orginv-invitee');
      const sent = await inviteOne(org, { actors: [invitee.id] }, orgAdmin.actor);

      expect(sent.outcome).toBe('SENT');
      expect(sent.request?.state).toBe('INVITED');
      expect(await requestsOf(org)).toContainEqual({ id: sent.request!.id, state: 'INVITED', actor: invitee.id, roles: ['associate'] });
      expect(await rolesOf(org, invitee.id)).toEqual([]);
    });

    // US1-AS7 counterpart: the invitee sees the invitation among their own pending memberships.
    test('the invitee finds the invitation in their own pending list', async () => {
      const invitee = await plainUser('orginv-invitee');
      const sent = await inviteOne(org, { actors: [invitee.id] }, orgAdmin.actor);
      const pending = await readPendingMemberships(invitee.actor);
      expect(pending.error, JSON.stringify(pending.error)).toBeUndefined();
      expect(JSON.stringify(pending.data)).toContain(sent.request!.id);
    });

    // US1-AS6 (081): an address nobody is registered with gets an e-mail invitation with no actor.
    test('an unknown e-mail address gets an invitation that names no user', async () => {
      const sent = await inviteOne(org, { emails: [`${uid()}@alkem.io`] }, orgAdmin.actor);
      expect(sent.outcome).toBe('SENT');
      const row = (await requestsOf(org)).find(r => r.id === sent.request!.id);
      expect(row).toMatchObject({ state: 'INVITED', actor: undefined });
    });

    // US1-AS4: typed outcomes, and never a second row.
    test('inviting somebody who is already an associate answers ALREADY_MEMBER and adds no invitation', async () => {
      const before = (await requestsOf(org)).length;
      const again = await inviteOne(org, { actors: [associate.id] }, orgAdmin.actor);
      expect(again.outcome).toBe('ALREADY_MEMBER');
      expect((await requestsOf(org)).length).toBe(before);
    });

    test('inviting somebody twice answers ALREADY_INVITED and keeps the one invitation', async () => {
      const invitee = await plainUser('orginv-twice');
      const first = await inviteOne(org, { actors: [invitee.id] }, orgAdmin.actor);
      const second = await inviteOne(org, { actors: [invitee.id] }, orgAdmin.actor);
      expect(second.outcome).toBe('ALREADY_INVITED');
      expect((await requestsOf(org)).filter(r => r.actor === invitee.id).map(r => r.id)).toEqual([first.request!.id]);
    });

    // US3-AS6: an open application blocks an invitation.
    test('inviting somebody with an open application answers OPEN_APPLICATION and adds no invitation', async () => {
      const applicant = await plainUser('orginv-applicant');
      expect((await apply(org, applicant.id, [], applicant.actor)).error).toBeUndefined();
      const sent = await inviteOne(org, { actors: [applicant.id] }, orgAdmin.actor);
      expect(sent.outcome).toBe('OPEN_APPLICATION');
      expect((await requestsOf(org)).filter(r => r.actor === applicant.id).map(r => r.state)).toEqual(['NEW']);
    });

    // US1-AS8: an associate without a managing role cannot invite.
    test('a plain associate cannot invite', async () => {
      const invitee = await plainUser('orginv-invitee');
      const res = await invite(org, { actors: [invitee.id] }, associate.actor);
      const refused = !!res.error || res.data!.invite[0].outcome === 'NOT_ALLOWED';
      expect(refused, JSON.stringify(res.data)).toBe(true);
      expect((await requestsOf(org)).filter(r => r.actor === invitee.id)).toEqual([]);
    });

    test('a registered user who is not in the organisation cannot invite', async () => {
      const outsider = await plainUser('orginv-outsider');
      const invitee = await plainUser('orginv-invitee');
      const res = await invite(org, { actors: [invitee.id] }, outsider.actor);
      const refused = !!res.error || res.data!.invite[0].outcome === 'NOT_ALLOWED';
      expect(refused, JSON.stringify(res.data)).toBe(true);
      expect((await requestsOf(org)).filter(r => r.actor === invitee.id)).toEqual([]);
    });

    // A22: nobody is added without consent, the platform admin included.
    test('nobody is put into the organisation directly: setRoles for an outsider is refused and adds nobody', async () => {
      const outsider = await plainUser('orginv-direct');
      for (const actor of [ADMIN, orgAdmin.actor]) {
        expect((await setRoles(org, outsider.id, ['associate'], actor)).error).toBeDefined();
      }
      expect(await rolesOf(org, outsider.id)).toEqual([]);
    });

    // US1-AS7: taking the invitation back removes it from the invitee's pending list and it can no longer be accepted.
    test('a cancelled invitation can no longer be accepted', async () => {
      const invitee = await plainUser('orginv-cancel');
      const sent = await inviteOne(org, { actors: [invitee.id] }, orgAdmin.actor);
      expect((await respondToRequest(sent.request!.id, RequestEvent.CANCEL, orgAdmin.actor)).error).toBeUndefined();

      expect((await requestsOf(org)).find(r => r.id === sent.request!.id)?.state).toBe('CANCELLED');
      expect((await respondToRequest(sent.request!.id, RequestEvent.ACCEPT, invitee.actor)).error).toBeDefined();
      expect(await rolesOf(org, invitee.id)).toEqual([]);
    });

    // US2-AS9 (090): Platform Support invites to any organisation.
    test('Platform Support invites to an organisation it is not part of', async () => {
      const support = await platformUser('orginv-support', PlatformRole.SUPPORT);
      const invitee = await plainUser('orginv-invitee');
      const sent = await inviteOne(org, { actors: [invitee.id] }, support.actor);
      expect(sent.outcome).toBe('SENT');
      expect((await requestsOf(org)).find(r => r.id === sent.request!.id)).toMatchObject({ state: 'INVITED', actor: invitee.id });
    });
  });

  describe('the invitee responds', () => {
    let org: string;

    beforeAll(async () => {
      org = await newOrganization();
    });

    test('accepting makes the invitee an associate', async () => {
      const invitee = await plainUser('orginv-accept');
      const sent = await inviteOne(org, { actors: [invitee.id] });
      expect((await respondToRequest(sent.request!.id, RequestEvent.ACCEPT, invitee.actor)).error).toBeUndefined();
      expect(await rolesOf(org, invitee.id)).toEqual(['associate']);
    });

    // PRODUCT RULING P3 (provisional, 2026-12-09): "Yes, the role is given on accept if the limits allow." Not chosen:
    // "invite as member first, give the role afterwards".
    // PHOENIX DEFECT against the ruling (seen 2026-12-07 on develop 78226a9): an invitation cannot offer Admin or Owner
    // — the outcome is NOT_ALLOWED and no invitation is made. Legacy 061 US1-AS5 / US2-AS6 and 090 A-01: the inviter
    // offers an extra role and the invitee gets it on accept. No ledger row covers the change.
    test.skip('accepting an invitation that offers Admin makes the invitee associate and admin', async () => {
      const invitee = await plainUser('orginv-accept-admin');
      const sent = await inviteOne(org, { actors: [invitee.id], roles: ['associate', 'admin'] });
      expect(sent.outcome).toBe('SENT');
      expect((await respondToRequest(sent.request!.id, RequestEvent.ACCEPT, invitee.actor)).error).toBeUndefined();
      expect(await rolesOf(org, invitee.id)).toEqual(['admin', 'associate']);
    });

    // Ruling P3, the three roles in one go (the organisation of this block has no owner yet, so the limit allows it).
    // Same Phoenix defect as the case above.
    test.skip('accepting an invitation that offers Admin and Owner makes the invitee associate, admin and owner', async () => {
      const invitee = await plainUser('orginv-accept-owner');
      const sent = await inviteOne(org, { actors: [invitee.id], roles: ['associate', 'admin', 'owner'] });
      expect(sent.outcome).toBe('SENT');
      expect(await rolesOf(org, invitee.id)).toEqual([]);
      expect((await respondToRequest(sent.request!.id, RequestEvent.ACCEPT, invitee.actor)).error).toBeUndefined();
      expect(await rolesOf(org, invitee.id)).toEqual(['admin', 'associate', 'owner']);
    });

    // Live guard for the two skips above: when this goes red, Phoenix has started to follow ruling P3.
    test('today: an invitation that offers Admin or Owner is not made', async () => {
      for (const role of ['admin', 'owner']) {
        const invitee = await plainUser('orginv-offer');
        const res = await invite(org, { actors: [invitee.id], roles: ['associate', role] }, ADMIN);
        const refused = !!res.error || res.data!.invite[0].outcome === 'NOT_ALLOWED';
        expect(refused, `${role}: ${JSON.stringify(res.data)}`).toBe(true);
        expect((await requestsOf(org)).filter(r => r.actor === invitee.id)).toEqual([]);
      }
    });

    // US2-AS3 / AS7: a rejection leaves the user out, and a fresh invitation can follow.
    test('rejecting leaves the invitee out, and they can be invited again', async () => {
      const invitee = await plainUser('orginv-reject');
      const first = await inviteOne(org, { actors: [invitee.id] });
      expect((await respondToRequest(first.request!.id, RequestEvent.REJECT, invitee.actor)).error).toBeUndefined();
      expect(await rolesOf(org, invitee.id)).toEqual([]);

      const second = await inviteOne(org, { actors: [invitee.id] });
      expect(second.outcome).toBe('SENT');
      expect(second.request!.id).not.toBe(first.request!.id);
    });

    test('nobody else can accept the invitation for the invitee', async () => {
      const invitee = await plainUser('orginv-other');
      const other = await memberWith(org, 'orginv-assoc');
      const sent = await inviteOne(org, { actors: [invitee.id] });
      for (const actor of [other.actor, ADMIN]) {
        expect((await respondToRequest(sent.request!.id, RequestEvent.ACCEPT, actor)).error).toBeDefined();
      }
      expect(await rolesOf(org, invitee.id)).toEqual([]);
      expect((await requestsOf(org)).find(r => r.id === sent.request!.id)?.state).toBe('INVITED');
    });

    test('an accepted invitation cannot be accepted a second time', async () => {
      const invitee = await plainUser('orginv-once');
      const sent = await inviteOne(org, { actors: [invitee.id] });
      expect((await respondToRequest(sent.request!.id, RequestEvent.ACCEPT, invitee.actor)).error).toBeUndefined();
      expect((await respondToRequest(sent.request!.id, RequestEvent.ACCEPT, invitee.actor)).error).toBeDefined();
      expect(await rolesOf(org, invitee.id)).toEqual(['associate']);
    });
  });

  // US1-AS3 / FC-D02: at most three owners and six admins; an organisation starts without an owner.
  describe('limits on the extra roles', () => {
    test('a fourth owner is refused, and removing one frees a place', async () => {
      const org = await newOrganization();
      const people: Person[] = [];
      for (let i = 0; i < 4; i++) people.push(await memberWith(org, 'orginv-owner'));
      for (const [i, person] of people.slice(0, 3).entries()) {
        expect((await setRoles(org, person.id, ['associate', 'owner'], ADMIN)).error, `owner ${i + 1}`).toBeUndefined();
      }
      expect((await setRoles(org, people[3].id, ['associate', 'owner'], ADMIN)).error).toBeDefined();
      expect(await rolesOf(org, people[3].id)).toEqual(['associate']);

      expect((await setRoles(org, people[0].id, ['associate'], ADMIN)).error).toBeUndefined();
      expect((await setRoles(org, people[3].id, ['associate', 'owner'], ADMIN)).error).toBeUndefined();
      expect(await rolesOf(org, people[3].id)).toEqual(['associate', 'owner']);
    });

    // min_holders 1 on owner: the last owner stays.
    test('the last owner cannot be removed from the owner role', async () => {
      const org = await newOrganization();
      const owner = await memberWith(org, 'orginv-last-owner', ['owner']);
      expect((await setRoles(org, owner.id, ['associate'], ADMIN)).error).toBeDefined();
      expect(await rolesOf(org, owner.id)).toEqual(['associate', 'owner']);
    });

    test('an unknown role cannot be offered', async () => {
      const org = await newOrganization();
      const invitee = await plainUser('orginv-role');
      const res = await invite(org, { actors: [invitee.id], roles: ['member'] }, ADMIN);
      expect(errorCode(res)).toBe(PhoenixErrorCode.VALIDATION);
      expect((await requestsOf(org)).filter(r => r.actor === invitee.id)).toEqual([]);
    });
  });
});
