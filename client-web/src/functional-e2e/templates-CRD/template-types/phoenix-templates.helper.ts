import { readTemplates, type GraphqlActor, type GraphqlResult } from '@alkemio/tests-lib';

export type SpaceTemplate = {
  id: string;
  kind: string;
  tags: string[];
  about: { displayName: string; description: string | null };
};

/** A scope's templates (the lib's read no longer selects `Template.scope`, which Phoenix answers UNAVAILABLE). */
export const readSpaceTemplates = async (
  scope: string,
  actor: GraphqlActor
): Promise<GraphqlResult<{ templates: SpaceTemplate[] }>> =>
  (await readTemplates(scope, actor)) as unknown as GraphqlResult<{ templates: SpaceTemplate[] }>;

/**
 * CLIENT GAP: the phoenix client's Space Settings → Templates page (`CrdSpaceTemplatesTab` →
 * `useTemplatesManager`) still reads the legacy `SpaceTemplatesManager` query (`lookup.space.templatesManager`)
 * and writes the legacy `createTemplate(templatesSetId, type, calloutData, …)` / `deleteTemplate` mutations.
 * Phoenix answers the read with VALIDATION ("invalid" at line 2, `lookup`), so the page renders its empty
 * sections and no template can be listed, previewed, created, edited or deleted there. The Create Post dialog's
 * "Find Template" picker (`TemplateImportConnector`) and a Post's "Save as Template" (`useSaveAsTemplate` →
 * `useTemplateForms`) use the same legacy operations. Evidence: the browser's `SpaceTemplatesManager` request on
 * `/<space>/settings/templates` answers `{"errors":[{"message":"invalid","extensions":{"code":"VALIDATION"}}]}`.
 */
export const TEMPLATES_PAGE_CLIENT_GAP =
  'CLIENT GAP: the Templates settings page, "Find Template" and "Save as Template" still send the legacy SpaceTemplatesManager / createTemplate(templatesSetId) / deleteTemplate operations; Phoenix answers VALIDATION, so no template is listed or saved';

/** PHOENIX GAP: createTemplate of kind POST / SPACE / DOCUMENT needs a structural body (VALIDATION / UNAVAILABLE). */
export const STRUCTURAL_TEMPLATE_PHOENIX_GAP =
  'PHOENIX GAP: createTemplate of kind POST/DOCUMENT/SPACE cannot be seeded through the API (needs a structural body; answers VALIDATION "invalid")';

/** PHOENIX GAP: Phoenix's schema has no deleteTemplate mutation. */
export const DELETE_TEMPLATE_PHOENIX_GAP = 'PHOENIX GAP: Phoenix has no deleteTemplate mutation';

/** Fails loudly where a legacy seed or read-back has no Phoenix equivalent (only reached by skipped cases). */
export const phoenixGap = (what: string): never => {
  throw new Error(what);
};
