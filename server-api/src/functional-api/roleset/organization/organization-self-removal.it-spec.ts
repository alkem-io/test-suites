/**
 * An organisation takes itself out of a space community (roles-and-membership knowledge; legacy 061 US3).
 *
 * The rules under test:
 *  - somebody who acts for the organisation — its admin or its owner — may take it out of a space it is in;
 *  - nobody else may: not a plain associate, not an admin of another organisation, not an unrelated user;
 *  - leaving a space also leaves the spaces below it, and takes the lead role with it;
 *  - the right covers leaving only: the organisation's admin cannot change its roles in the space or bring it back;
 *  - the space admin's own way of removing an organisation is untouched.
 *
 * Phoenix: leaving is `leave(resource: <space>, actor: <organisation>)`, called by the person who acts for the
 * organisation; the space admin removes with `setRoles(space, organisation, [])`.
 */
import { errorCode, leave, PhoenixErrorCode, setRoles, TestUser, TestUserManager } from '@alkemio/tests-lib';
import { plainUser, type Person } from '../../_support/platform-users';
import { newSpace, type SpaceRef } from '../../journey/conversion/move.support';
import { inviteOrganization, newOrganization, organizationIn, personIn, rolesOn, type Org } from '../_support/organizations';

const ADMIN = TestUser.GLOBAL_ADMIN;

describe('Organisation self-removal from a space community', () => {
  let l0: SpaceRef;
  let l1: SpaceRef;
  let l2: SpaceRef;
  let a: Org;
  let b: Org;
  let associate: Person;
  let owner: Person;
  let unrelated: Person;

  const rolesOfA = () => Promise.all([l0, l1, l2].map(s => rolesOn(s.id, a.id)));

  beforeAll(async () => {
    l0 = await newSpace({ account: (await TestUserManager.user(ADMIN)).accountId }, 'PUBLIC');
    l1 = await newSpace({ parent: l0.id });
    l2 = await newSpace({ parent: l1.id });
    a = await newOrganization();
    b = await newOrganization();
    associate = await personIn(a, 'orgself-associate');
    owner = await personIn(a, 'orgself-owner', ['associate', 'owner']);
    unrelated = await plainUser('orgself-unrelated');
  });

  beforeEach(async () => {
    // A is member of all three levels and lead of the top one; B is a plain member of the top one.
    if ((await rolesOn(l2.id, a.id)).length === 0) await organizationIn(l2.id, a);
    if (!(await rolesOn(l0.id, a.id)).includes('lead')) expect((await setRoles(l0.id, a.id, ['member', 'lead'], ADMIN)).error).toBeUndefined();
    if ((await rolesOn(l0.id, b.id)).length === 0) await organizationIn(l0.id, b);
  });

  // US3-AS3, AS4, AS5 — and the same three through the generic role write (US3-AS7, SC-002).
  describe.each`
    who                                        | actor
    ${'a plain associate of the organisation'} | ${() => associate.actor}
    ${'the admin of another organisation'}     | ${() => b.admin.actor}
    ${'an unrelated user'}                     | ${() => unrelated.actor}
  `('$who', ({ actor }) => {
    test('cannot take the organisation out with leave, at any level', async () => {
      for (const space of [l2, l0]) {
        expect(errorCode(await leave(space.id, actor(), a.id))).toBe(PhoenixErrorCode.FORBIDDEN);
      }
      expect(await rolesOfA()).toEqual([['lead', 'member'], ['member'], ['member']]);
    });

    test('cannot take it out by setting its roles to none', async () => {
      expect(errorCode(await setRoles(l2.id, a.id, [], actor()))).toBe(PhoenixErrorCode.FORBIDDEN);
      expect(await rolesOfA()).toEqual([['lead', 'member'], ['member'], ['member']]);
    });
  });

  // US3-AS1
  test('the organisation admin takes it out of the lowest space only; the spaces above keep it', async () => {
    expect((await leave(l2.id, a.admin.actor, a.id)).error).toBeUndefined();
    expect(await rolesOfA()).toEqual([['lead', 'member'], ['member'], []]);
  });

  // US3-AS2, US3-AS8: leaving the top takes the spaces below and the lead role with it.
  test('the organisation owner takes it out of the top space: it is gone from every level, lead included', async () => {
    expect((await leave(l0.id, owner.actor, a.id)).error).toBeUndefined();
    expect(await rolesOfA()).toEqual([[], [], []]);
  });

  // US3-AS8
  test('the organisation admin cannot drop its lead role on its own', async () => {
    expect(errorCode(await setRoles(l0.id, a.id, ['member'], a.admin.actor))).toBe(PhoenixErrorCode.FORBIDDEN);
    expect(await rolesOn(l0.id, a.id)).toEqual(['lead', 'member']);
  });

  // FR-007: the right is to leave, nothing more.
  test('after leaving, the organisation admin cannot bring it back or invite it again', async () => {
    expect((await leave(l0.id, a.admin.actor, a.id)).error).toBeUndefined();

    expect(['FORBIDDEN', 'NOT_FOUND']).toContain(errorCode(await setRoles(l0.id, a.id, ['member'], a.admin.actor)));
    const invited = await inviteOrganization(l0.id, a.id, ['member'], a.admin.actor).catch(e => ({ outcome: `refused: ${String(e).slice(0, 40)}`, request: null }));
    expect(invited.request).toBeNull();
    expect(await rolesOn(l0.id, a.id)).toEqual([]);
  });

  // US3-AS1 / AS4 for an organisation that does not host the space.
  test('each organisation admin acts for their own organisation only', async () => {
    expect(errorCode(await leave(l0.id, a.admin.actor, b.id))).toBe(PhoenixErrorCode.FORBIDDEN);
    expect(await rolesOn(l0.id, b.id)).toEqual(['member']);

    expect((await leave(l0.id, b.admin.actor, b.id)).error).toBeUndefined();
    expect(await rolesOn(l0.id, b.id)).toEqual([]);
    // A is untouched by B leaving.
    expect(await rolesOfA()).toEqual([['lead', 'member'], ['member'], ['member']]);
  });

  // US3-AS6
  test('the space admin still removes an organisation, and that also reaches the spaces below', async () => {
    expect((await setRoles(l1.id, a.id, [], ADMIN)).error).toBeUndefined();
    expect(await rolesOfA()).toEqual([['lead', 'member'], [], []]);
  });
});
