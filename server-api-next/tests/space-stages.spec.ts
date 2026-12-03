import { afterAll, afterEach, beforeAll, describe, expect, inject, test } from 'vitest';
import { deleteStage, getSpaceStages, type SpaceStages, upsertStage } from '../src/operations';

/**
 * Layout tabs ("stages") of the shared QA fixture Space on dev.
 * The Space is shared: every test removes what it added, and the suite ends by proving the Space
 * has the tabs it started with and the same active tab.
 */
const spaceUrl = inject('fixtureSpaceUrl');
const runTag = `apinext-${Date.now().toString(36)}`;
const names = (space: SpaceStages) => (space.stages ?? []).map(stage => stage.name);

let before: SpaceStages;

const removeRunStages = async () => {
  const space = await getSpaceStages('spaceAdmin', spaceUrl);
  for (const stage of space.stages ?? []) {
    if (stage.name.startsWith(runTag)) await deleteStage('spaceAdmin', stage.id);
  }
};

beforeAll(async () => {
  before = await getSpaceStages('spaceAdmin', spaceUrl);
  // Preconditions the tests rely on; a failure here is a fixture problem, not a product one.
  expect(before.can.manageStages, 'spaceAdmin account must be able to manage tabs').toBe(true);
  expect(names(before).length, 'fixture must have tabs').toBeGreaterThan(0);
});

afterEach(removeRunStages);

afterAll(async () => {
  await removeRunStages();
  const after = await getSpaceStages('spaceAdmin', spaceUrl);
  expect(names(after), 'fixture tabs must be as found').toEqual(names(before));
  expect(after.currentStage?.id, 'active tab must be as found').toBe(before.currentStage?.id);
});

describe('space layout tabs', () => {
  test('a Space admin adds a tab, reads it back and deletes it', async () => {
    const name = `${runTag}-crud`;
    const description = 'server-api-next proof of concept';

    const created = await upsertStage('spaceAdmin', before.id, { name, description });
    expect(created.errors).toEqual([]);
    expect(created.status).toBe(200);
    const stage = created.data?.upsertStage.stages?.find(candidate => candidate.name === name);
    expect(stage, 'the mutation answers the Space with the new tab').toBeDefined();

    const readBack = await getSpaceStages('spaceAdmin', spaceUrl);
    expect(names(readBack)).toEqual([...names(before), name]);
    expect(readBack.stages?.at(-1)).toMatchObject({ id: stage!.id, name, description });
    expect(readBack.currentStage?.id, 'adding a tab does not change the active tab').toBe(before.currentStage?.id);

    const deleted = await deleteStage('spaceAdmin', stage!.id);
    expect(deleted.errors).toEqual([]);
    expect(names(await getSpaceStages('spaceAdmin', spaceUrl))).toEqual(names(before));
  });

  test('a plain member of the Space is refused adding a tab', async () => {
    const asMember = await getSpaceStages('spaceMember', spaceUrl);
    // Preconditions: the account really is a member, and really is not allowed to manage tabs.
    expect(asMember.can.read).toBe(true);
    expect(asMember.can.manageStages).toBe(false);

    const refused = await upsertStage('spaceMember', before.id, { name: `${runTag}-member` });

    expect(refused.code).toBe('FORBIDDEN');
    expect(refused.data).toBeNull();
    expect(names(await getSpaceStages('spaceAdmin', spaceUrl)), 'nothing was written').toEqual(names(before));
  });

  // Known defect on dev (2026-12-02): the rebuilt server accepts a tab name containing a comma.
  // Row 51 of the dev-vs-acc walk issue sheet (dev-vs-acc-walk-issues.xlsx, "Tab name with a comma
  // is accepted", check FLW-03). Not filed on GitHub yet; replace this note with the issue link when
  // it is, and un-skip when the fix is deployed.
  test.skip('a tab name containing a comma is refused', async () => {
    const refused = await upsertStage('spaceAdmin', before.id, { name: `${runTag}, comma` });

    expect(refused.code).toBe('VALIDATION');
    expect(names(await getSpaceStages('spaceAdmin', spaceUrl)), 'nothing was written').toEqual(names(before));
  });
});
