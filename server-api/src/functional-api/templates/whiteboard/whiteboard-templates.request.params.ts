 
import { createTemplate, readTemplates, TemplateKind, TestUser, updateTemplate as updatePhoenixTemplate, type GraphqlActor } from '@alkemio/tests-lib';
import { whiteboardTemplateValuesEmpty } from './whiteboard-values-empty';

/**
 * Legacy whiteboard-template operations on Phoenix (innovation-pack imports them). A whiteboard template is a
 * DOCUMENT template in the space's library (scope = the legacy templatesSetId = the space id).
 * PHOENIX GAP: `createTemplate(kind: DOCUMENT)` answers UNAVAILABLE ("this template kind needs a structural body").
 */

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
  const res = await createTemplate(
    {
      scope: templatesSetId,
      kind: TemplateKind.Document,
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
