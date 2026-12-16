/**
 * The default template of a Space for its new Subspaces.
 *
 * Rules (docs/qa/server-rebuild/knowledge/templates.md):
 * - TPL-30: every top-level space has one default-template slot, for its subspaces; it holds one space template of
 *   the space's own library.
 * - TPL-27: a new space is built from the template the creator picks, or else from the default.
 * - Old platform (`space.defaults.service.ts`, `TemplateDefaultType.SPACE_SUBSPACE`): a subspace of the first and of
 *   the second level takes the default of its top-level space; any space template may be that default, whatever
 *   space it was made from.
 *
 * Phoenix (seen 2026-12-14 on develop 470be13): the slot is `subspace_default` on the top-level space
 * (`setTemplateDefault` / `templateDefaults`), and `createSpace` without `template` uses it.
 */
import { createSpace, readTemplateDefaults, setTemplateDefault, TestUser, TestUserManager, upsertStage } from '@alkemio/tests-lib';
import { newSpace, uid, type SpaceRef } from '../../journey/conversion/move.support';
import { captureTemplate, flowOf, type CapturedTemplate } from '../template-capture.support';

const ADMIN = TestUser.GLOBAL_ADMIN;
const SLOT = 'subspace_default';
// What a subspace gets when no template is picked and its top-level space has no default.
const PLATFORM_SUBSPACE_STEPS = ['Explore', 'Define', 'Brainstorm', 'Validate', 'Evaluate'];

let account: string;

const stepNames = async (spaceId: string) => (await flowOf(spaceId)).stages.map(stage => stage.name);

/** A template in `root`'s library, made from a space with two steps of its own added. */
const templateFrom = async (root: SpaceRef, source: SpaceRef): Promise<{ template: CapturedTemplate; steps: string[] }> => {
  for (const name of [`Own step A ${uid()}`, `Own step B ${uid()}`]) {
    const added = await upsertStage(source.id, { name }, ADMIN);
    expect(added.error, JSON.stringify(added.error)).toBeUndefined();
  }
  const steps = await stepNames(source.id);
  const template = await captureTemplate({ scope: root.id, kind: 'SPACE', source: source.id, displayName: `Subspace default ${uid()}` });
  expect(await stepNames(template.body.id)).toEqual(steps);
  return { template, steps };
};

const boundDefault = async (root: SpaceRef) => {
  const res = await readTemplateDefaults(root.id, ADMIN);
  expect(res.error, JSON.stringify(res.error)).toBeUndefined();
  return res.data!.templateDefaults.find(entry => entry.slot === SLOT)?.template?.id;
};

const newSubspaceSteps = async (parent: string, template?: string) => {
  const handle = uid();
  const res = await createSpace({ parent, handle, displayName: `Default ${handle}`, template }, ADMIN);
  expect(res.error, JSON.stringify(res.error)).toBeUndefined();
  expect(res.data!.createSpace.omissions).toEqual([]);
  return stepNames(res.data!.createSpace.node.id);
};

beforeAll(async () => {
  account = (await TestUserManager.user(ADMIN)).accountId;
});

describe('the default template of a Space for its new Subspaces', () => {
  test('without a default a new subspace gets the platform steps', async () => {
    const root = await newSpace({ account });

    expect(await boundDefault(root)).toBeUndefined();
    expect(await newSubspaceSteps(root.id)).toEqual(PLATFORM_SUBSPACE_STEPS);
  });

  test('a template made from a subspace is stored as the default, and new subspaces of both levels get its steps', async () => {
    const root = await newSpace({ account });
    const { template, steps } = await templateFrom(root, await newSpace({ parent: root.id }));
    expect(steps).not.toEqual(PLATFORM_SUBSPACE_STEPS);

    const set = await setTemplateDefault(root.id, SLOT, ADMIN, { template: template.id });
    expect(set.error, JSON.stringify(set.error)).toBeUndefined();
    expect(await boundDefault(root)).toBe(template.id);

    expect(await newSubspaceSteps(root.id)).toEqual(steps);
    const firstLevel = await newSpace({ parent: root.id });
    expect(await newSubspaceSteps(firstLevel.id)).toEqual(steps);
  });

  test('a template made from a top-level space, picked at creation, gives the new subspace its steps', async () => {
    const root = await newSpace({ account });
    const { template, steps } = await templateFrom(root, await newSpace({ account }));

    expect(await newSubspaceSteps(root.id, template.id)).toEqual(steps);
  });

  // Old platform: any space template may be the subspace default (file header).
  // FIXED PHOENIX DEFECT (server-go#161; seen 2026-12-14 on develop 470be13 and on dev): `setTemplateDefault` answers
  // DEFAULT_UNAVAILABLE for a template made from a top-level space, nothing is stored, and the new subspace gets the
  // platform steps. The slot is declared for level 1 in the database; no signed change describes it.
  // Fixed by alkem-io/server-go#277 (release 88); seen passing 2026-12-16 on develop efbd39c.
  test('a template made from a top-level space is stored as the default, and a new subspace gets its steps', async () => {
    const root = await newSpace({ account });
    const { template, steps } = await templateFrom(root, await newSpace({ account }));

    const set = await setTemplateDefault(root.id, SLOT, ADMIN, { template: template.id });
    expect(set.error, JSON.stringify(set.error)).toBeUndefined();
    expect(await boundDefault(root)).toBe(template.id);

    expect(await newSubspaceSteps(root.id)).toEqual(steps);
  });
});
