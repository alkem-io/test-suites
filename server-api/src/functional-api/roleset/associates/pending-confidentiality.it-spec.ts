/**
 * Who is shown the pending invitations and applications of an organisation and of a space (roles-and-membership
 * knowledge; legacy 061 US7-AS2 / AS3, 090 FR-011).
 *
 * The rule: the people who decide on membership read the whole list; everybody else is shown nothing about other
 * people — at most their own request.
 *
 * Phoenix: `requests(resource)` does not refuse a reader who has no right to the list. It answers without an error
 * and leaves out every row the reader may not see, so the oracle here is which rows come back, never "no error".
 * For an organisation the whole list goes to its admin, its owner and Platform Support; for a space, to its admins.
 *
 * Whoever may invite reads the open invitations, to avoid inviting the same person twice; that never covers the
 * applications, which only the deciders read (legacy role-set `invitations` / `applications` guards). A subspace admin
 * may invite into the space above only while that space allows it (`subspace_invites`, on by default; RS-32).
 */
import { apply, invite, PlatformRole, TestUser, TestUserManager, updateSpaceSettings, type GraphqlActor } from '@alkemio/tests-lib';
import { plainUser, platformUser, type Person } from '../../_support/platform-users';
import { newSpace, seat, type SpaceRef } from '../../journey/conversion/move.support';
import { newOrganization, personIn, requestsAs, type Org } from '../_support/organizations';

const ADMIN = TestUser.GLOBAL_ADMIN;

/** The subjects of the rows a reader is given, named, sorted. */
const seenBy = async (resource: string, reader: GraphqlActor, people: Record<string, Person>) => {
  const { rows, error } = await requestsAs(resource, reader);
  expect(error, JSON.stringify(error)).toBeUndefined();
  const nameOf = (id?: string) => Object.entries(people).find(([, p]) => p.id === id)?.[0] ?? 'somebody else';
  return rows.filter(r => ['INVITED', 'NEW'].includes(r.state)).map(r => `${nameOf(r.actor?.id)}:${r.state}`).sort();
};

describe('Pending-list confidentiality — organisations', () => {
  let org: Org;
  let people: Record<string, Person>;
  const ALL = ['applicant:NEW', 'invitee:INVITED'];

  beforeAll(async () => {
    org = await newOrganization();
    people = {
      applicant: await plainUser('pend-applicant'),
      invitee: await plainUser('pend-invitee'),
      outsider: await plainUser('pend-outsider'),
      associate: await personIn(org, 'pend-associate'),
      owner: await personIn(org, 'pend-owner', ['associate', 'owner']),
      support: await platformUser('pend-support', PlatformRole.SUPPORT),
    };
    expect((await apply(org.id, people.applicant.id, [], people.applicant.actor)).error).toBeUndefined();
    expect((await invite(org.id, { actors: [people.invitee.id] }, org.admin.actor)).data!.invite[0].outcome).toBe('SENT');
  });

  // Control first: the list is really there, so an empty answer below means "not shown", not "nothing to show".
  test.each`
    who                           | reader
    ${'the organisation admin'}   | ${() => org.admin.actor}
    ${'the organisation owner'}   | ${() => people.owner.actor}
    ${'Platform Support'}         | ${() => people.support.actor}
  `('$who reads both pending requests', async ({ reader }) => {
    expect(await seenBy(org.id, reader(), people)).toEqual(ALL);
  });

  test.each`
    who                                  | reader
    ${'a visitor'}                       | ${() => 'anonymous'}
    ${'a registered user outside'}       | ${() => people.outsider.actor}
    ${'a plain associate'}               | ${() => people.associate.actor}
  `('$who is shown none of them', async ({ reader }) => {
    expect(await seenBy(org.id, reader(), people)).toEqual([]);
  });

  // Applying, or being invited, gives no read on anybody else's request.
  test('the applicant is shown their own application only', async () => {
    expect(await seenBy(org.id, people.applicant.actor, people)).toEqual(['applicant:NEW']);
  });

  test('the invitee is shown their own invitation only', async () => {
    expect(await seenBy(org.id, people.invitee.actor, people)).toEqual(['invitee:INVITED']);
  });
});

describe('Pending-list confidentiality — a public space and its subspace', () => {
  let l0: SpaceRef;
  let l1: SpaceRef;
  let people: Record<string, Person>;

  beforeAll(async () => {
    l0 = await newSpace({ account: (await TestUserManager.user(ADMIN)).accountId }, 'PUBLIC');
    l1 = await newSpace({ parent: l0.id });
    people = {
      member: await plainUser('pend-member'),
      spaceAdmin: await plainUser('pend-spaceadmin'),
      subAdmin: await plainUser('pend-subadmin'),
      invitee: await plainUser('pend-spaceinvitee'),
      subInvitee: await plainUser('pend-subinvitee'),
      applicant: await plainUser('pend-spaceapplicant'),
    };
    await seat(people.member, [l0, l1]);
    await seat(people.spaceAdmin, [l0], ['admin']);
    await seat(people.subAdmin, [l0, l1], ['admin']);
    await seat(people.subInvitee, [l0]);
    expect((await invite(l0.id, { actors: [people.invitee.id] }, ADMIN)).data!.invite[0].outcome).toBe('SENT');
    expect((await invite(l1.id, { actors: [people.subInvitee.id] }, ADMIN)).data!.invite[0].outcome).toBe('SENT');
    expect((await updateSpaceSettings(l0.id, { membership_policy: 'applications' }, ADMIN)).error).toBeUndefined();
    expect((await apply(l0.id, people.applicant.id, [], people.applicant.actor)).error).toBeUndefined();
  });

  test('a space admin reads the pending invitation and the pending application of the space', async () => {
    expect(await seenBy(l0.id, people.spaceAdmin.actor, people)).toEqual(['applicant:NEW', 'invitee:INVITED']);
  });

  test('a plain member is shown none of it, in the space or in the subspace', async () => {
    expect(await seenBy(l0.id, people.member.actor, people)).toEqual([]);
    expect(await seenBy(l1.id, people.member.actor, people)).toEqual([]);
  });

  test('a subspace admin reads the pending invitation of the subspace', async () => {
    expect(await seenBy(l1.id, people.subAdmin.actor, people)).toEqual(['subInvitee:INVITED']);
  });

  // The space above lets subspace admins invite by default: they read its open invitation, never its application.
  test('a subspace admin who may invite into the space above reads its pending invitation, not its application', async () => {
    expect(await seenBy(l0.id, people.subAdmin.actor, people)).toEqual(['invitee:INVITED']);
  });

  test('a subspace admin reads nothing of the space above once it stops subspace admins inviting', async () => {
    expect((await updateSpaceSettings(l0.id, { subspace_invites: false }, ADMIN)).error).toBeUndefined();
    try {
      expect(await seenBy(l0.id, people.subAdmin.actor, people)).toEqual([]);
      // Their own subspace is not affected.
      expect(await seenBy(l1.id, people.subAdmin.actor, people)).toEqual(['subInvitee:INVITED']);
    } finally {
      await updateSpaceSettings(l0.id, { subspace_invites: true }, ADMIN);
    }
  });

  test('an invitee is shown their own invitation only', async () => {
    expect(await seenBy(l0.id, people.invitee.actor, people)).toEqual(['invitee:INVITED']);
    expect(await seenBy(l1.id, people.invitee.actor, people)).toEqual([]);
  });

  test('an applicant is shown their own application only', async () => {
    expect(await seenBy(l0.id, people.applicant.actor, people)).toEqual(['applicant:NEW']);
  });

  test('a visitor is shown nothing', async () => {
    expect(await seenBy(l0.id, 'anonymous', people)).toEqual([]);
  });
});
