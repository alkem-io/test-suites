/**
 * Innovation flow helpers over Phoenix. A legacy innovation flow is the space's ordered STAGES: the flow, the
 * collaboration and the space are one id in Phoenix, so every `innovationFlowId` / `collaborationID` argument below
 * is the SPACE id. States are stages (`upsertStage`, `deleteStage`, `reorderStages`, `setCurrentStage`); a stage has
 * `name` (legacy displayName), `description`, `sortOrder` and a `settings` JSON. The writes answer only the owner
 * node; read the space back (`getInnovationFlowStatesWithIds`) to see the stages — `data.node.stages`,
 * `data.node.currentStage`, `data.node.stagePolicy`.
 */
import {
  TestUser,
  deleteStage,
  readSpace,
  reorderStages,
  setCurrentStage,
  upsertStage,
  type GraphqlActor,
} from '@alkemio/tests-lib';

export type FlowStateWithSettings = {
  id: string;
  name: string;
  description?: string | null;
  sortOrder: number;
  settings?: Record<string, unknown> | null;
};

/** The space with its stages (`data.node.stages`) and current stage. */
export const getInnovationFlowStatesWithIds = (spaceId: string, userRole: GraphqlActor = TestUser.GLOBAL_ADMIN) =>
  readSpace(spaceId, userRole);

/**
 * Updates one stage. CHANGED signature: Phoenix's `upsertStage` needs the owning space and always the name, so
 * this takes the space id first and the name is required. `settings` is merged by key into the stage's settings.
 */
export const updateInnovationFlowState = (
  spaceId: string,
  stateID: string,
  displayName: string,
  description?: string,
  settings?: Record<string, unknown>,
  userRole: GraphqlActor = TestUser.GLOBAL_ADMIN
) =>
  upsertStage(
    spaceId,
    {
      id: stateID,
      name: displayName,
      ...(description !== undefined && { description }),
      ...(settings !== undefined && { settings }),
    },
    userRole
  );

/** Sets the space's current stage (`data.setCurrentStage.currentStage`). */
export const updateInnovationFlowCurrentState = (
  innovationFlowId: string,
  currentStateID: string,
  userRole: GraphqlActor = TestUser.GLOBAL_ADMIN
) => setCurrentStage(innovationFlowId, currentStateID, userRole);

/** Reorders the space's stages to the given id order (every stage, each once). */
export const updateInnovationFlowStatesSortOrder = (
  innovationFlowID: string,
  stateIDs: string[],
  userRole: GraphqlActor = TestUser.GLOBAL_ADMIN
) => reorderStages(innovationFlowID, stateIDs, userRole);

/** Deletes one stage; its posts reflow to the first remaining stage. */
export const deleteStateOnInnovationFlow = (
  _innovationFlowID: string,
  stateID: string,
  userRole: GraphqlActor = TestUser.GLOBAL_ADMIN
) => deleteStage(stateID, userRole);

/** Appends a stage to the space's flow. */
export const createStateOnInnovationFlow = (
  innovationFlowID: string,
  displayName: string,
  userRole: GraphqlActor = TestUser.GLOBAL_ADMIN
) => upsertStage(innovationFlowID, { name: displayName }, userRole);

/** The space's stages (the collaboration is the space). */
export const getFlowStatesByCollaboration = (collaborationID: string, userRole: GraphqlActor = TestUser.GLOBAL_ADMIN) =>
  readSpace(collaborationID, userRole);

/** The stages of a space in their order, or throws with the server's error. */
export const readStages = async (
  spaceId: string,
  userRole: GraphqlActor = TestUser.GLOBAL_ADMIN
): Promise<FlowStateWithSettings[]> => {
  const res = await readSpace(spaceId, userRole);
  if (res.error) throw new Error(`stages of ${spaceId}: ${JSON.stringify(res.error)}`);
  const node = res.data.node as { stages?: FlowStateWithSettings[] | null } | null;
  return [...(node?.stages ?? [])].sort((a, b) => a.sortOrder - b.sortOrder);
};
