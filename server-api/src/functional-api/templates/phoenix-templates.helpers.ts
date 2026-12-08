 
import { createTemplate, execute, TemplateKind, type GraphqlActor, type GraphqlResult } from '@alkemio/tests-lib';

/**
 * Phoenix facts for the templates area (local stack, probed 2026-12-03):
 * - templates live directly under the top-level space (`createTemplate(scope: spaceId)`); a subspace scope answers
 *   VALIDATION. The legacy `templatesSetId` is the space id (legacy scenario `templateSetId`).
 * - only GUIDELINES, CLASSIFICATION and RESPONSE_DEFAULT can be created through the API; POST / SPACE / DOCUMENT answer
 *   UNAVAILABLE (core log: "createTemplate transaction: this template kind needs a structural body: unavailable",
 *   phoenix internal/app/template_write.go validateTemplateInit).
 * - there is no deleteTemplate (VALIDATION: `Cannot query field "deleteTemplate" on type "Mutation"`), no
 *   save-as-template / capture (createTemplateFromSpace, createTemplateFromContentSpace, updateTemplateFromSpace), no
 *   adminRepairTemplateFiles and no innovation-pack creation.
 * - a display name must be 3–128 characters (VALIDATION otherwise).
 * - the template create rule is one for every kind (FC-D22): UPDATE on the source + CREATE on the destination.
 */

/** The marker for template kinds the API cannot create. */
export const STRUCTURAL_BODY_GAP =
  'PHOENIX GAP: createTemplate of kind POST / SPACE / DOCUMENT answers UNAVAILABLE ("this template kind needs a structural body"), and there is no save-as-template capture mutation';

/** The answer the legacy-named helpers give for an operation Phoenix does not serve. */
export const phoenixGap = (what: string): GraphqlResult<any> =>
  ({
    data: undefined,
    error: { status: 0, errors: [{ message: `PHOENIX GAP: ${what} is not served`, code: 'UNAVAILABLE', path: [what] }] },
  }) as any;

/** A GUIDELINES template in a space's library: the one free-text kind Phoenix lets the API create. */
export const createGuidelinesTemplate = (scope: string, displayName: string, actor: GraphqlActor, text = 'Template text') =>
  createTemplate({ scope, kind: TemplateKind.Guidelines, about: { displayName }, init: { section: { value: JSON.stringify(text) } } }, actor);

const TEMPLATE_BY_ID = `query TemplateById($id: UUID!) {
  node(id: $id) {
    id
    entityType
    ... on Template {
      handle
      kind
      tags
      settings
      ready
      about { displayName tagline description }
      can { privileges read update delete use }
    }
  }
}`;

/** A template read by id as `actor` (null when hidden or missing). */
export const readTemplateById = (id: string, actor: GraphqlActor) => execute<any, any>(TEMPLATE_BY_ID as any, { id }, actor);
