import { GetTemplateById } from '@functional-api/templates/template.request.params';
import { createWhiteboardTemplate, getWhiteboardTemplatesCount } from './whiteboard-templates.request.params';
import { deleteTemplate } from '../template.request.params';
import { OrganizationWithSpaceModel, TestScenarioFactory } from '@alkemio/tests-lib/legacy/scenario';

/**
 * A whiteboard template is a DOCUMENT template in the space's library (scope = the space). Rules: templates knowledge
 * TPL-04 (a library counts its templates per kind), TPL-08 (delete), TPL-11 (a whiteboard template starts empty unless
 * copied from a whiteboard).
 *
 * Was a PHOENIX GAP on 2026-12-08 (develop 78226a9: `createTemplate(kind: DOCUMENT)` answered UNAVAILABLE, authored
 * or captured). Re-checked 2026-12-14 on develop 3f4861a: an authored DOCUMENT template is made with
 * `init: { document: { docType: EXCALIDRAW } }` (phoenix schema/templates.graphql TemplateDocumentInitInput,
 * internal/app/template_write.go validateTemplateInit), and it holds one whiteboard of its own.
 * A whiteboard POST saved as a template is a POST template (legacy callout template), not this kind.
 */
let templateId = '';
let baseScenario: OrganizationWithSpaceModel;

describe('WHITEBOARD templates - CRUD', () => {
  beforeAll(async () => {
    baseScenario = await TestScenarioFactory.createBaseScenario({ name: 'templates-whiteboard', space: {} });
  });

  // As legacy: each case removes the template it made (the library is the scenario's own space).
  afterEach(async () => {
    if (templateId) await deleteTemplate(templateId);
    templateId = '';
  });

  test('Create Whiteboard template', async () => {
    // Arrange
    const countBefore = await getWhiteboardTemplatesCount(baseScenario.space.templateSetId);
    expect(countBefore).toEqual(expect.any(Number));

    // Act
    const resCreateTemplate = await createWhiteboardTemplate(baseScenario.space.templateSetId);
    expect(resCreateTemplate.error, JSON.stringify(resCreateTemplate.error)).toBeUndefined();
    const whiteboardData = resCreateTemplate.data.createTemplate;
    templateId = whiteboardData.id;
    const countAfter = await getWhiteboardTemplatesCount(baseScenario.space.templateSetId);
    const templateData = (await GetTemplateById(templateId)).data?.lookup.template;

    // Assert (TPL-04, TPL-11): the library counts one more whiteboard template; it reads back as created, as a
    // DOCUMENT template that holds one whiteboard.
    expect(countAfter).toEqual((countBefore as number) + 1);
    expect(templateData).toMatchObject({
      id: templateId,
      type: 'DOCUMENT',
      profile: { displayName: 'Default WHITEBOARD template title', description: 'Default whiteboard template to default innovation pack' },
    });
    expect(whiteboardData).toEqual(expect.objectContaining({ id: templateData.id, type: templateData.type }));
    expect(whiteboardData.documents.map((document: { docType: string }) => document.docType)).toEqual(['EXCALIDRAW']);
  });

  test('Delete Whiteboard template', async () => {
    // Arrange
    const created = await createWhiteboardTemplate(baseScenario.space.templateSetId);
    expect(created.error, JSON.stringify(created.error)).toBeUndefined();
    const createdId: string = created.data.createTemplate.id;
    templateId = createdId;
    const countBefore = await getWhiteboardTemplatesCount(baseScenario.space.templateSetId);
    expect(countBefore).toEqual(expect.any(Number));
    expect((await GetTemplateById(createdId)).data?.lookup.template?.id).toEqual(createdId);

    // Act
    const remove = await deleteTemplate(createdId);
    templateId = '';
    const countAfter = await getWhiteboardTemplatesCount(baseScenario.space.templateSetId);

    // Assert (TPL-08): the answer names the template, the library counts one less and the template no longer reads.
    expect(remove.error, JSON.stringify(remove.error)).toBeUndefined();
    expect(remove.data.deleteTemplate.id).toEqual(createdId);
    expect(countAfter).toEqual((countBefore as number) - 1);
    expect((await GetTemplateById(createdId)).data?.lookup.template).toBeNull();
  });
});
