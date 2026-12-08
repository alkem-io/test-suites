import { GetTemplateById } from '@functional-api/templates/template.request.params';
import { createWhiteboardTemplate, getWhiteboardTemplatesCount } from './whiteboard-templates.request.params';
import { deleteTemplate } from '../template.request.params';
import { OrganizationWithSpaceModel, TestScenarioFactory } from '@alkemio/tests-lib/legacy/scenario';

/**
 * A whiteboard template is a DOCUMENT template in the space's library (scope = the space). Rules: templates knowledge
 * TPL-04 (a library counts its templates per kind), TPL-08 (delete), TPL-11 (a whiteboard template starts empty unless
 * copied from a whiteboard).
 *
 * PHOENIX GAP (seen 2026-12-08 on develop 78226a9): a DOCUMENT template cannot be made in any way the API offers.
 * - authored: `createTemplate(scope: <space>, kind: DOCUMENT, about: { displayName })` answers UNAVAILABLE, with or
 *   without `init: { section }` (core: "this template kind needs a structural body", internal/app/template_write.go
 *   validateTemplateInit; the document member of `TemplateInitInput` the contract names is not in the schema —
 *   phoenix specs/000-domain-model/templates.md §9 last paragraph);
 * - captured: `createTemplate(…, kind: DOCUMENT, source: <a whiteboard document, or its post>)` answers UNAVAILABLE
 *   (internal/app/template_capture.go: "createTemplate from a document source is not built yet (WP-W5)"). Only
 *   SPACE and POST sources are captured.
 * With no whiteboard template to delete, the Delete case stays skipped too (deleteTemplate itself is served and is
 * proven on the other kinds: post-templates 'Delete Post template', space-templates 'Delete subspace template').
 * A whiteboard POST saved as a template is a POST template (legacy callout template), not this kind.
 */
let templateId = '';
let baseScenario: OrganizationWithSpaceModel;

describe('WHITEBOARD templates - CRUD', () => {
  beforeAll(async () => {
    baseScenario = await TestScenarioFactory.createBaseScenario({ name: 'templates-whiteboard', space: {} });
  });

  // PHOENIX GAP: createTemplate(kind: DOCUMENT) answers UNAVAILABLE, authored or captured (header).
  test.skip('Create Whiteboard template', async () => {
    const countBefore = await getWhiteboardTemplatesCount(baseScenario.space.templateSetId);
    const resCreateTemplate = await createWhiteboardTemplate(baseScenario.space.templateSetId);
    const whiteboardData = resCreateTemplate?.data?.createTemplate;
    templateId = whiteboardData?.id ?? '';
    const countAfter = await getWhiteboardTemplatesCount(baseScenario.space.templateSetId);
    const templateData = (await GetTemplateById(templateId)).data?.lookup.template;
    expect(countAfter).toEqual((countBefore as number) + 1);
    expect(whiteboardData).toEqual(expect.objectContaining({ id: templateData?.id, type: templateData?.type }));
  });

  // PHOENIX GAP: no whiteboard template can be created (header), so there is none to delete.
  test.skip('Delete Whiteboard template', async () => {
    const created = await createWhiteboardTemplate(baseScenario.space.templateSetId);
    templateId = created?.data?.createTemplate.id ?? '';
    const countBefore = await getWhiteboardTemplatesCount(baseScenario.space.templateSetId);
    const remove = await deleteTemplate(templateId);
    const countAfter = await getWhiteboardTemplatesCount(baseScenario.space.templateSetId);
    expect(countAfter).toEqual((countBefore as number) - 1);
    expect((remove as any)?.data?.deleteTemplate.id).toEqual(templateId);
  });
});
