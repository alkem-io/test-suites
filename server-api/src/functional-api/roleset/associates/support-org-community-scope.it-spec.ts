/**
 * What Platform Support may do in an organisation's community (legacy 090: scope).
 *
 * The legacy rule (090): Support repairs an organisation's community — it invites, reads the pending lists, promotes,
 * demotes and removes members, decides applications and revokes invitations — but never adds anybody directly and
 * never touches the organisation's profile, settings or application form.
 *
 * PRODUCT RULING P2 (confirmed 2026-12-14): "Everything an organisation admin can do, but never adding someone
 * directly and never acting on itself." Not chosen: "Support adds people directly."
 *
 * server-go follows the ruling since server-go#143 (2026-12-15, develop 32ec240): before it, Support could only
 * invite and read the lists. The per-capability view of the same facts is in platform-roles (group A23).
 */
import {
  apply,
  errorCode,
  execute,
  invite,
  PhoenixErrorCode,
  PlatformRole,
  RequestEvent,
  respondToRequest,
  setRoles,
  setSetting,
  updateActor,
} from '@alkemio/tests-lib';
import { plainUser, platformUser, type Person } from '../../_support/platform-users';
import { newOrganization, personIn, requestsAs, rolesOn, type Org } from '../_support/organizations';

const SETTINGS = 'query OrgSettings($id: UUID!) { node(id: $id) { ... on Organization { settings about { displayName } applicationForm } } }';
const read = async (org: Org) => (await execute<any, any>(SETTINGS as any, { id: org.id }, org.admin.actor)).data.node;

describe('Platform Support in an organisation community', () => {
  let org: Org;
  let support: Person;
  let associate: Person;
  let admin2: Person;

  beforeAll(async () => {
    org = await newOrganization();
    support = await platformUser('supscope-support', PlatformRole.SUPPORT);
    associate = await personIn(org, 'supscope-associate');
    admin2 = await personIn(org, 'supscope-admin2', ['associate', 'admin']);
  });

  describe('what it may do', () => {
    test('it invites a registered user, who is an associate after accepting', async () => {
      const user = await plainUser('supscope-invitee');
      const sent = (await invite(org.id, { actors: [user.id] }, support.actor)).data!.invite[0];
      expect(sent.outcome).toBe('SENT');
      // The invitation is recorded as made by Support.
      const row = (await requestsAs(org.id, org.admin.actor)).rows.find(r => r.id === sent.request!.id)!;
      expect(row.createdBy?.id).toBe(support.id);

      expect((await respondToRequest(sent.request!.id, RequestEvent.ACCEPT, user.actor)).error).toBeUndefined();
      expect(await rolesOn(org.id, user.id, org.admin.actor)).toEqual(['associate']);
    });

    test('it reads the pending invitations and applications', async () => {
      const applicant = await plainUser('supscope-applicant');
      const invitee = await plainUser('supscope-pending');
      expect((await apply(org.id, applicant.id, [], applicant.actor)).error).toBeUndefined();
      await invite(org.id, { actors: [invitee.id] }, org.admin.actor);

      const pending = (await requestsAs(org.id, support.actor)).rows.filter(r => ['NEW', 'INVITED'].includes(r.state)).map(r => r.actor?.id);
      expect(pending).toEqual(expect.arrayContaining([applicant.id, invitee.id]));
    });

    test('it reads who is in the organisation', async () => {
      expect(await rolesOn(org.id, admin2.id, support.actor)).toEqual(['admin', 'associate']);
    });
  });

  // S-03: nobody enters without their own consent.
  describe('it can never add anybody directly', () => {
    test.each([['associate'], ['associate', 'admin'], ['associate', 'owner']])('giving %s to somebody outside is refused and nothing changes', async (...roles) => {
      const outsider = await plainUser('supscope-outsider');
      expect(['FORBIDDEN', 'NOT_FOUND']).toContain(errorCode(await setRoles(org.id, outsider.id, roles, support.actor)));
      expect(await rolesOn(org.id, outsider.id, org.admin.actor)).toEqual([]);
    });

    test('it cannot give itself a role in the organisation', async () => {
      expect(['FORBIDDEN', 'NOT_FOUND']).toContain(errorCode(await setRoles(org.id, support.id, ['associate', 'admin'], support.actor)));
      expect(await rolesOn(org.id, support.id, org.admin.actor)).toEqual([]);
    });

    // PRODUCT RULING P2 (confirmed 2026-12-14): "never acting on itself".
    // PHOENIX DEFECT against the ruling (server-go#196; seen 2026-12-15 on develop 7589288, after server-go#143): Platform Support can invite itself to the
    // organisation and accept, and is then an associate of it. Legacy 090 A-09 refuses every Support action aimed at itself
    // (invite, self-approve, self-promote). Runs on its own Support user so the shared one stays outside.
    test.skip('it cannot invite itself into the organisation', async () => {
      const self = await platformUser('supscope-self', PlatformRole.SUPPORT);
      const sent = (await invite(org.id, { actors: [self.id] }, self.actor)).data?.invite[0];
      if (sent?.request) await respondToRequest(sent.request.id, RequestEvent.ACCEPT, self.actor);
      expect(await rolesOn(org.id, self.id, org.admin.actor)).toEqual([]);
    });
  });

  // S-04: everything outside the community stays closed.
  describe('the organisation itself stays closed to it', () => {
    test('it cannot change the profile', async () => {
      const before = await read(org);
      expect(errorCode(await updateActor(org.id, { about: { displayName: 'Renamed by Support' } }, support.actor))).toBe(PhoenixErrorCode.FORBIDDEN);
      expect((await read(org)).about.displayName).toBe(before.about.displayName);
    });

    test('it cannot change the settings', async () => {
      const before = await read(org);
      const { security: _security, ...writable } = before.settings;
      const res = await setSetting(org.id, 'core', 'org_settings', { ...writable, allow_applications: !writable.allow_applications }, support.actor);
      expect(errorCode(res)).toBe(PhoenixErrorCode.FORBIDDEN);
      expect((await read(org)).settings).toEqual(before.settings);
    });
  });

  // PRODUCT RULING P2 (confirmed 2026-12-14): "everything an organisation admin can do". Legacy 090: A-05 promote /
  // demote / remove, A-06 decide applications, A-07 revoke an invitation.
  describe('what an organisation admin can do, it can do too (ruling P2)', () => {
    test('it promotes an associate to Admin, demotes again and removes the associate', async () => {
      // Its own associate: the shared one must stay a plain associate for the cases below.
      const associate = await personIn(org, 'supscope-promote');
      expect((await setRoles(org.id, associate.id, ['associate', 'admin'], support.actor)).error).toBeUndefined();
      expect(await rolesOn(org.id, associate.id, org.admin.actor)).toEqual(['admin', 'associate']);
      expect((await setRoles(org.id, associate.id, ['associate'], support.actor)).error).toBeUndefined();
      expect(await rolesOn(org.id, associate.id, org.admin.actor)).toEqual(['associate']);
      expect((await setRoles(org.id, associate.id, [], support.actor)).error).toBeUndefined();
      expect(await rolesOn(org.id, associate.id, org.admin.actor)).toEqual([]);
    });

    // PRODUCT RULING P5: Support gives and takes the Owner role, so an organisation left without an owner can be
    // repaired. Two owners, because the last one cannot be taken (ORGANIZATION_OWNER_REQUIRED).
    test('it gives the Owner role to two associates and takes it from one again', async () => {
      const [first, second] = [await personIn(org, 'supscope-owner'), await personIn(org, 'supscope-owner')];
      expect((await setRoles(org.id, first.id, ['associate', 'owner'], support.actor)).error).toBeUndefined();
      expect((await setRoles(org.id, second.id, ['associate', 'owner'], support.actor)).error).toBeUndefined();
      expect(await rolesOn(org.id, second.id, org.admin.actor)).toEqual(['associate', 'owner']);
      expect((await setRoles(org.id, second.id, ['associate'], support.actor)).error).toBeUndefined();
      expect(await rolesOn(org.id, second.id, org.admin.actor)).toEqual(['associate']);
      expect(await rolesOn(org.id, first.id, org.admin.actor)).toEqual(['associate', 'owner']);
    });

    // PHOENIX DEFECT against ruling P2 (server-go#195; seen 2026-12-15 on develop 7589288): server-go#143 gave Support the role
    // changes and the cancelling of e-mail invitations, not the deciding of applications: APPROVE and REJECT by
    // Support are still answered FORBIDDEN. Legacy 090 A-06.
    test.skip('it approves an application, and rejects another', async () => {
      const applicant = await plainUser('supscope-approve');
      expect((await apply(org.id, applicant.id, [], applicant.actor)).error).toBeUndefined();
      const request = (await requestsAs(org.id, support.actor)).rows.find(r => r.actor?.id === applicant.id)!;
      expect((await respondToRequest(request.id, RequestEvent.APPROVE, support.actor)).error).toBeUndefined();
      expect(await rolesOn(org.id, applicant.id, org.admin.actor)).toEqual(['associate']);

      const declined = await plainUser('supscope-reject');
      expect((await apply(org.id, declined.id, [], declined.actor)).error).toBeUndefined();
      const second = (await requestsAs(org.id, support.actor)).rows.find(r => r.actor?.id === declined.id)!;
      expect((await respondToRequest(second.id, RequestEvent.REJECT, support.actor)).error).toBeUndefined();
      expect(await rolesOn(org.id, declined.id, org.admin.actor)).toEqual([]);
      expect((await requestsAs(org.id, org.admin.actor)).rows.find(r => r.id === second.id)?.state).not.toBe('NEW');
    });

    // PHOENIX DEFECT against ruling P2 and RS-44 (server-go#195; seen 2026-12-15 on develop 7589288): Support cancels a pending
    // e-mail invitation since server-go#143, but an invitation to a registered user is still answered FORBIDDEN. A
    // second organisation admin does revoke it (the 'C6' block at the end of this file). Legacy 090 A-07.
    test.skip('it revokes a pending invitation an organisation admin made', async () => {
      const invitee = await plainUser('supscope-revoke');
      const sent = (await invite(org.id, { actors: [invitee.id] }, org.admin.actor)).data!.invite[0];
      expect((await respondToRequest(sent.request!.id, RequestEvent.CANCEL, support.actor)).error).toBeUndefined();
      expect((await requestsAs(org.id, org.admin.actor)).rows.find(r => r.id === sent.request!.id)?.state).not.toBe('INVITED');
    });
  });

  // Live guard for the two skips above: when this goes red, server-go follows the rest of ruling P2 and they are due.
  test('today: deciding an application and revoking an invitation to a registered user are refused for Support', async () => {
    const applicant = await plainUser('supscope-guard-applicant');
    const invitee = await plainUser('supscope-guard-invitee');
    expect((await apply(org.id, applicant.id, [], applicant.actor)).error).toBeUndefined();
    const sent = (await invite(org.id, { actors: [invitee.id] }, org.admin.actor)).data!.invite[0];
    const application = (await requestsAs(org.id, support.actor)).rows.find(r => r.actor?.id === applicant.id)!;

    expect(errorCode(await respondToRequest(application.id, RequestEvent.APPROVE, support.actor))).toBe(PhoenixErrorCode.FORBIDDEN);
    expect(errorCode(await respondToRequest(application.id, RequestEvent.REJECT, support.actor))).toBe(PhoenixErrorCode.FORBIDDEN);
    expect(errorCode(await respondToRequest(sent.request!.id, RequestEvent.CANCEL, support.actor))).toBe(PhoenixErrorCode.FORBIDDEN);

    expect(await rolesOn(org.id, applicant.id, org.admin.actor)).toEqual([]);
    const rows = (await requestsAs(org.id, org.admin.actor)).rows;
    expect(rows.find(r => r.id === application.id)?.state).toBe('NEW');
    expect(rows.find(r => r.id === sent.request!.id)?.state).toBe('INVITED');
  });

  // Product, 2026-12-14 (page entry C6, "needs a test"): Support may do what an organisation admin may. "Test
  // whether one organisation admin can revoke an invitation another admin sent: if yes, this is a bug; if no, it is
  // not." — "this" being the Support refusal pinned above ('it revokes a pending invitation an organisation admin
  // made'). The oracle is RS-44: "A pending invitation is revoked by deleting it. Space admins, organisation admins
  // and owners, and Platform Support on organisations may do so. It then leaves every list." — the admins of the
  // organisation, not only the one who sent it.
  // Equivalence partitioning on who takes the invitation back: an admin who did not send it (the class under test),
  // an associate with no admin role (the invalid class, refused), and the admin who sent it (the control).
  describe('C6: an organisation admin and an invitation another admin of the same organisation sent', () => {
    const stateOf = async (request: string) => (await requestsAs(org.id, org.admin.actor)).rows.find(r => r.id === request)?.state;
    const invited = async (prefix: string) => {
      const invitee = await plainUser(prefix);
      const sent = (await invite(org.id, { actors: [invitee.id] }, org.admin.actor)).data!.invite[0];
      expect(sent.outcome).toBe('SENT');
      const row = (await requestsAs(org.id, org.admin.actor)).rows.find(r => r.id === sent.request!.id)!;
      expect(row.createdBy?.id, 'the invitation is recorded as sent by the first admin').toBe(org.admin.id);
      expect(row.state).toBe('INVITED');
      return { invitee, request: sent.request!.id };
    };

    test('an associate without the admin role cannot revoke it, and it stays pending', async () => {
      const { request } = await invited('supscope-c6-associate');

      expect(['FORBIDDEN', 'NOT_FOUND']).toContain(errorCode(await respondToRequest(request, RequestEvent.CANCEL, associate.actor)));

      expect(await stateOf(request)).toBe('INVITED');
    });

    test('the second admin revokes the invitation the first admin sent; it is no longer pending and cannot be accepted', async () => {
      const { invitee, request } = await invited('supscope-c6-other-admin');

      const revoked = await respondToRequest(request, RequestEvent.CANCEL, admin2.actor);

      expect(revoked.error, JSON.stringify(revoked.error)).toBeUndefined();
      expect(await stateOf(request)).not.toBe('INVITED');
      expect((await respondToRequest(request, RequestEvent.ACCEPT, invitee.actor)).error).toBeDefined();
      expect(await rolesOn(org.id, invitee.id, org.admin.actor)).toEqual([]);
    });

    test('control: the admin who sent it revokes it', async () => {
      const { request } = await invited('supscope-c6-sender');

      expect((await respondToRequest(request, RequestEvent.CANCEL, org.admin.actor)).error).toBeUndefined();

      expect(await stateOf(request)).not.toBe('INVITED');
    });
  });
});
