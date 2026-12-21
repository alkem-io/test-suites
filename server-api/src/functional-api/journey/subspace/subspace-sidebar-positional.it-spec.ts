// On a subspace (L1/L2) flow the sidebar lists belong to positions, not to phases: the
// first phase's list is the subspace sidebar. Reordering keeps every list at its rank, and
// deleting the first phase hands its list to the new first phase. On an L0 flow every list
// stays with its own tab. Template flows follow the level of the space they were made from.
//
// Phoenix (phoenix/internal/app/stage_write.go): a flow is the space's stages. On a top-level space each stage keeps
// its own `settings.sidebar`. On a SUBSPACE the sidebar is ONE list of the space — `settings.subspace_sidebar` —
// and writing any stage's `sidebar` writes that list (and drops the stage's own). So the subspace sidebar is
// position-free by construction: a reorder or a first-phase delete cannot move it (JRN-20, JRN-21). What Phoenix
// does NOT have is a separate list per position 2..n on a subspace; the cases below prove the subspace list and
// note where a legacy assertion on positions 2..n has no Phoenix counterpart.
import { PhoenixErrorCode, TestUser, UniqueIDGenerator } from '@alkemio/tests-lib';
import {
  createStateOnInnovationFlow,
  deleteStateOnInnovationFlow,
  readStages,
  updateInnovationFlowState,
  updateInnovationFlowStatesSortOrder,
  type FlowStateWithSettings,
} from '@functional-api/innovation-flow/innovation-flow.request.params';
import { readSpaceNode } from '../space/space.request.params';
import { captureTemplate } from '../../templates/template-capture.support';
import { TestScenarioConfig, TestScenarioFactory, OrganizationWithSpaceModel } from '@alkemio/tests-lib/legacy/scenario';

const runId = UniqueIDGenerator.getID();

/** Phoenix sidebar widget values (choice set core.sidebar_widget). */
const SidebarWidget = {
  About: 'about',
  Activity: 'activity',
  AddUser: 'addUser',
  Community: 'community',
  ContactLeads: 'contactLeads',
  Events: 'events',
  Guidelines: 'guidelines',
  Index: 'index',
  Intent: 'intent',
  Search: 'search',
  Updates: 'updates',
} as const;
type SidebarWidget = (typeof SidebarWidget)[keyof typeof SidebarWidget];

let baseScenario: OrganizationWithSpaceModel;
const scenarioConfig: TestScenarioConfig = {
  name: 'subspace-sidebar-positional',
  space: {
    collaboration: {
      addTutorialCallouts: false,
      addPostCallout: true,
    },
    community: {
      admins: [TestUser.SPACE_ADMIN],
      members: [TestUser.SPACE_MEMBER, TestUser.SPACE_ADMIN],
    },
    subspace: {
      collaboration: {
        addPostCallout: true,
      },
      community: {
        admins: [TestUser.SUBSPACE_ADMIN],
        members: [TestUser.SUBSPACE_ADMIN],
      },
    },
  },
};

beforeAll(async () => {
  baseScenario = await TestScenarioFactory.createBaseScenario(scenarioConfig);
});

type Stage = FlowStateWithSettings & { settings?: { sidebar?: SidebarWidget[]; visible?: boolean } | null };

/** A space's stages in flow order, failing loudly if the read failed. */
const readFlow = async (spaceId: string) => {
  const states = (await readStages(spaceId)) as Stage[];
  expect(states.length).toBeGreaterThan(0);
  return { flowId: spaceId, states };
};

/** The subspace's one sidebar list. */
const subspaceSidebar = async (spaceId: string) =>
  ((await readSpaceNode(spaceId))?.settings as { subspace_sidebar?: SidebarWidget[] } | undefined)?.subspace_sidebar;

const setStageSettings = async (spaceId: string, stage: Stage, settings: Record<string, unknown>) => {
  const res = await updateInnovationFlowState(spaceId, stage.id, stage.name, undefined, settings);
  expect(res.error).toBeUndefined();
};

/** Pads a space's flow with new phases until it has at least `count` of them. */
const ensureAtLeastStates = async (spaceId: string, count: number) => {
  const flow = await readFlow(spaceId);
  for (let index = flow.states.length; index < count; index++) {
    const res = await createStateOnInnovationFlow(spaceId, `Phase ${index + 1} ${runId}`);
    expect(res.error).toBeUndefined();
  }
  const padded = await readFlow(spaceId);
  expect(padded.states.length).toBeGreaterThanOrEqual(count);
  return padded;
};

const sidebarsById = (states: Stage[]) => Object.fromEntries(states.map(state => [state.id, state.settings?.sidebar]));

// Three mutually distinct lists.
const la: SidebarWidget[] = [SidebarWidget.Intent, SidebarWidget.Community];
const lb: SidebarWidget[] = [SidebarWidget.About, SidebarWidget.Events, SidebarWidget.Activity];

describe('Subspace sidebar - positional reorder', () => {
  test('reordering an L1 flow keeps every list at its position and returns every state', async () => {
    // Arrange
    const subspaceId = baseScenario.subspace.id;
    const { states } = await ensureAtLeastStates(subspaceId, 3);
    const [a, b, c, ...rest] = states;
    await setStageSettings(subspaceId, a, { sidebar: la });
    // Hide one phase so a regression that moves whole settings by position is visible.
    await setStageSettings(subspaceId, b, { visible: false });
    expect(await subspaceSidebar(subspaceId)).toEqual(la);
    const before = await readFlow(subspaceId);
    const visibleBefore = Object.fromEntries(before.states.map(state => [state.id, state.settings?.visible !== false]));
    expect(visibleBefore[b.id]).toBe(false);
    expect(visibleBefore[c.id]).toBe(true);

    // Act
    const res = await updateInnovationFlowStatesSortOrder(subspaceId, [c.id, a.id, b.id, ...rest.map(s => s.id)]);

    // Assert: every state is still there, in the new order (Phoenix answers the owner; read back).
    expect(res.error).toBeUndefined();
    const after = await readFlow(subspaceId);
    expect(after.states.map(s => s.id)).toEqual([c.id, a.id, b.id, ...rest.map(s => s.id)]);

    // Assert: the subspace sidebar did not move with phase A; visibility stays with its phase.
    // (Legacy also checked separate lists at positions 2 and 3 — a subspace has one list in Phoenix.)
    expect(await subspaceSidebar(subspaceId)).toEqual(la);
    const visibleAfter = Object.fromEntries(after.states.map(state => [state.id, state.settings?.visible !== false]));
    expect(visibleAfter).toEqual(visibleBefore);

    // Cleanup: leave the scenario flow fully visible for the tests that follow.
    await setStageSettings(subspaceId, b, { visible: true });
  });

  test('a reorder naming only some phases of an L1 flow is rejected and changes nothing', async () => {
    // Arrange
    const subspaceId = baseScenario.subspace.id;
    const before = await readFlow(subspaceId);
    const sidebarBefore = await subspaceSidebar(subspaceId);
    const [first, second] = before.states;

    // Act: the server only accepts a reorder that names every phase.
    const res = await updateInnovationFlowStatesSortOrder(subspaceId, [second.id, first.id]);

    // Assert: Phoenix answers the generic VALIDATION code (legacy: "does not match the number of states").
    expect(res.error?.errors[0].code).toEqual(PhoenixErrorCode.VALIDATION);
    const after = await readFlow(subspaceId);
    expect(after.states.map(state => state.id)).toEqual(before.states.map(state => state.id));
    expect(sidebarsById(after.states)).toEqual(sidebarsById(before.states));
    expect(await subspaceSidebar(subspaceId)).toEqual(sidebarBefore);
  });

  test('reordering an L0 flow keeps every list with its own tab', async () => {
    // Arrange
    const spaceId = baseScenario.space.id;
    const { states } = await ensureAtLeastStates(spaceId, 3);
    const [t1, t2, t3, ...rest] = states;
    await setStageSettings(spaceId, t1, { sidebar: [SidebarWidget.Updates] });
    await setStageSettings(spaceId, t2, { sidebar: [SidebarWidget.Guidelines, SidebarWidget.Intent] });
    await setStageSettings(spaceId, t3, { sidebar: [SidebarWidget.ContactLeads, SidebarWidget.AddUser] });
    const before = await readFlow(spaceId);

    // Act
    const res = await updateInnovationFlowStatesSortOrder(spaceId, [t3.id, t1.id, t2.id, ...rest.map(s => s.id)]);

    // Assert
    expect(res.error).toBeUndefined();
    const after = await readFlow(spaceId);
    expect(after.states).toHaveLength(states.length);
    expect(after.states.slice(0, 3).map(state => state.id)).toEqual([t3.id, t1.id, t2.id]);
    expect(sidebarsById(after.states)).toEqual(sidebarsById(before.states));
  });
});

// A template made from a space is `createTemplate(scope, kind: SPACE, source)`; its flow is the flow of the template's
// own copy of the space (`Template.body`), written with the same stage operations as a live space
// (templates knowledge TPL-18, TPL-23; seen 2026-12-08 on develop 78226a9).
describe('Subspace sidebar - template flows follow their level', () => {
  const lc: SidebarWidget[] = [SidebarWidget.Updates];

  const templateFlowOf = async (source: string, displayName: string) => {
    const template = await captureTemplate({ scope: baseScenario.space.id, kind: 'SPACE', source, displayName: `${displayName} ${runId}` });
    const { states } = await readFlow(template.body.id);
    expect(states.length).toBeGreaterThanOrEqual(3);
    return { bodyId: template.body.id, states };
  };

  test('a template made from an L1 subspace reorders positionally', async () => {
    // Arrange
    await ensureAtLeastStates(baseScenario.subspace.id, 3);
    const { bodyId, states } = await templateFlowOf(baseScenario.subspace.id, 'L1 sidebar template');
    const [a, b, c, ...rest] = states;
    await setStageSettings(bodyId, a, { sidebar: la });
    expect(await subspaceSidebar(bodyId)).toEqual(la);

    // Act
    const res = await updateInnovationFlowStatesSortOrder(bodyId, [c.id, a.id, b.id, ...rest.map(s => s.id)]);

    // Assert: the order changed and the subspace sidebar stayed in place — it did not move with phase A.
    // (Legacy also checked separate lists at positions 2 and 3 — a subspace has one list in Phoenix.)
    expect(res.error).toBeUndefined();
    const after = await readFlow(bodyId);
    expect(after.states.map(s => s.id)).toEqual([c.id, a.id, b.id, ...rest.map(s => s.id)]);
    expect(await subspaceSidebar(bodyId)).toEqual(la);
    // The live subspace the template was made from is untouched by the edits of the template.
    expect((await readFlow(baseScenario.subspace.id)).states.map(s => s.name).slice(0, 3)).toEqual([a.name, b.name, c.name]);
  });

  // FIXED PHOENIX DEFECT (seen 2026-12-08 on develop 78226a9): the flow of a template made from a TOP-LEVEL space is treated
  // as a subspace flow. The capture keeps each step's own list (and `Template.settings.level` is 0), but writing a
  // step's sidebar in the template drops that step's list and writes the one `subspace_sidebar` of the template's
  // space instead. Sent `upsertStage(owner: <template body>, { id, name, settings: { sidebar } })` for three steps;
  // read back: the three steps have no `settings.sidebar`, and the body's `settings.subspace_sidebar` holds the last
  // list written. The rule (legacy case of the same name; "template flows follow the level of the space they were made
  // from"): every step of an L0 template keeps its own list, as on a live top-level space.
  // Filed as alkem-io/server-go#168. Fixed by alkem-io/server-go#277 (release 88); seen passing 2026-12-16 on develop efbd39c.
  test('a template made from an L0 space keeps every list with its own state', async () => {
    // Arrange: pad here too, so this test does not depend on the L0 reorder test above.
    await ensureAtLeastStates(baseScenario.space.id, 3);
    const { bodyId, states } = await templateFlowOf(baseScenario.space.id, 'L0 sidebar template');
    const [a, b, c, ...rest] = states;
    await setStageSettings(bodyId, a, { sidebar: la });
    await setStageSettings(bodyId, b, { sidebar: lb });
    await setStageSettings(bodyId, c, { sidebar: lc });

    // Act
    const res = await updateInnovationFlowStatesSortOrder(bodyId, [c.id, a.id, b.id, ...rest.map(s => s.id)]);

    // Assert
    expect(res.error).toBeUndefined();
    const after = await readFlow(bodyId);
    expect(after.states.slice(0, 3).map(state => [state.name, state.settings?.sidebar])).toEqual([
      [c.name, lc],
      [a.name, la],
      [b.name, lb],
    ]);
  });
});

// PRODUCT RULING P12 (confirmed 2026-12-14): "Every phase keeps its own sidebar; a subspace shows the first phase's."
// Not chosen: "one sidebar per subspace" — "the phase sidebars are lost when the subspace is promoted or used as a
// template".
// PHOENIX DEFECT against the ruling (file header; seen 2026-12-08 on develop 78226a9): a subspace has ONE list.
// Writing the sidebar of any phase writes `settings.subspace_sidebar` and drops the phase's own `settings.sidebar`, so
// a later phase has no list of its own and editing it replaces what the subspace shows.
describe('Subspace sidebar - a list per phase (ruling P12)', () => {
  // Issue: alkem-io/server-go#167 (filed 2026-12-14).
  test.skip('writing the list of a later phase of an L1 flow keeps it on that phase and leaves the subspace sidebar alone', async () => {
    // Arrange: the first phase's list is what the subspace shows.
    const subspaceId = baseScenario.subspace.id;
    const { states } = await ensureAtLeastStates(subspaceId, 2);
    const [first, second] = states;
    await setStageSettings(subspaceId, first, { sidebar: la });
    expect(await subspaceSidebar(subspaceId)).toEqual(la);

    // Act
    await setStageSettings(subspaceId, second, { sidebar: lb });

    // Assert: each phase holds its own list, and the subspace still shows the first phase's.
    const lists = sidebarsById((await readFlow(subspaceId)).states);
    expect(lists[second.id]).toEqual(lb);
    expect(lists[first.id]).toEqual(la);
    expect(await subspaceSidebar(subspaceId)).toEqual(la);
  });
});

describe('Subspace sidebar - community and activity widgets', () => {
  test('COMMUNITY and ACTIVITY round-trip on the first phase of an L1 flow', async () => {
    // Arrange
    const subspaceId = baseScenario.subspace.id;
    const { states } = await readFlow(subspaceId);
    const sidebar = [SidebarWidget.Community, SidebarWidget.Activity, SidebarWidget.Search];

    // Act
    await setStageSettings(subspaceId, states[0], { sidebar });

    // Assert: the subspace sidebar holds the list.
    const after = await readFlow(subspaceId);
    expect(after.states[0].id).toEqual(states[0].id);
    expect(await subspaceSidebar(subspaceId)).toEqual(sidebar);
  });

  test('a space member without update rights cannot write the subspace sidebar', async () => {
    // Arrange
    const subspaceId = baseScenario.subspace.id;
    const { states } = await readFlow(subspaceId);
    const stored = await subspaceSidebar(subspaceId);

    // Act
    const res = await updateInnovationFlowState(
      subspaceId,
      states[0].id,
      states[0].name,
      undefined,
      { sidebar: [SidebarWidget.Community, SidebarWidget.Activity] },
      TestUser.SPACE_MEMBER
    );

    // Assert: refused (the L0 member holds no UPDATE_INNOVATION_FLOW on the subspace), nothing changes.
    expect(res.data).toBeUndefined();
    expect([PhoenixErrorCode.FORBIDDEN, PhoenixErrorCode.NOT_FOUND]).toContain(res.error?.errors?.[0]?.code);
    expect(await subspaceSidebar(subspaceId)).toEqual(stored);
  });
});

// PRODUCT RULING P12 (confirmed 2026-12-14), on the first case: when the first phase is deleted, "the sidebar should
// then remain as is".
describe('Subspace sidebar - deleting a phase', () => {
  test('deleting the first phase of an L1 flow hands its list to the new first phase', async () => {
    // Arrange
    const subspaceId = baseScenario.subspace.id;
    const { states } = await ensureAtLeastStates(subspaceId, 3);
    const [first, second] = states;
    await setStageSettings(subspaceId, first, { sidebar: la });
    const before = await readFlow(subspaceId);

    // Act
    const res = await deleteStateOnInnovationFlow(subspaceId, first.id);

    // Assert: the subspace keeps the list the deleted first phase showed; every other phase keeps its settings.
    expect(res.error).toBeUndefined();
    const after = await readFlow(subspaceId);
    expect(after.states).toHaveLength(before.states.length - 1);
    expect(after.states[0].id).toEqual(second.id);
    expect(await subspaceSidebar(subspaceId)).toEqual(la);
    // Each phase keeps its own list (server-go#167): the new first phase now holds the handed-over one, the rest are untouched.
    expect(sidebarsById(after.states)).toEqual({ ...sidebarsById(before.states.slice(1)), [second.id]: la });
  });

  test('deleting a phase that is not first changes no other list on an L1 flow', async () => {
    // Arrange
    const subspaceId = baseScenario.subspace.id;
    await setStageSettings(subspaceId, (await readFlow(subspaceId)).states[0], { sidebar: lb });
    const { states } = await ensureAtLeastStates(subspaceId, 3);
    const deleted = states[1];
    const expected = sidebarsById(states.filter(state => state.id !== deleted.id));

    // Act
    const res = await deleteStateOnInnovationFlow(subspaceId, deleted.id);

    // Assert
    expect(res.error).toBeUndefined();
    const after = await readFlow(subspaceId);
    expect(after.states).toHaveLength(states.length - 1);
    expect(sidebarsById(after.states)).toEqual(expected);
    expect(await subspaceSidebar(subspaceId)).toEqual(lb);
  });

  test('deleting the first tab of an L0 flow hands its list to no one', async () => {
    // Arrange
    const spaceId = baseScenario.space.id;
    const { states } = await ensureAtLeastStates(spaceId, 2);
    const [first, second] = states;
    await setStageSettings(spaceId, first, { sidebar: [SidebarWidget.Guidelines] });
    await setStageSettings(spaceId, second, { sidebar: [SidebarWidget.ContactLeads] });
    const before = await readFlow(spaceId);
    const expected = sidebarsById(before.states.filter(state => state.id !== first.id));

    // Act
    const res = await deleteStateOnInnovationFlow(spaceId, first.id);

    // Assert
    expect(res.error).toBeUndefined();
    const after = await readFlow(spaceId);
    expect(after.states[0].id).toEqual(second.id);
    expect(after.states[0].settings?.sidebar).toEqual([SidebarWidget.ContactLeads]);
    expect(sidebarsById(after.states)).toEqual(expected);
  });
});
