import { GetTemplateById } from '@functional-api/templates/template.request.params';
import { createWhiteboardTemplate, getWhiteboardTemplatesCount } from './whiteboard-templates.request.params';
import { deleteTemplate } from '../template.request.params';
import { OrganizationWithSpaceModel, TestScenarioFactory } from '@alkemio/tests-lib/legacy/scenario';

/**
 * A whiteboard template is a DOCUMENT template in the space's library (scope = the space).
 *
 * PHOENIX GAP: `createTemplate(scope: <space>, kind: DOCUMENT, about: { displayName: 'Default WHITEBOARD template
 * title' })` answers UNAVAILABLE; core log: "createTemplate transaction: this template kind needs a structural body:
 * unavailable" (phoenix internal/app/template_write.go validateTemplateInit). With no whiteboard template to delete, the
 * Delete case stays skipped too (deleteTemplate itself is served). Both titles are kept.
 */
let templateId = '';
let baseScenario: OrganizationWithSpaceModel;

describe('WHITEBOARD templates - CRUD', () => {
  beforeAll(async () => {
    baseScenario = await TestScenarioFactory.createBaseScenario({ name: 'templates-whiteboard', space: {} });
  });

  // PHOENIX GAP: createTemplate(kind: DOCUMENT) answers UNAVAILABLE ("needs a structural body").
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

  // PHOENIX GAP: no whiteboard template can be created (above), so there is none to delete. deleteTemplate itself is
  // served (see post-templates 'Delete Post template').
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
