import { execute } from '../client/graphql';
import type { GraphqlActor } from '../client/actor';

/**
 * Space templates made from an existing space ("Save as template").
 *
 * Phoenix: `createTemplate(scope, kind: SPACE, source, recursive)` (phoenix
 * internal/adapter/graphql/schema/templates.graphql), which client-web sends from its Save-as-template dialog.
 * The lib's generated `createTemplate` document has no `source` argument; this one is a plain document, so the
 * file needs no `pnpm codegen` run.
 */
const SAVE_SPACE_AS_TEMPLATE = `mutation SaveSpaceAsTemplate($scope: UUID!, $source: UUID!, $about: UpdateAboutInput) {
  createTemplate(scope: $scope, kind: SPACE, source: $source, recursive: true, about: $about) {
    node { id }
    omissions { path code }
  }
}`;

export type SaveSpaceAsTemplateData = {
  createTemplate: { node: { id: string }; omissions: { path: string; code: string }[] };
};

/** Saves the space `source` (with its subtree) as a SPACE template named `displayName` into `scope`'s templates. */
export const saveSpaceAsTemplate = (scope: string, source: string, displayName: string, actor: GraphqlActor) =>
  execute<SaveSpaceAsTemplateData, { scope: string; source: string; about: { displayName: string } }>(
    SAVE_SPACE_AS_TEMPLATE,
    { scope, source, about: { displayName } },
    actor,
  );
