/**
 * Updating a user's profile (contributor-management knowledge).
 *
 * Phoenix: a user's profile is its About (`updateActor(id, about: {description, location, …})`); the phone is a field
 * of the user (`updateActor(id, fields: { phone })`, read as `User.phone`). The user edits their own (CM-16), and the
 * phone is personal data: the user and a Platform Users Admin read it, others get null (CM-12). Every case runs on a
 * throwaway user (personas are never mutated).
 *
 * `updateActor` is served since phoenix develop 78226a9 (2026-12-07; UNAVAILABLE on f391652).
 */
import { errorCode, execute, listActors, PlatformRole, registerTestUser, TestUser, updateActor, type GraphqlActor, type TestUserAccount } from '@alkemio/tests-lib';
import { plainUser, platformUser } from '../../_support/platform-users';
import { getUserData, updateUser } from './user.request.params';

let user: TestUserAccount;

const phoneOf = async (id: string, reader: GraphqlActor): Promise<string | null | undefined> => {
  const res = await execute<any, any>('query UserPhone($id: UUID!) { node(id: $id) { ... on User { id phone } } }' as any, { id }, reader);
  expect(res.error, JSON.stringify(res.error)).toBeUndefined();
  return res.data.node?.phone;
};

describe('Update user', () => {
  beforeEach(async () => {
    user = await registerTestUser({ prefix: 'update-user' });
  });

  // CM-16: "A user … can change first name, last name, phone, profile fields and location."
  test('should update user "phone" only', async () => {
    const self = { session: user.session };
    const before = (await getUserData(user.id)).data?.user;
    expect(await phoneOf(user.id, self)).toBeNull();

    const res = await updateActor(user.id, { fields: { phone: '359777777777' } }, self);

    expect(res.error, JSON.stringify(res.error)).toBeUndefined();
    expect(await phoneOf(user.id, self)).toEqual('359777777777');
    // "only": the rest of the record is as it was.
    expect((await getUserData(user.id)).data?.user).toEqual(before);
  });

  test('should update user "phone" and "location"', async () => {
    const self = { session: user.session };
    const location = { country: 'test country', city: 'test city' };
    const res = await updateActor(user.id, { about: { location, description: 'test description' }, fields: { phone: '359777777778' } }, self);
    expect(res.error, JSON.stringify(res.error)).toBeUndefined();

    const read = await getUserData(user.id);
    expect(read.data?.user?.profile.location).toMatchObject(location);
    expect(read.data?.user?.profile.description).toEqual('test description');
    expect(await phoneOf(user.id, self)).toEqual('359777777778');
  });

  // CM-12: "Only four kinds of reader see a user's email and phone: the user, Platform Users Admins, …"
  test('the phone is read by the user and a Platform Users Admin, not by another registered user', async () => {
    expect((await updateActor(user.id, { fields: { phone: '359777777779' } }, { session: user.session })).error).toBeUndefined();

    expect(await phoneOf(user.id, { session: user.session })).toEqual('359777777779');
    expect(await phoneOf(user.id, (await platformUser('phone-ua', PlatformRole.USERS_ADMIN)).actor)).toEqual('359777777779');
    expect(await phoneOf(user.id, (await plainUser('phone-stranger')).actor)).toBeNull();
  });

  // CM-16 (W7 in the rights table): the user and Platform Content Full Access change it; nobody else.
  test('another registered user cannot change the phone', async () => {
    const self = { session: user.session };
    expect((await updateActor(user.id, { fields: { phone: '111' } }, self)).error).toBeUndefined();

    const res = await updateActor(user.id, { fields: { phone: '222' } }, (await plainUser('phone-other')).actor);

    expect(errorCode(res)).toBe('FORBIDDEN');
    expect(await phoneOf(user.id, self)).toEqual('111');
  });

  // Product decision 2026-12-14 (page entry V2): "Keep what the server does now. The phone-number limit in ruling
  // P26 is dropped." — a phone number longer than 128 characters is stored. (Before: P26, provisional, kept CM-05's
  // "at most 128 … a longer value is refused", and this case expected VALIDATION for 129.) CM-05 still names the
  // phone among the 128-character fields.
  // Boundary value analysis on the dropped limit: 128 and 129 are both stored, whole.
  test('a phone longer than 128 characters is stored', async () => {
    const self = { session: user.session };
    expect((await updateActor(user.id, { fields: { phone: '1'.repeat(128) } }, self)).error).toBeUndefined();
    expect(await phoneOf(user.id, self)).toEqual('1'.repeat(128));

    const res = await updateActor(user.id, { fields: { phone: '2'.repeat(129) } }, self);

    expect(res.error, JSON.stringify(res.error)).toBeUndefined();
    expect(await phoneOf(user.id, self)).toEqual('2'.repeat(129));
  });

  test('should update user and be available in "users" query', async () => {
    const res = await updateUser(user.id, '', { description: 'listed description' }, { session: user.session });
    expect(res.error).toBeUndefined();

    const listed = await listActors({ email: user.email }, TestUser.GLOBAL_ADMIN);
    expect(listed.error).toBeUndefined();
    expect(listed.data!.actors.edges.map(e => e.node.id)).toContain(user.id);
    expect((await getUserData(user.id, TestUser.GLOBAL_ADMIN)).data?.user?.profile.description).toEqual('listed description');
  });
});
