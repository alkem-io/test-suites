 
import { createTemplate, readTemplates, TemplateKind, TestUser, updateTemplate, type GraphqlActor } from '@alkemio/tests-lib';

/**
 * Legacy post-template operations on Phoenix. A legacy POST template (a contribution's default description) is a
 * Phoenix RESPONSE_DEFAULT template (phoenix specs/000-domain-model/templates.md:29 "CALLOUT→POST,
 * POST→RESPONSE_DEFAULT"): a text section on the template, in the space's library (scope = the legacy
 * templatesSetId = the space id). The section text is not readable through the API (Template has no section field).
 */

export const createPostTemplate = async (
  templatesSetID: string,
  defaultDescription = 'Default post template description',
  displayName = 'Default post template title',
  description = 'Default post template info description',
  userRole: GraphqlActor = TestUser.GLOBAL_ADMIN
) => {
  const res = await createTemplate(
    {
      scope: templatesSetID,
      kind: TemplateKind.ResponseDefault,
      about: { displayName, description },
      init: { section: { value: JSON.stringify(defaultDescription) } },
    },
    userRole
  );
  if (res.error) return { data: undefined, error: res.error };
  const node = res.data!.createTemplate.node as any;
  return { data: { createTemplate: { ...node, type: node.kind, nameID: node.handle } } as any, error: undefined };
};

export const updatePostTemplate = async (
  ID: string,
  displayName: string,
  description: string,
  postDefaultDescription: string,
  userRole: GraphqlActor = TestUser.GLOBAL_ADMIN
) =>
  updateTemplate(
    ID,
    { about: { displayName, description }, init: { section: { value: JSON.stringify(postDefaultDescription) } } },
    userRole
  );

export const getPostTemplatesCountForSpace = async (spaceId: string) =>
  ((await readTemplates(spaceId, TestUser.GLOBAL_ADMIN, TemplateKind.ResponseDefault)).data?.templates ?? []).length;
