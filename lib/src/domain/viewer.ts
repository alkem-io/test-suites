import { execute } from '../client/graphql';
import type { GraphqlActor } from '../client/actor';
import {
  PlatformConfigDocument,
  ViewerDocument,
  ViewerHostedDocument,
  ViewerPendingMembershipsDocument,
  ViewerRecentSpacesDocument,
  ViewerUnreadDocument,
} from '../generated/graphql';

/** The signed-in viewer: actor, session, platform roles and privileges, own account with plans and entitlements. */
export const readViewer = (actor: GraphqlActor) => execute(ViewerDocument, {}, actor);

/** Own and organization-addressed invitations the viewer may act on, and own open applications. */
export const readPendingMemberships = (actor: GraphqlActor) =>
  execute(ViewerPendingMembershipsDocument, {}, actor);

export const readUnreadCounts = (actor: GraphqlActor) => execute(ViewerUnreadDocument, {}, actor);

export const readRecentSpaces = (actor: GraphqlActor, first = 5) =>
  execute(ViewerRecentSpacesDocument, { first }, actor);

/** The boot configuration (anonymous-readable). */
export const readPlatformConfig = (actor: GraphqlActor = 'anonymous') =>
  execute(PlatformConfigDocument, {}, actor);

/** What the viewer's own account hosts (spaces, packs, agents). */
export const readViewerHosted = (actor: GraphqlActor) => execute(ViewerHostedDocument, {}, actor);
