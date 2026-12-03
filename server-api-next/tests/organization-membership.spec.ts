import { afterAll, afterEach, beforeAll, describe, expect, inject, test } from 'vitest';
import {
  apply,
  getMembers,
  getOrganizationStanding,
  getPending,
  getRequests,
  getRolePolicies,
  invite,
  joinOrganization,
  leave,
  type MembershipRequest,
  respond,
  setRoles,
} from '../src/membership';
import { findMyOrganizationId, getSpaceStages, getViewer } from '../src/operations';

/**
 * Organisation matters of docs/qa/server-rebuild/knowledge/roleset.md (@691b83ec): only rows whose
 * status is "proven". Disputed / untested / unknown-why rows (RS-04, RS-06, RS-54, RS-79, …) and the
 * notification rows (RS-31, RS-46, RS-61 — proven in the notifications area) are left out.
 *
 *   - `test.skip` = the operation exists but is broken on dev (2026-12-02); the reference is a row of
 *                   the dev-vs-acc walk issue sheet (dev-vs-acc-walk-issues.xlsx). Those bodies have
 *                   not been seen green.
 *   - `test.todo` = no operation for it yet, or it needs data this suite cannot create on dev.
 *
 * Accounts: `orgAdmin` is an admin of the fixture organisation; `spaceMember` is the "candidate" — a
 * registered user with no role in it; `spaceAdmin` is an unrelated registered user and the admin of
 * the fixture Space; `platformSupport` holds Platform Support.
 *
 * Shared data: after every test the candidate is removed again and everything this run opened is
 * rejected, archived or cancelled; `afterAll` proves role holders and pending requests are as found.
 * What stays behind are closed request rows (archived / cancelled) — the server has no delete for them.
 */
const runTag = `apinext-${Date.now().toString(36)}`;
const isPending = (request: MembershipRequest) => request.state === 'NEW' || request.state === 'INVITED';
const pendingIds = (requests: MembershipRequest[]) => requests.filter(isPending).map(request => request.id).sort();
const holders = async (resource: string) =>
  (await getRolePolicies('orgAdmin', resource))
    .filter(policy => policy.actorType !== '*')
    .map(policy => `${policy.role}/${policy.actorType}=${policy.holders}`)
    .sort();

let orgId: string;
let spaceId: string;
let candidateId: string;
let orgAdminId: string;
let orgBefore: { holders: string[]; pending: string[] };
let spacePendingBefore: string[];

/** Puts the organisation and the Space back as found. Safe to call when nothing was changed. */
const restore = async () => {
  for (const request of await getRequests('orgAdmin', orgId)) {
    if (orgBefore.pending.includes(request.id)) continue;
    if (request.state === 'NEW') await respond('orgAdmin', request.id, 'reject');
    if (request.state === 'INVITED') await respond('orgAdmin', request.id, 'cancel');
    if (request.state === 'NEW' || request.state === 'REJECTED') await respond('orgAdmin', request.id, 'archive');
  }
  if ((await getOrganizationStanding('spaceMember', orgId)).roles.length > 0) await setRoles('orgAdmin', orgId, candidateId, []);
  for (const request of await getRequests('spaceAdmin', spaceId)) {
    if (request.state === 'INVITED' && !spacePendingBefore.includes(request.id)) await respond('spaceAdmin', request.id, 'cancel');
  }
  if ((await getMembers('spaceAdmin', spaceId, 'organization')).some(member => member.actor.id === orgId)) {
    await setRoles('spaceAdmin', spaceId, orgId, []);
  }
};

/** Set-up helper: the candidate becomes a plain associate through an approved application. */
const makeCandidateAssociate = async () => {
  const application = await apply('spaceMember', candidateId, orgId);
  expect(application.errors).toEqual([]);
  const approved = await respond('orgAdmin', application.data!.apply.request.id, 'approve');
  expect(approved.errors).toEqual([]);
};

beforeAll(async () => {
  orgId = await findMyOrganizationId('orgAdmin', inject('fixtureOrgHandle'));
  spaceId = (await getSpaceStages('spaceAdmin', inject('fixtureSpaceUrl'))).id;
  candidateId = (await getViewer('spaceMember')).id;
  orgAdminId = (await getViewer('orgAdmin')).id;
  // Preconditions; a failure here is a fixture problem, not a product one.
  expect((await getOrganizationStanding('orgAdmin', orgId)).roles).toContain('admin');
  expect(await getOrganizationStanding('spaceMember', orgId), 'candidate must start with no role and no open request').toMatchObject({ roles: [], status: 'NONE' });
  expect((await getOrganizationStanding('spaceAdmin', orgId)).roles).toEqual([]);
  orgBefore = { holders: await holders(orgId), pending: pendingIds(await getRequests('orgAdmin', orgId)) };
  spacePendingBefore = pendingIds(await getRequests('spaceAdmin', spaceId));
});

afterEach(restore);

afterAll(async () => {
  await restore();
  expect(await holders(orgId), 'role holders of the fixture organisation must be as found').toEqual(orgBefore.holders);
  expect(pendingIds(await getRequests('orgAdmin', orgId)), 'pending requests of the organisation must be as found').toEqual(orgBefore.pending);
  expect(pendingIds(await getRequests('spaceAdmin', spaceId)), 'pending requests of the fixture Space must be as found').toEqual(spacePendingBefore);
  expect(await getOrganizationStanding('spaceMember', orgId)).toMatchObject({ roles: [], status: 'NONE' });
});

describe('role model', () => {
  test('RS-02 an organisation declares at most 6 admins, 1 to 3 owners and unlimited associates, users only', async () => {
    const policies = (await getRolePolicies('orgAdmin', orgId)).filter(policy => policy.actorType !== '*');

    expect(policies.map(({ holders: _, ...rest }) => rest).sort((a, b) => a.role.localeCompare(b.role))).toEqual([
      { role: 'admin', actorType: 'user', minHolders: null, maxHolders: 6 },
      { role: 'associate', actorType: 'user', minHolders: null, maxHolders: null },
      { role: 'owner', actorType: 'user', minHolders: 1, maxHolders: 3 },
    ]);
  });
  test.todo('RS-02 the 7th admin, the 4th owner and removing the last owner are refused (needs a throw-away organisation and 7 users)');

  test('RS-09 who holds which role is readable by a registered user without a role', async () => {
    const asAdmin = await getMembers('orgAdmin', orgId);
    const asOutsider = await getMembers('spaceAdmin', orgId);

    expect(asAdmin.find(member => member.actor.id === orgAdminId)?.roles).toEqual(expect.arrayContaining(['admin', 'associate']));
    expect(asOutsider).toEqual(asAdmin);
  });
});

describe('applications', () => {
  test('RS-21 RS-30 RS-57 a registered user applies; it is pending for them and decidable by the admin', async () => {
    const applied = await apply('spaceMember', candidateId, orgId);

    expect(applied.errors).toEqual([]);
    const request = applied.data!.apply.request;
    expect(request).toMatchObject({ direction: 'INBOUND', state: 'NEW', roles: ['associate'], actor: { id: candidateId } });
    expect((await getOrganizationStanding('spaceMember', orgId)).status).toBe('APPLIED');
    expect((await getPending('spaceMember')).applications.map(pending => [pending.id, pending.resource.id])).toEqual([[request.id, orgId]]);
    const forAdmin = (await getRequests('orgAdmin', orgId)).find(listed => listed.id === request.id);
    expect(forAdmin?.availableEvents.sort()).toEqual(['approve', 'reject']);
  });

  test('RS-22 a second application and an invitation are both refused while an application is open', async () => {
    await apply('spaceMember', candidateId, orgId);

    const again = await apply('spaceMember', candidateId, orgId);
    const invited = await invite('orgAdmin', orgId, { actors: [candidateId] });

    expect(again.code).toBe('CONFLICT');
    expect(invited.data?.invite).toMatchObject([{ actor: candidateId, outcome: 'OPEN_APPLICATION', request: null }]);
    expect((await getRequests('orgAdmin', orgId)).filter(request => request.actor?.id === candidateId && isPending(request))).toHaveLength(1);
  });

  // The legacy rule says readers without the right get an error; the rebuilt server answers a list
  // without the row. Asserted here as "not disclosed and not decidable", which holds for both.
  test('RS-29 a pending application is decided only by the organisation admins', async () => {
    const request = (await apply('spaceMember', candidateId, orgId)).data!.apply.request;

    const byApplicant = await respond('spaceMember', request.id, 'approve');
    const byOutsider = await respond('spaceAdmin', request.id, 'approve');

    expect(byApplicant.code).toBe('FORBIDDEN');
    expect(byOutsider.code).toBe('NOT_FOUND');
    expect((await getRequests('spaceAdmin', orgId)).map(listed => listed.id)).not.toContain(request.id);
    expect((await getRequests('platformSupport', orgId)).map(listed => listed.id), 'Platform Support reads them').toContain(request.id);
    expect((await getOrganizationStanding('spaceMember', orgId)).status, 'still pending').toBe('APPLIED');
  });

  test('RS-26 RS-57 after a rejection the user may apply again at once; approval makes a plain associate', async () => {
    const first = (await apply('spaceMember', candidateId, orgId)).data!.apply.request;
    const rejected = await respond('orgAdmin', first.id, 'reject');
    expect(rejected.data?.respondToRequest.request.state).toBe('REJECTED');
    expect((await getOrganizationStanding('spaceMember', orgId)).status).toBe('NONE');

    const second = await apply('spaceMember', candidateId, orgId);
    expect(second.errors).toEqual([]);
    const approved = await respond('orgAdmin', second.data!.apply.request.id, 'approve');

    expect(approved.data?.respondToRequest.request.state).toBe('APPROVED');
    expect(await getOrganizationStanding('spaceMember', orgId)).toMatchObject({ roles: ['associate'], status: 'MEMBER' });
    expect((await getMembers('orgAdmin', orgId)).find(member => member.actor.id === candidateId)?.roles).toEqual(['associate']);
    expect((await getPending('spaceMember')).applications).toEqual([]);
  });

  test('RS-22 RS-33 an associate cannot apply again and an invitation answers "already a member"', async () => {
    await makeCandidateAssociate();

    const applied = await apply('spaceMember', candidateId, orgId);
    const invited = await invite('orgAdmin', orgId, { actors: [candidateId] });

    expect(applied.code).toBe('CONFLICT');
    expect(invited.data?.invite).toMatchObject([{ actor: candidateId, outcome: 'ALREADY_MEMBER', request: null }]);
  });

  test.todo('RS-57 while "allow users to apply" is off a new application is refused (organisation settings cannot be changed on dev — sheet row 43)');
});

describe('direct assignment, removal and joining', () => {
  test('RS-16 only the organisation admins assign roles: Platform Support, the associate and an outsider are refused', async () => {
    await makeCandidateAssociate();

    const bySupport = await setRoles('platformSupport', orgId, candidateId, ['associate', 'admin']);
    const bySelf = await setRoles('spaceMember', orgId, candidateId, ['associate', 'admin']);
    const byOutsider = await setRoles('spaceAdmin', orgId, candidateId, ['associate', 'admin']);

    expect([bySupport.code, bySelf.code, byOutsider.code]).toEqual(['FORBIDDEN', 'FORBIDDEN', 'FORBIDDEN']);
    expect((await getOrganizationStanding('spaceMember', orgId)).roles, 'nothing was written').toEqual(['associate']);
  });

  test('RS-05 assigning the roles an associate already holds is accepted and changes nothing', async () => {
    await makeCandidateAssociate();
    const before = await holders(orgId);

    const same = await setRoles('orgAdmin', orgId, candidateId, ['associate']);

    expect(same.errors).toEqual([]);
    expect(await holders(orgId)).toEqual(before);
    expect((await getOrganizationStanding('spaceMember', orgId)).roles).toEqual(['associate']);
  });

  test('RS-07 an admin makes an associate admin, which gives them the update right; demoting withdraws it', async () => {
    await makeCandidateAssociate();
    expect((await getOrganizationStanding('spaceMember', orgId)).privileges).not.toContain('UPDATE');

    const promoted = await setRoles('orgAdmin', orgId, candidateId, ['associate', 'admin']);
    expect(promoted.errors).toEqual([]);
    const asAdmin = await getOrganizationStanding('spaceMember', orgId);
    expect(asAdmin.roles.sort()).toEqual(['admin', 'associate']);
    expect(asAdmin.privileges).toEqual(expect.arrayContaining(['UPDATE', 'GRANT', 'INVITE']));

    const demoted = await setRoles('orgAdmin', orgId, candidateId, ['associate']);
    expect(demoted.errors).toEqual([]);
    const asAssociate = await getOrganizationStanding('spaceMember', orgId);
    expect(asAssociate.roles).toEqual(['associate']);
    expect(asAssociate.privileges).not.toContain('UPDATE');
  });

  test('RS-17 a plain associate cannot remove an admin, an outsider cannot remove an associate, and an associate may leave', async () => {
    await makeCandidateAssociate();

    const associateRemovesAdmin = await leave('spaceMember', orgId, orgAdminId);
    const outsiderRemovesAssociate = await leave('spaceAdmin', orgId, candidateId);
    expect([associateRemovesAdmin.code, outsiderRemovesAssociate.code]).toEqual(['FORBIDDEN', 'FORBIDDEN']);
    expect((await getOrganizationStanding('orgAdmin', orgId)).roles).toContain('admin');
    expect((await getOrganizationStanding('spaceMember', orgId)).roles).toEqual(['associate']);

    const selfLeave = await leave('spaceMember', orgId);
    expect(selfLeave.errors).toEqual([]);
    expect(await getOrganizationStanding('spaceMember', orgId)).toMatchObject({ roles: [], status: 'NONE' });
  });

  // Sheet row 65: on the rebuilt server an admin removes someone by setting their roles to none; `leave` with
  // another actor asks for GRANT on that actor itself and refuses an organisation admin.
  test('RS-17 an organisation admin removes an associate', async () => {
    await makeCandidateAssociate();

    const removed = await setRoles('orgAdmin', orgId, candidateId, []);

    expect(removed.errors).toEqual([]);
    expect((await getMembers('orgAdmin', orgId)).map(member => member.actor.id)).not.toContain(candidateId);
  });

  // The fixture organisation is not verified and has no domain, so only the refusal half is reachable.
  test('RS-59 a direct join is refused when the organisation is not verified', async () => {
    const joined = await joinOrganization('spaceMember', candidateId, orgId);

    expect(joined.code).toBe('FORBIDDEN');
    expect(await getOrganizationStanding('spaceMember', orgId)).toMatchObject({ roles: [], status: 'NONE' });
  });
  test.todo('RS-59 a user with a matching e-mail domain joins a verified organisation directly (no verification operation; settings cannot be changed — sheet row 43)');
  test.todo('RS-60 Platform Support invites, promotes, demotes and removes associates, each audited (on dev Support is refused removing an associate — sheet row 66; audit rows are not readable here)');
});

describe('invitations to associate', () => {
  test('RS-55 RS-33 an admin invites a registered user; a second invitation answers "already invited"; a plain user cannot invite', async () => {
    const byOutsider = await invite('spaceAdmin', orgId, { actors: [candidateId] });
    const sent = await invite('orgAdmin', orgId, { actors: [candidateId] });
    const again = await invite('orgAdmin', orgId, { actors: [candidateId] });

    expect(byOutsider.code).toBe('FORBIDDEN');
    expect(sent.data?.invite).toMatchObject([
      { actor: candidateId, outcome: 'SENT', request: { direction: 'OUTBOUND', state: 'INVITED', roles: ['associate'] } },
    ]);
    expect(again.data?.invite).toMatchObject([{ actor: candidateId, outcome: 'ALREADY_INVITED', request: null }]);
    expect((await getOrganizationStanding('spaceMember', orgId)).status).toBe('INVITED');
  });

  // Sheet row 64 (found on dev 2026-12-02): an invitation that offers admin is
  // answered NOT_ALLOWED and nothing is created — the organisation's role policy lists no entry
  // mode for admin (only associate is invitable), although the imported data holds accepted
  // invitations with [associate, admin]. Same answer with roles [admin] and [associate, admin].
  test.skip('RS-55 an invitation may offer admin as the one extra role', async () => {
    const sent = await invite('orgAdmin', orgId, { actors: [candidateId], roles: ['admin'] });

    expect(sent.data?.invite[0].outcome).toBe('SENT');
    expect(sent.data?.invite[0].request?.roles.sort()).toEqual(['admin', 'associate']);
    expect((await getOrganizationStanding('spaceMember', orgId)).roles, 'nothing is granted before acceptance').toEqual([]);
  });

  test('RS-22 an application is refused while an invitation is open', async () => {
    await invite('orgAdmin', orgId, { actors: [candidateId] });

    expect((await apply('spaceMember', candidateId, orgId)).code).toBe('CONFLICT');
  });

  test('RS-44 an admin revokes a pending invitation and it is gone for the invitee', async () => {
    const request = (await invite('orgAdmin', orgId, { actors: [candidateId] })).data!.invite[0].request!;

    const revoked = await respond('orgAdmin', request.id, 'cancel');

    expect(revoked.data?.respondToRequest.request.state).toBe('CANCELLED');
    expect((await getOrganizationStanding('spaceMember', orgId)).status).toBe('NONE');
    expect(pendingIds(await getRequests('orgAdmin', orgId))).toEqual(orgBefore.pending);
  });

  // Green today, but weak: on dev the invitee is refused too (next three cases), so this refusal
  // does not yet tell the admin from the invitee.
  test('RS-38 an organisation admin cannot accept an invitation on the invitee\'s behalf', async () => {
    const request = (await invite('orgAdmin', orgId, { actors: [candidateId] })).data!.invite[0].request!;

    const byAdmin = await respond('orgAdmin', request.id, 'accept');
    const byOutsider = await respond('spaceAdmin', request.id, 'accept');

    expect(byAdmin.code).toBe('FORBIDDEN');
    expect(byOutsider.code).toBe('NOT_FOUND');
    expect((await getOrganizationStanding('spaceMember', orgId)).roles).toEqual([]);
  });

  // Known defect on dev (2026-12-02): a user invited to an organisation does not get the invitation
  // in their pending list and is refused accept and reject (FORBIDDEN, no available events).
  // Sheet row 12 ("Pending organisation invitation is not shown … cannot be accepted or declined").
  test.skip('RS-42 the invitee sees the organisation invitation in their own pending invitations', async () => {
    const request = (await invite('orgAdmin', orgId, { actors: [candidateId] })).data!.invite[0].request!;

    const mine = (await getPending('spaceMember')).invitations.find(pending => pending.id === request.id);

    expect(mine).toMatchObject({ resource: { id: orgId }, state: 'INVITED' });
    expect(mine?.availableEvents.sort()).toEqual(['accept', 'reject']);
  });

  test.skip('RS-56 accepting grants associate first, then the offered admin role (sheet row 12)', async () => {
    const request = (await invite('orgAdmin', orgId, { actors: [candidateId], roles: ['admin'] })).data!.invite[0].request!;

    const accepted = await respond('spaceMember', request.id, 'accept');

    expect(accepted.data?.respondToRequest.request.state).toBe('ACCEPTED');
    expect((await getOrganizationStanding('spaceMember', orgId)).roles.sort()).toEqual(['admin', 'associate']);
  });

  test.skip('RS-37 the invitee declines, and a fresh invitation can be sent right after (sheet row 12)', async () => {
    const request = (await invite('orgAdmin', orgId, { actors: [candidateId] })).data!.invite[0].request!;

    const declined = await respond('spaceMember', request.id, 'reject');
    expect(declined.data?.respondToRequest.request.state).toBe('REJECTED');

    const fresh = await invite('orgAdmin', orgId, { actors: [candidateId] });
    expect(fresh.data?.invite[0].outcome).toBe('SENT');
  });

  test.todo('RS-55 the extra role is refused at invite time when its cap is full, counting pending offers (needs 6 admins on a throw-away organisation)');
});

describe('e-mail invitations', () => {
  const address = `${runTag}@example.com`;

  test('RS-62 an address without an account gets an e-mail invitation: pending, "already invited" on repeat, and re-invitable after a revoke', async () => {
    const sent = await invite('orgAdmin', orgId, { emails: [address] });
    expect(sent.data?.invite).toMatchObject([{ actor: null, email: address, outcome: 'SENT', request: { state: 'INVITED', email: address, roles: ['associate'] } }]);
    const first = sent.data!.invite[0].request!;
    expect((await getRequests('orgAdmin', orgId)).find(request => request.id === first.id)?.availableEvents).toContain('cancel');

    const again = await invite('orgAdmin', orgId, { emails: [address] });
    expect(again.data?.invite).toMatchObject([{ email: address, outcome: 'ALREADY_INVITED', request: null }]);

    await respond('orgAdmin', first.id, 'cancel');
    const afterRevoke = await invite('orgAdmin', orgId, { emails: [address] });
    expect(afterRevoke.data?.invite[0].outcome).toBe('SENT');
    expect(afterRevoke.data?.invite[0].request?.id).not.toBe(first.id);
  });

  test('RS-62 an address that belongs to a registered user becomes a normal invitation to that user', async () => {
    const sent = await invite('orgAdmin', orgId, { emails: [inject('emails').spaceMember] });

    expect(sent.data?.invite[0].outcome).toBe('SENT');
    expect(sent.data?.invite[0].request).toMatchObject({ actor: { id: candidateId }, email: null });
    expect((await getOrganizationStanding('spaceMember', orgId)).status).toBe('INVITED');
  });

  test.todo('RS-62 exactly one e-mail is sent on the organisation template (needs the dev mail inbox)');
  test.todo('RS-63 when the address registers, its open e-mail invitations become normal invitations (needs registering a new account)');
  test.todo('RS-64 resend: one e-mail, refused inside the 5-minute cooldown (needs the dev mail inbox)');
});

describe('organisations invited to Spaces', () => {
  test('RS-48 RS-42 a Space admin invites the organisation; its admins see the invitation and may answer it', async () => {
    const sent = await invite('spaceAdmin', spaceId, { actors: [orgId] });

    expect(sent.data?.invite).toMatchObject([{ actor: orgId, outcome: 'SENT', request: { state: 'INVITED', roles: ['member'] } }]);
    const request = sent.data!.invite[0].request!;
    const forOrgAdmin = (await getPending('orgAdmin')).invitations.find(pending => pending.id === request.id);
    expect(forOrgAdmin).toMatchObject({ actor: { id: orgId }, resource: { id: spaceId } });
    expect(forOrgAdmin?.availableEvents.sort()).toEqual(['accept', 'reject']);
  });

  test('RS-38 RS-44 the inviting Space admin cannot accept for the organisation, but can revoke; then it is gone for the organisation admins', async () => {
    const request = (await invite('spaceAdmin', spaceId, { actors: [orgId] })).data!.invite[0].request!;

    const bySpaceAdmin = await respond('spaceAdmin', request.id, 'accept');
    const byOutsider = await respond('spaceMember', request.id, 'accept');
    expect(bySpaceAdmin.code).toBe('FORBIDDEN');
    expect(byOutsider.code).not.toBeUndefined();

    const revoked = await respond('spaceAdmin', request.id, 'cancel');
    expect(revoked.data?.respondToRequest.request.state).toBe('CANCELLED');
    expect((await getPending('orgAdmin')).invitations.map(pending => pending.id)).not.toContain(request.id);
    expect((await getMembers('spaceAdmin', spaceId, 'organization')).map(member => member.actor.id)).not.toContain(orgId);
  });

  test('RS-48 RS-17 an organisation admin accepts and the organisation is a member of the Space; its admin can take it out again', async () => {
    const request = (await invite('spaceAdmin', spaceId, { actors: [orgId] })).data!.invite[0].request!;

    const accepted = await respond('orgAdmin', request.id, 'accept');
    expect(accepted.errors).toEqual([]);
    expect((await getMembers('spaceAdmin', spaceId, 'organization')).find(member => member.actor.id === orgId)?.roles).toEqual(['member']);

    const removed = await leave('orgAdmin', spaceId, orgId);
    expect(removed.errors).toEqual([]);
    expect((await getMembers('spaceAdmin', spaceId, 'organization')).map(member => member.actor.id)).not.toContain(orgId);
  });

  test.todo('RS-49 an organisation that switched "allow Spaces to invite" off cannot be invited (organisation settings cannot be changed on dev — sheet row 43)');
  test.todo('RS-50 a lead offer is refused when the 2 organisation lead slots of an L0 are taken or pending (needs 3 organisations)');
  test.todo('RS-51 inviting an organisation without admins still creates the invitation, with a notice (needs an organisation without admins)');
  test.todo('RS-52 an organisation invited into a subspace joins every ancestor it is not in yet (needs a subspace this suite owns)');
});

describe('feature roles and deletion', () => {
  test.todo('RS-72 a feature role held by an organisation is inherited by its admins and owners only (needs granting a feature role to an organisation)');
  test.todo('RS-73 deleting an organisation removes its applications, invitations and e-mail invitations (no delete operation; needs a throw-away organisation)');
});
