 
import { execute, readTemplates, TemplateKind, TestUser, updateTemplate as updatePhoenixTemplate, type GraphqlActor } from '@alkemio/tests-lib';
import { whiteboardTemplateValuesEmpty } from './whiteboard-values-empty';

/**
 * Legacy whiteboard-template operations on Phoenix (innovation-pack imports them). A whiteboard template is a
 * DOCUMENT template in the space's library (scope = the legacy templatesSetId = the space id) that holds one
 * EXCALIDRAW document. It is made with `createTemplate(kind: DOCUMENT, init: { document: { docType: EXCALIDRAW } })`
 * (served on develop 3f4861a, re-checked 2026-12-14; phoenix schema/templates.graphql TemplateDocumentInitInput). The
 * lib's generated `TemplateInitInput` does not know the `document` member yet, so the document lives here.
 */
const CREATE_WHITEBOARD_TEMPLATE = `mutation CreateWhiteboardTemplate($scope: UUID!, $about: UpdateAboutInput) {
  createTemplate(scope: $scope, kind: DOCUMENT, about: $about, init: { document: { docType: EXCALIDRAW } }) {
    node { id ... on Template { kind about { displayName description } documents { id docType } } }
  }
}`;

export const getWhiteboardTemplatesCountByTemplateSetId = async (templateSetId: string, userRole: GraphqlActor = TestUser.GLOBAL_ADMIN) => {
  const res = await readTemplates(templateSetId, userRole, TemplateKind.Document);
  if (res.error) return { data: undefined, error: res.error };
  return { data: { lookup: { templatesSet: { whiteboardTemplatesCount: res.data!.templates.length } } } as any, error: undefined };
};

export const getWhiteboardTemplatesCount = async (templateSetId: string) =>
  (await getWhiteboardTemplatesCountByTemplateSetId(templateSetId)).data?.lookup?.templatesSet?.whiteboardTemplatesCount ?? '';

export const createWhiteboardTemplate = async (
  templatesSetId: string,
   
  _content: string = whiteboardTemplateValuesEmpty,
  userRole: GraphqlActor = TestUser.GLOBAL_ADMIN
) => {
  const res = await execute<any, any>(
    CREATE_WHITEBOARD_TEMPLATE as any,
    {
      scope: templatesSetId,
      about: { displayName: 'Default WHITEBOARD template title', description: 'Default whiteboard template to default innovation pack' },
    },
    userRole
  );
  if (res.error) return { data: undefined, error: res.error };
  const node = res.data!.createTemplate.node as any;
  return { data: { createTemplate: { ...node, type: node.kind } } as any, error: undefined };
};

export const updateTemplate = async (
  templateId: string,
  displayName = 'Default post template title - Update',
  description = 'Default post template info description - Update',
  userRole: GraphqlActor = TestUser.GLOBAL_ADMIN
) => updatePhoenixTemplate(templateId, { about: { displayName, description } }, userRole);
