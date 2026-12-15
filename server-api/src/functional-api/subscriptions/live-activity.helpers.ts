import {
  createPost,
  PostKind,
  TestUserManager,
  UniqueIDGenerator,
  unwrap,
  type GraphqlActor,
  type ScenarioSpace,
  type TestUser,
} from '@alkemio/tests-lib';
import { openLive, type LiveSocket } from '../callout/form/live-updates.support';
import { createSubspaceOrFail } from '../journey/subspace/subspace.request.params';

/**
 * Live subspace creation on Phoenix. Legacy pushed the new subspace on `subspaceCreated(spaceID)`. Phoenix has no
 * such field; a new subspace is an activity of its parent (`subspace-created`, server-go migrations/0001 registry row
 * `activity/subspace.created.v1`) and an open page follows `activityCreated(scope, types)` (server-go
 * internal/adapter/graphql/schema/subscription.graphql). Each push is the newest activity of the scope read as the
 * subscriber (resolver/subscription.go `ActivityCreated`: "the feed is re-read, not the row"), so two creations that
 * land together can arrive as one push; the cases therefore wait for each push before they create the next subspace.
 */
const ACTIVITY_CREATED = `subscription ActivityCreated($scope: UUID!, $types: [String!]) {
  activityCreated(scope: $scope, types: $types) {
    id
    type
    actor { id }
    space { id }
    subject { id ... on Space { about { displayName } } }
  }
}`;

const SUBSPACE_CREATED = 'subspace-created';
const uniqueId = UniqueIDGenerator.getID();

type Created = { id: string; displayName: string; creator: TestUser };

/**
 * Proves the rule under `parent`: every subscriber of the parent receives each subspace created under it, once, in
 * order, naming the subspace, the parent and who created it. `parent.posts[0]` is a collection used to warm up.
 */
export const provesLiveSubspaceCreation = async (
  parent: ScenarioSpace,
  subscribers: GraphqlActor[],
  creators: [TestUser, TestUser],
  tag: string
) => {
  // The filtered subscription is registered before the unfiltered one on each socket, so once the unfiltered one
  // delivers, the filtered one is listening too.
  const subscriptions = [
    { name: 'subspaces', query: ACTIVITY_CREATED, variables: { scope: parent.id, types: [SUBSPACE_CREATED] } },
    { name: 'any', query: ACTIVITY_CREATED, variables: { scope: parent.id } },
  ];
  const sockets: LiveSocket[] = [];
  try {
    for (const subscriber of subscribers) sockets.push(await openLive(subscriber, subscriptions));

    // Every socket is listening: a warm-up contribution (an activity of another type) reaches each of them.
    let warmUps = 0;
    await expect
      .poll(
        async () => {
          if (sockets.every(s => s.received('any').length > 0)) return true;
          unwrap(
            await createPost(
              { parent: parent.posts[0].id, displayName: `${tag}-warm-up-${uniqueId}-${++warmUps}`, publish: true },
              creators[0]
            ),
            'warm-up contribution'
          );
          return false;
        },
        { timeout: 30_000, interval: 1_000 }
      )
      .toBe(true);
    // A warm-up is not a subspace: the filtered subscription stayed silent.
    for (const socket of sockets) expect(socket.received('subspaces')).toEqual([]);

    const created: Created[] = [];
    for (const [i, creator] of creators.entries()) {
      const displayName = `${tag}-${i + 1}-display-name-${uniqueId}`;
      const id = await createSubspaceOrFail(displayName, `${tag}${i + 1}-${uniqueId}`, parent.id, creator);
      created.push({ id, displayName, creator });
      for (const socket of sockets) {
        await expect
          .poll(() => socket.received('subspaces').map(p => p.activityCreated.subject?.id), { timeout: 20_000 })
          .toEqual(created.map(c => c.id));
      }
    }

    const expected = await Promise.all(
      created.map(async c => ({
        type: SUBSPACE_CREATED,
        actor: { id: await TestUserManager.id(c.creator) },
        space: { id: parent.id },
        subject: { id: c.id, about: { displayName: c.displayName } },
      }))
    );
    for (const socket of sockets) {
      expect(socket.received('subspaces').map(p => ({ ...p.activityCreated, id: undefined }))).toEqual(
        expected.map(e => ({ ...e, id: undefined }))
      );
      expect(new Set(socket.received('subspaces').map(p => p.activityCreated.id)).size).toBe(created.length);
      expect(socket.refusals('subspaces')).toEqual([]);
    }
  } finally {
    for (const socket of sockets) socket.close();
  }
};

/** A collection of text posts: what the warm-up contributes to. */
export const WARM_UP_COLLECTION = [{ kind: PostKind.TEXT, responseKind: PostKind.TEXT }];
