import { TestUser, readSpace, type GraphqlActor } from '@alkemio/tests-lib';

/**
 * A space's About (legacy context: display name, tagline, description, who/why). Phoenix: the space node —
 * `data.node.about` and, for why/who, the `core.purpose` facet in `data.node.aboutFacets.facets`.
 */
export const getContextData = (subspaceId: string, userRole: GraphqlActor = TestUser.GLOBAL_ADMIN) =>
  readSpace(subspaceId, userRole);
