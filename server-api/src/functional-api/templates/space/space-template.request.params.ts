 
import { applyTemplate, readTemplates, TemplateKind, TestUser, updateTemplate, type GraphqlActor } from '@alkemio/tests-lib';
import { templateDefaultInfo } from './space-template-testdata';
import { phoenixGap } from '../phoenix-templates.helpers';

/**
 * Legacy space-template operations on Phoenix (other areas import these names: callout/form, journey/).
 *
 * A space's template library is the top-level space itself (`templatesSetId` = space id). SPACE templates cannot be
 * created on Phoenix (no capture mutation; `createTemplate(kind: SPACE)` answers UNAVAILABLE "needs a structural
 * body"), so `createTemplateFromSpace` and the content-space reads answer a PHOENIX GAP error.
 * `updateCollaborationFromSpaceTemplate` is `applyTemplate(target, template, mode)` with the legacy flags mapped onto
 * Phoenix's modes (flow / add / replace / delete, phoenix internal/app/template_apply.go).
 */

const spaceTemplates = async (scope: string, actor: GraphqlActor = TestUser.GLOBAL_ADMIN) => {
  const res = await readTemplates(scope, actor, TemplateKind.Space);
  return (res.data?.templates ?? []).map((t: any) => ({ ...t, profile: { displayName: t.about?.displayName, description: t.about?.description } }));
};

export const getLifeCycleTemplateForSpaceByLifecycleTitle = async (spaceId: string, displayName: string) =>
  (await spaceTemplates(spaceId)).filter(t => t.profile.displayName === displayName);

export const getSpaceTemplatesCountForSpace = async (spaceId: string) => (await spaceTemplates(spaceId)).length;

export const getSpaceTemplatesCountByTemplateSetId = async (templateSetId: string, userRole: GraphqlActor = TestUser.GLOBAL_ADMIN) => {
  const res = await readTemplates(templateSetId, userRole, TemplateKind.Space);
  if (res.error) return { data: undefined, error: res.error };
  return { data: { lookup: { templatesSet: { spaceTemplatesCount: res.data!.templates.length } } } as any, error: undefined };
};

export const getSpaceTemplatesCount = async (templateSetId: string) =>
  (await getSpaceTemplatesCountByTemplateSetId(templateSetId)).data?.lookup?.templatesSet?.spaceTemplatesCount ?? '';

/** PHOENIX GAP: no save-as-template capture of a space. */
export const createTemplateFromSpace = async (
  _spaceId: string,
  _templatesSetId: string,
  _displayName: string,
  _userRole: GraphqlActor = TestUser.GLOBAL_ADMIN
) => phoenixGap('createTemplateFromSpace');

export const updateSpaceTemplate = async (templateId: string, profile: any = templateDefaultInfo, userRole: GraphqlActor = TestUser.GLOBAL_ADMIN) =>
  updateTemplate(templateId, { about: { displayName: profile?.displayName, description: profile?.description } }, userRole);

/** Legacy flags → applyTemplate mode: neither = flow, add = add, add+delete = replace, delete = delete. */
export const updateCollaborationFromSpaceTemplate = async (
  collaborationID: string,
  spaceTemplateID: string,
  userRole: GraphqlActor = TestUser.GLOBAL_ADMIN,
  options: { addCallouts?: boolean; deleteExistingCallouts?: boolean } = {}
) => {
  const mode = options.addCallouts ? (options.deleteExistingCallouts ? 'replace' : 'add') : options.deleteExistingCallouts ? 'delete' : 'flow';
  return applyTemplate(collaborationID, spaceTemplateID, mode, userRole);
};

// --- Sidebar widget round-trip ---

export type FlowStateSidebar = {
  id: string;
  displayName: string;
  sortOrder: number;
  settings: { sidebar: any[] };
};

/**
 * PHOENIX GAP (in this legacy shape): a stage's settings are written by `upsertStage(owner, { id, name, settings })`,
 * which needs the owner space and the stage name the legacy signature does not carry. Use `upsertStage` directly.
 */
export const updateInnovationFlowStateSidebar = async (
  _innovationFlowStateID: string,
  _sidebar: any[],
  _userRole: GraphqlActor = TestUser.GLOBAL_ADMIN
) => phoenixGap('updateInnovationFlowState(sidebar)');

/** PHOENIX GAP: a SPACE template has no content space to read (SPACE templates cannot be created). */
export const getTemplateContentSpaceFlowStates = async (_templateId: string, _userRole: GraphqlActor = TestUser.GLOBAL_ADMIN) =>
  phoenixGap('template.contentSpace');
