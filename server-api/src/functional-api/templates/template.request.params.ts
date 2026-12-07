 
import { execute, TestUser, updateTemplate, type GraphqlActor } from '@alkemio/tests-lib';
import { readTemplateById } from './phoenix-templates.helpers';

/**
 * Legacy template operations on Phoenix (other areas import these names). `GetTemplateById` reads the template
 * through `node(id)` and answers in the legacy `lookup.template` shape (`profile` = the template's About);
 * `deleteTemplate` answers in the legacy shape (`deleteTemplate.id` = Phoenix's `deletedId`).
 */

export const GetTemplateById = async (templateId: string, role: GraphqlActor = TestUser.GLOBAL_ADMIN) => {
  const res = await readTemplateById(templateId, role);
  if (res.error) return { data: undefined, error: res.error };
  const node = (res.data as any)?.node;
  const template =
    node && node.entityType === 'template'
      ? { ...node, type: node.kind, profile: { displayName: node.about?.displayName, description: node.about?.description } }
      : null;
  return { data: { lookup: { template } } as any, error: undefined };
};

export const updateWhiteboardTemplate = async (
  ID: string,
  _defaultDescription = 'Default post template description - Update',
  displayName = 'Default post template title - Update',
  description = 'Default post template info description - Update',
  userRole: GraphqlActor = TestUser.GLOBAL_ADMIN
) => updateTemplate(ID, { about: { displayName, description } }, userRole);

const DELETE_TEMPLATE = 'mutation DeleteTemplate($id: UUID!) { deleteTemplate(id: $id) { deletedId } }';

/** Deletes a template (Phoenix `deleteTemplate(id): DeleteResult`, phoenix schema/templates.graphql). */
export const deleteTemplate = async (templateId: string, userRole: GraphqlActor = TestUser.GLOBAL_ADMIN) => {
  const res = await execute<any, any>(DELETE_TEMPLATE as any, { id: templateId }, userRole);
  if (res.error) return { data: undefined, error: res.error };
  return { data: { deleteTemplate: { id: (res.data as any).deleteTemplate.deletedId } } as any, error: undefined };
};
