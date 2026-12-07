import { execute } from '../client/graphql';
import type { GraphqlActor } from '../client/actor';
import {
  ActorDocument,
  ActorsDocument,
  DeleteLinkDocument,
  SendContactMessageDocument,
  SetLabelsDocument,
  SetSettingsDocument,
  UpdateActorDocument,
  UpsertLinkDocument,
  type ActorFilter,
  type SetLabelsInput,
  type UpdateActorMutationVariables,
  type UpsertLinkMutationVariables,
} from '../generated/graphql';

/**
 * Actors: users, organizations and agents (VCs). Phoenix creates a user only from a Kratos registration
 * (identity/kratos.ts) and serves no createOrganization / createVirtualContributor / delete mutations yet.
 */

/** A user, organization or agent by id, with the reader's `can`. PII (email) is null without READ_USER_PII. */
export const readActor = (id: string, actor: GraphqlActor) => execute(ActorDocument, { id }, actor);

/** The actor directory; admin listings filter by email, verification, platform role. */
export const listActors = (filter: ActorFilter, actor: GraphqlActor, first = 100, after?: string) =>
  execute(ActorsDocument, { filter, first, after }, actor);

/** Updates About, handle (rename), tags, and kind-specific `fields` (e.g. `{ firstName, lastName }`). */
export const updateActor = (
  id: string,
  changes: Omit<UpdateActorMutationVariables, 'id'>,
  actor: GraphqlActor,
) => execute(UpdateActorDocument, { id, ...changes }, actor);

/** One setting at a time (namespace.name = value); the rest keep their values. */
export const setSetting = (id: string, namespace: string, name: string, value: unknown, actor: GraphqlActor) =>
  execute(SetSettingsDocument, { id, namespace, name, value }, actor);

export const setLabels = (input: SetLabelsInput, actor: GraphqlActor) => execute(SetLabelsDocument, { input }, actor);

export const upsertLink = (variables: UpsertLinkMutationVariables, actor: GraphqlActor) =>
  execute(UpsertLinkDocument, variables, actor);

export const deleteLink = (id: string, actor: GraphqlActor) => execute(DeleteLinkDocument, { id }, actor);

/** Sends a contact message to `recipient` (a user or an organization), optionally on behalf of an organization. */
export const sendContactMessage = (
  recipient: string,
  message: string,
  actor: GraphqlActor,
  onBehalfOf?: string,
) => execute(SendContactMessageDocument, { actor: recipient, message, onBehalfOf }, actor);
