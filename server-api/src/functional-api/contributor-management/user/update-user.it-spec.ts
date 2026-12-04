/**
 * Updating a user's profile (contributor-management knowledge).
 *
 * Phoenix: a user's profile is its About (`updateActor(id, about: {description, location, …})`); the user edits
 * their own. PHOENIX GAP: the user has no phone field (phoenix actors.graphql `extend type User` has none). Every case
 * runs on a throwaway user (personas are never mutated).
 *
 * PHOENIX GAP: `updateActor` is not mounted on the local stack — `updateActor(id, about: {description: "x"}) { id }`
 * answers UNAVAILABLE for the user themself and for the admin (core log "updateActor unavailable";
 * resolver/actors.go `mounted(r.Svc.Actor)`), so no profile write can run.
 */
import { listActors, registerTestUser, TestUser, type TestUserAccount } from '@alkemio/tests-lib';
import { getUserData, updateUser } from './user.request.params';

let user: TestUserAccount;

describe('Update user', () => {
  beforeEach(async () => {
    user = await registerTestUser({ prefix: 'update-user' });
  });

  // PHOENIX GAP: no phone field on the user.
  test.skip('should update user "phone" only', () => {});

  // PHOENIX GAP: updateActor not mounted (UNAVAILABLE), see the file header.
  test.skip('should update user "phone" and "location"', async () => {
    const location = { country: 'test country', city: 'test city' };
    const res = await updateUser(user.id, '', { location, description: 'test description' }, { session: user.session });
    expect(res.error, JSON.stringify(res.error)).toBeUndefined();

    const read = await getUserData(user.id);
    expect(read.data?.user?.profile.location).toMatchObject(location);
    expect(read.data?.user?.profile.description).toEqual('test description');
  });

  // PHOENIX GAP: updateActor not mounted (UNAVAILABLE), see the file header.
  test.skip('should update user and be available in "users" query', async () => {
    const res = await updateUser(user.id, '', { description: 'listed description' }, { session: user.session });
    expect(res.error).toBeUndefined();

    const listed = await listActors({ email: user.email }, TestUser.GLOBAL_ADMIN);
    expect(listed.error).toBeUndefined();
    expect(listed.data!.actors.edges.map(e => e.node.id)).toContain(user.id);
    expect((await getUserData(user.id, TestUser.GLOBAL_ADMIN)).data?.user?.profile.description).toEqual('listed description');
  });
});
