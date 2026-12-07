import { TestUser, execute, type GraphqlActor } from '@alkemio/tests-lib';

/**
 * A profile's visuals (legacy `lookup.profile(ID).visuals`). Phoenix has no profile entity: the visuals of a node
 * are `profile` facets on its About (`banner_wide`, `avatar`, `card`, …; FileRef values). `profileId` is the id of
 * the node that owns the About (a space, user, post, …). Answers `data.node.about.facets`.
 */
export const lookupProfileVisuals = (profileId: string, userRole: GraphqlActor = TestUser.GLOBAL_ADMIN) =>
  execute<
    { node: { id: string; about?: { facets: { namespace: string; name: string; value: unknown }[] } } | null },
    { id: string }
  >(
    `query LookupProfileVisuals($id: UUID!) {
      node(id: $id) {
        id
        ... on Space { about { facets(namespace: "profile") { namespace name value } } }
        ... on User { about { facets(namespace: "profile") { namespace name value } } }
      }
    }`,
    { id: profileId },
    userRole
  );
