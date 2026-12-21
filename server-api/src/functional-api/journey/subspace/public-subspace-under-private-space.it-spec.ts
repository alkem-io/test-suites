/**
 * A public subspace under a private top-level space is invisible to anyone outside the private space (JRN-30,
 * server#5311): "A Subspace under a private top-level Space is invisible to them, even when the Subspace itself is
 * public." Its own audience does not open it; the lock comes from the parent.
 *
 * Decision table, reader x what is read. Readers: a visitor who is not signed in, a signed-in user who is a member of
 * nothing here, and — the positive control of every refusal — a member of the private parent only. Read: the private
 * space, the public subspace, the public sub-subspace under it, the subspace's post list, one of its posts by id, and
 * the subspace's URL (what a direct link resolves to): not found, and not told apart from a subspace that is not there.
 *
 * The spaces and both users are created here.
 */
import { PhoenixErrorCode, readPost, readSpacePosts, resolveUrl, TestUser, TestUserManager, type GraphqlActor } from '@alkemio/tests-lib';
import { plainUser, type Person } from '../../_support/platform-users';
import { newSpace, placementOf, seat, type SpaceRef } from '../conversion/move.support';

const ADMIN = TestUser.GLOBAL_ADMIN;

let privateSpace: SpaceRef;
let subspace: SpaceRef;
let subSubspace: SpaceRef;
let nonMember: Person;
let parentMember: Person;
let postId = '';
let subspaceUrl = '';

beforeAll(async () => {
  privateSpace = await newSpace({ account: (await TestUserManager.user(ADMIN)).accountId }, 'RESTRICTED');
  subspace = await newSpace({ parent: privateSpace.id }, 'PUBLIC');
  subSubspace = await newSpace({ parent: subspace.id }, 'PUBLIC');
  [nonMember, parentMember] = await Promise.all([plainUser('pubsub-outsider'), plainUser('pubsub-parent-member')]);
  await seat(parentMember, [privateSpace]);

  // The subspace is created with its default posts; one of them is the post read by id.
  const posts = await readSpacePosts({ space: subspace.id }, ADMIN);
  expect(posts.error, JSON.stringify(posts.error)).toBeUndefined();
  postId = posts.data!.spacePosts.edges[0].node.id;
  subspaceUrl = (await placementOf(subspace.id))!.url;
}, 300_000);

describe('A public subspace under a private space', () => {
  test('the subspace and the sub-subspace are public by their own setting', async () => {
    expect((await placementOf(privateSpace.id))!.audience).toBe('RESTRICTED');
    expect((await placementOf(subspace.id))!.audience).toBe('PUBLIC');
    expect((await placementOf(subSubspace.id))!.audience).toBe('PUBLIC');
  });

  // Positive control: without it, "not found" below could mean the fixture is unreadable for everybody.
  test('a member of the private parent, who is no member of the subspace, reads all of it', async () => {
    const actor = parentMember.actor;

    expect((await placementOf(subspace.id, actor))?.can.read).toBe(true);
    expect((await placementOf(subSubspace.id, actor))?.can.read).toBe(true);
    const posts = await readSpacePosts({ space: subspace.id }, actor);
    expect(posts.error, JSON.stringify(posts.error)).toBeUndefined();
    expect(posts.data!.spacePosts.edges.map(e => e.node.id)).toContain(postId);
    expect((await readPost(postId, actor)).data?.post?.id).toBe(postId);
    expect((await resolveUrl(subspaceUrl, actor)).data?.resolve).toMatchObject({ state: 'OK', node: { id: subspace.id } });
  });

  describe.each([
    { reader: 'a visitor who is not signed in', actor: (): GraphqlActor => 'anonymous' },
    { reader: 'a signed-in user who is a member of nothing here', actor: (): GraphqlActor => nonMember.actor },
  ])('$reader', ({ actor }) => {
    // JRN-30, first half: the About of a top-level space is readable, its content is not.
    test('is given the name of the private space and no right to read it', async () => {
      const seen = await placementOf(privateSpace.id, actor());

      expect(seen?.about?.displayName).toBe(privateSpace.displayName);
      expect(seen?.can.read).toBe(false);
    });

    test('does not find the public subspace or the public sub-subspace', async () => {
      expect(await placementOf(subspace.id, actor())).toBeNull();
      expect(await placementOf(subSubspace.id, actor())).toBeNull();
    });

    test('is refused the post list of the subspace and does not find a post by its id', async () => {
      const posts = await readSpacePosts({ space: subspace.id }, actor());
      expect(posts.error?.errors?.[0]?.code).toBe(PhoenixErrorCode.FORBIDDEN);
      expect(posts.data).toBeUndefined();

      const post = await readPost(postId, actor());
      expect(post.error, JSON.stringify(post.error)).toBeUndefined();
      expect(post.data!.post).toBeNull();
    });

    // A direct link to the subspace answers exactly what a link to a subspace that does not exist answers, so the
    // link does not even tell an outsider that the subspace is there. The private space's own link says "no access".
    test('a direct link to the subspace is not found, the same as a link to a subspace that does not exist', async () => {
      const link = async (url: string) => {
        const res = await resolveUrl(url, actor());
        expect(res.error, JSON.stringify(res.error)).toBeUndefined();
        return res.data!.resolve;
      };

      // Every field of the answer, not a selection: none of them may carry the subspace.
      const real = await link(subspaceUrl);
      expect(real).toMatchObject({ state: 'NOT_FOUND', node: null, closestReadable: null, remainder: [], ancestors: [] });
      expect(JSON.stringify(real)).not.toContain(subspace.id);
      expect(JSON.stringify(real)).not.toContain(subspace.handle);
      expect(await link(subspaceUrl.replace(subspace.handle, `${subspace.handle}x`))).toEqual(real);
      expect(await link(`/${privateSpace.handle}`)).toMatchObject({ state: 'FORBIDDEN', node: { id: privateSpace.id } });
    });
  });
});
