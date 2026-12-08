/**
 * What a user is shown as "waiting for me" and "waiting for them" (legacy 061 US7-AS1, contract §5).
 *
 * Phoenix: `viewer.pageStatus.pendingInvitations` holds the invitations the viewer can answer — to a space and to an
 * organisation alike, told apart by `resource.entityType` — and `pendingApplications` holds the viewer's own open
 * applications. A request leaves the lists when it is answered, taken back, or when what it points at is gone.
 */
import { apply, invite, parkActor, ParkMode, RequestEvent, respondToRequest, TestUser, TestUserManager } from '@alkemio/tests-lib';
import { plainUser } from '../../_support/platform-users';
import { newSpace } from '../../journey/conversion/move.support';
import { newOrganization, pendingOf } from '../_support/organizations';

const ADMIN = TestUser.GLOBAL_ADMIN;
const shape = (rows: { resource: { id: string; entityType: string }; state: string; roles: string[] }[]) =>
  rows.map(r => ({ on: r.resource.id, type: r.resource.entityType, state: r.state, roles: [...r.roles].sort() })).sort((a, b) => a.type.localeCompare(b.type));

describe('The viewer\'s pending invitations and applications', () => {
  test('a space invitation, an organisation invitation and an organisation application land in the right list, each with its target and roles', async () => {
    const space = await newSpace({ account: (await TestUserManager.user(ADMIN)).accountId }, 'PUBLIC');
    const inviting = await newOrganization();
    const appliedTo = await newOrganization();
    const user = await plainUser('mepend-user');
    const other = await plainUser('mepend-other');

    expect(await pendingOf(user.actor)).toEqual({ invitations: [], applications: [] });

    expect((await invite(space.id, { actors: [user.id] }, ADMIN)).data!.invite[0].outcome).toBe('SENT');
    expect((await invite(inviting.id, { actors: [user.id] }, inviting.admin.actor)).data!.invite[0].outcome).toBe('SENT');
    expect((await apply(appliedTo.id, user.id, [], user.actor)).error).toBeUndefined();

    const mine = await pendingOf(user.actor);
    expect(shape(mine.invitations)).toEqual([
      { on: inviting.id, type: 'organization', state: 'INVITED', roles: ['associate'] },
      { on: space.id, type: 'space', state: 'INVITED', roles: ['member'] },
    ]);
    expect(shape(mine.applications)).toEqual([{ on: appliedTo.id, type: 'organization', state: 'NEW', roles: ['associate'] }]);
    // Somebody else's lists are not touched by any of it.
    expect(await pendingOf(other.actor)).toEqual({ invitations: [], applications: [] });
  });

  test('an answered invitation and a withdrawn one leave the list', async () => {
    const [a, b] = [await newOrganization(), await newOrganization()];
    const user = await plainUser('mepend-answer');
    const first = (await invite(a.id, { actors: [user.id] }, a.admin.actor)).data!.invite[0].request!;
    const second = (await invite(b.id, { actors: [user.id] }, b.admin.actor)).data!.invite[0].request!;
    expect((await pendingOf(user.actor)).invitations.map(i => i.id).sort()).toEqual([first.id, second.id].sort());

    expect((await respondToRequest(first.id, RequestEvent.REJECT, user.actor)).error).toBeUndefined();
    expect((await pendingOf(user.actor)).invitations.map(i => i.id)).toEqual([second.id]);

    expect((await respondToRequest(second.id, RequestEvent.CANCEL, b.admin.actor)).error).toBeUndefined();
    expect((await pendingOf(user.actor)).invitations).toEqual([]);
  });

  // US7-AS5 (organisation side)
  test('an organisation with a pending application can be deleted, and the application leaves the applicant\'s list', async () => {
    const org = await newOrganization();
    const user = await plainUser('mepend-applicant');
    expect((await apply(org.id, user.id, [], user.actor)).error).toBeUndefined();
    expect((await pendingOf(user.actor)).applications.map(a => a.resource.id)).toEqual([org.id]);

    expect((await parkActor(org.id, ParkMode.Scrub, ADMIN)).error).toBeUndefined();
    expect((await pendingOf(user.actor)).applications).toEqual([]);
  });

  test('an organisation with a pending invitation can be deleted, and the invitation leaves the invitee\'s list', async () => {
    const org = await newOrganization();
    const user = await plainUser('mepend-invitee');
    expect((await invite(org.id, { actors: [user.id] }, org.admin.actor)).data!.invite[0].outcome).toBe('SENT');
    expect((await pendingOf(user.actor)).invitations.map(i => i.resource.id)).toEqual([org.id]);

    expect((await parkActor(org.id, ParkMode.Scrub, ADMIN)).error).toBeUndefined();
    expect((await pendingOf(user.actor)).invitations).toEqual([]);
  });

  // Legacy US7-AS4 ("removing an associate deletes their organisation in-app notification rows") is a notification
  // rule; it belongs with the in-app notification specs and is not repeated here.
});
