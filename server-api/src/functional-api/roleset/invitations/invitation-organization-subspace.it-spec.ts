/**
 * Inviting an organisation into a subspace: the spaces it would join (roles-and-membership knowledge; legacy 061
 * `invitedToParent` / `spacesToJoinOnAccept`).
 *
 * Phoenix: one invitation to the deepest space is enough. The request carries `wouldJoin` — every space on the way
 * down that the organisation is not in yet, top first — and accepting it makes the organisation a member of all of
 * them. Only the invited side is told the list: the inviting side reads it as empty, without an error. An admin whose
 * rights stop at the subspace cannot bring an organisation into the spaces above it (PARENT_NOT_AUTHORIZED).
 */
import { RequestEvent, respondToRequest, TestUser, TestUserManager } from '@alkemio/tests-lib';
import { plainUser } from '../../_support/platform-users';
import { newSpace, seat, type SpaceRef } from '../../journey/conversion/move.support';
import { inviteOrganization, newOrganization, organizationIn, pendingOf, requestsAs, rolesOn } from '../_support/organizations';

const ADMIN = TestUser.GLOBAL_ADMIN;

describe('Organisation invited into a subspace: the spaces it would join', () => {
  let l0: SpaceRef;
  let l1: SpaceRef;
  let l2: SpaceRef;

  beforeAll(async () => {
    l0 = await newSpace({ account: (await TestUserManager.user(ADMIN)).accountId }, 'PUBLIC');
    l1 = await newSpace({ parent: l0.id });
    l2 = await newSpace({ parent: l1.id });
  });

  const names = (rows: { displayName: string }[] | null | undefined) => (rows ?? []).map(r => r.displayName);

  test('invited to the third level, the organisation is told all three spaces, top first, and joins all of them on accept', async () => {
    const org = await newOrganization();
    const sent = await inviteOrganization(l2.id, org.id);
    expect(sent.outcome).toBe('SENT');

    const [mine] = (await pendingOf(org.admin.actor)).invitations.filter(i => i.id === sent.request!.id);
    expect(mine.resource.id).toBe(l2.id);
    expect(names(mine.wouldJoin)).toEqual([l0.displayName, l1.displayName, l2.displayName]);
    expect(mine.wouldJoin!.map(s => s.url)[0]).toBe(`/${l0.handle}`);
    // Nothing is given before the answer.
    for (const space of [l0, l1, l2]) expect(await rolesOn(space.id, org.id)).toEqual([]);

    expect((await respondToRequest(sent.request!.id, RequestEvent.ACCEPT, org.admin.actor)).error).toBeUndefined();
    for (const space of [l0, l1, l2]) expect(await rolesOn(space.id, org.id), space.displayName).toEqual(['member']);
  });

  test('an organisation already in the top space is told only the two spaces below it', async () => {
    const org = await newOrganization();
    await organizationIn(l0.id, org);
    const sent = await inviteOrganization(l2.id, org.id);

    const [mine] = (await pendingOf(org.admin.actor)).invitations.filter(i => i.id === sent.request!.id);
    expect(names(mine.wouldJoin)).toEqual([l1.displayName, l2.displayName]);
  });

  test('the inviting side reads the list as empty, without an error', async () => {
    const org = await newOrganization();
    const sent = await inviteOrganization(l2.id, org.id);

    const asInviter = await requestsAs(l2.id, ADMIN);
    expect(asInviter.error).toBeUndefined();
    const row = asInviter.rows.find(r => r.id === sent.request!.id)!;
    expect(row.state).toBe('INVITED');
    expect(row.wouldJoin ?? []).toEqual([]);
    // Control: the same request, read by the invited side, carries the list.
    const asInvited = (await requestsAs(l2.id, org.admin.actor)).rows.find(r => r.id === sent.request!.id)!;
    expect(names(asInvited.wouldJoin)).toHaveLength(3);
  });

  test('an admin of the third level only cannot invite an organisation that is not in the spaces above', async () => {
    const admin = await plainUser('orgsub-l2admin');
    await seat(admin, [l0, l1, l2], ['admin']);
    const org = await newOrganization();

    const sent = await inviteOrganization(l2.id, org.id, ['member'], admin.actor);
    expect(sent.outcome).toBe('PARENT_NOT_AUTHORIZED');
    expect(sent.request).toBeNull();
    expect((await pendingOf(org.admin.actor)).invitations).toEqual([]);
    expect((await requestsAs(l2.id, ADMIN)).rows.filter(r => r.actor?.id === org.id)).toEqual([]);
  });

  test('the same admin can invite an organisation that is already in the spaces above', async () => {
    const admin = await plainUser('orgsub-l2admin2');
    await seat(admin, [l0, l1, l2], ['admin']);
    const org = await newOrganization();
    await organizationIn(l1.id, org);

    const sent = await inviteOrganization(l2.id, org.id, ['member'], admin.actor);
    expect(sent.outcome).toBe('SENT');
    const [mine] = (await pendingOf(org.admin.actor)).invitations.filter(i => i.id === sent.request!.id);
    expect(names(mine.wouldJoin)).toEqual([l2.displayName]);
  });

  // The list is not cut down by what the invited side could read on its own: it has to know what it is saying yes to.
  test('a restricted top space still appears in the list the invited organisation reads', async () => {
    const r0 = await newSpace({ account: (await TestUserManager.user(ADMIN)).accountId }, 'RESTRICTED');
    const r1 = await newSpace({ parent: r0.id });
    const org = await newOrganization();
    const sent = await inviteOrganization(r1.id, org.id);
    expect(sent.outcome).toBe('SENT');

    const [mine] = (await pendingOf(org.admin.actor)).invitations.filter(i => i.id === sent.request!.id);
    expect(names(mine.wouldJoin)).toEqual([r0.displayName, r1.displayName]);
  });
});
