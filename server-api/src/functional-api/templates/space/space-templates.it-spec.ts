/**
 * Space templates: saving a space as a template, editing and deleting it, and applying it to another space.
 *
 * Rules (docs/qa/server-rebuild/knowledge/templates.md):
 * - TPL-18: saving a space as a template captures its innovation flow — step names, order and per-step settings such
 *   as the sidebar, an empty sidebar included.
 * - TPL-06 / TPL-08: a template's name and description can be changed; deleting it deletes everything it carries.
 * - TPL-25 / TPL-26: applying a space template with the default choice ("flow only") replaces the flow of a subspace
 *   and of a top-level space alike: the template's steps, in the template's order, with the template's sidebars.
 * - TPL-34: templates of a space's library are made, edited and deleted by the space's admins; a member is refused.
 * - workspace#040 FR-009 (legacy `space-templates.it-spec.ts`): the default sidebar of every step of a new top-level
 *   space and of a new subspace.
 *
 * Phoenix (seen 2026-12-08 on develop 78226a9): the legacy `createTemplateFromSpace` is
 * `createTemplate(scope, kind: SPACE, source)`, the template's content space is `Template.body`, and
 * `updateCollaborationFromSpaceTemplate` is `applyTemplate(target, template, 'flow')`. Applying keeps a step of the
 * target whose name matches a template step (TFC6, signed); the cases below use names that do not match, so every
 * step is replaced.
 */
import { applyTemplate, errorCode, PhoenixErrorCode, readNode, reorderStages, TestUser, TestUserManager, updateTemplate, upsertStage } from '@alkemio/tests-lib';
import { createCallout } from '../../callout/phoenix-posts.helpers';
import { plainUser, type Person } from '../../_support/platform-users';
import { newSpace, seat, uid, type SpaceRef } from '../../journey/conversion/move.support';
import { deleteTemplate, GetTemplateById } from '../template.request.params';
import { captureTemplate, captureTemplateRaw, flowOf, namedSidebars, postsByName, templateIds, type StageRead } from '../template-capture.support';
import { templateInfoUpdate } from './space-template-testdata';

const ADMIN = TestUser.GLOBAL_ADMIN;

// workspace#040 FR-009: the sidebar of each step of a new top-level space, in step order.
const L0_DEFAULT_SIDEBARS = [
  ['intent', 'about', 'createPost', 'search', 'applicationButton', 'subspaceLinks', 'events', 'updates'],
  ['intent', 'createPost', 'search', 'applicationButton', 'contactLeads', 'addUser', 'virtualContributors', 'guidelines'],
  ['intent', 'createSubspace', 'createPost', 'search', 'applicationButton'],
  ['intent', 'createPost', 'applicationButton', 'search', 'index'],
];
// The default for an added step, and for every subspace step from the fourth on.
const GENERIC_DEFAULT_SIDEBAR = L0_DEFAULT_SIDEBARS[3];
// The first step of a subspace holds the subspace sidebar.
const SUBSPACE_DEFAULT_SIDEBAR = ['intent', 'about', 'createPost', 'community', 'events', 'activity', 'index', 'subspaceLinks', 'virtualContributors', 'updates'];

let account: string;
let space: SpaceRef;
let subspace: SpaceRef;
let spaceAdmin: Person;
let spaceMember: Person;

const setSidebar = async (spaceId: string, stage: StageRead, sidebar: string[]) => {
  const res = await upsertStage(spaceId, { id: stage.id, name: stage.name, settings: { sidebar } }, ADMIN);
  expect(res.error, JSON.stringify(res.error)).toBeUndefined();
};

beforeAll(async () => {
  account = (await TestUserManager.user(ADMIN)).accountId;
  space = await newSpace({ account });
  subspace = await newSpace({ parent: space.id });
  [spaceAdmin, spaceMember] = await Promise.all([plainUser('tpl-space-admin'), plainUser('tpl-space-member')]);
  await seat(spaceAdmin, [space], ['admin']);
  await seat(spaceMember, [space]);
});

describe('Subspace templates - CRUD', () => {
  test('Create subspace template', async () => {
    const before = await templateIds(space.id, 'SPACE');

    const template = await captureTemplate({ scope: space.id, kind: 'SPACE', source: subspace.id, displayName: `Subspace Template 1 ${uid()}` }, spaceAdmin.actor);

    expect(await templateIds(space.id, 'SPACE')).toEqual(expect.arrayContaining([...before, template.id]));
    expect(await templateIds(space.id, 'SPACE')).toHaveLength(before.length + 1);
    const read = (await GetTemplateById(template.id)).data?.lookup.template;
    expect(read).toEqual(expect.objectContaining({ id: template.id, type: 'SPACE' }));
    // The template carries its own copy of the subspace, not the subspace: a space of its own with the same flow.
    expect(template.body.entityType).toBe('space');
    expect(template.body.id).not.toBe(subspace.id);
    expect((await flowOf(template.body.id)).stages.map(s => s.name)).toEqual((await flowOf(subspace.id)).stages.map(s => s.name));
  });

  test('a space member cannot save a subspace as a template, and the library is unchanged', async () => {
    const before = await templateIds(space.id, 'SPACE');

    const refused = await captureTemplateRaw({ scope: space.id, kind: 'SPACE', source: subspace.id, displayName: `Refused ${uid()}` }, spaceMember.actor);

    expect(errorCode(refused)).toBe(PhoenixErrorCode.FORBIDDEN);
    expect(await templateIds(space.id, 'SPACE')).toEqual(before);
    // Control: the same request by the space admin is accepted.
    const allowed = await captureTemplateRaw({ scope: space.id, kind: 'SPACE', source: subspace.id, displayName: `Allowed ${uid()}` }, spaceAdmin.actor);
    expect(allowed.error, JSON.stringify(allowed.error)).toBeUndefined();
  });

  test('Delete subspace template', async () => {
    const post = await createCallout(subspace.id, { displayName: `Kept in the template ${uid()}` }, ADMIN);
    const template = await captureTemplate({ scope: space.id, kind: 'SPACE', source: subspace.id, displayName: `Subspace Template 2 ${uid()}` }, spaceAdmin.actor);
    const copiedPost = (await postsByName(template.body.id))[post.displayName];
    expect(copiedPost, 'the template holds its own copy of the post').toBeDefined();
    expect(copiedPost.id).not.toBe(post.id);
    const before = await templateIds(space.id, 'SPACE');

    const deleted = await deleteTemplate(template.id, spaceAdmin.actor);

    expect(deleted.error, JSON.stringify(deleted.error)).toBeUndefined();
    expect(deleted.data?.deleteTemplate.id).toEqual(template.id);
    expect(await templateIds(space.id, 'SPACE')).toEqual(before.filter(id => id !== template.id));
    // TPL-08: the template, the space it carried and the post in it can no longer be read…
    for (const id of [template.id, template.body.id, copiedPost.id]) expect((await readNode(id, ADMIN)).data?.node ?? null).toBeNull();
    // …and the live subspace and its post are untouched.
    for (const id of [subspace.id, post.id]) expect((await readNode(id, ADMIN)).data?.node?.id).toBe(id);
  });

  test('Update subspace template', async () => {
    const template = await captureTemplate({ scope: space.id, kind: 'SPACE', source: subspace.id, displayName: `Subspace Template 3 ${uid()}` }, spaceAdmin.actor);

    const refused = await updateTemplate(template.id, { about: { displayName: 'Changed by a member' } }, spaceMember.actor);
    expect(errorCode(refused)).toBe(PhoenixErrorCode.FORBIDDEN);

    const updated = await updateTemplate(template.id, { about: templateInfoUpdate }, spaceAdmin.actor);
    expect(updated.error, JSON.stringify(updated.error)).toBeUndefined();
    expect((await GetTemplateById(template.id)).data?.lookup.template?.profile).toEqual({
      displayName: templateInfoUpdate.displayName,
      description: templateInfoUpdate.description,
    });
  });
});

describe('innovation flow state sidebar round-trip', () => {
  test('save-as-template then apply onto a subspace carries every state sidebar verbatim, content and order, including empty', async () => {
    // FR-009: a new top-level space and a new subspace start with their default sidebars.
    const source = await newSpace({ account });
    const target = await newSpace({ parent: space.id });
    const sourceStages = (await flowOf(source.id)).stages;
    expect(sourceStages.map(s => s.settings?.sidebar)).toEqual(L0_DEFAULT_SIDEBARS);
    const targetBefore = (await flowOf(target.id)).stages;
    expect(targetBefore.length).toBeGreaterThanOrEqual(3);
    targetBefore.forEach((stage, index) =>
      expect(stage.settings?.sidebar).toEqual(index === 0 ? SUBSPACE_DEFAULT_SIDEBAR : index < 3 ? L0_DEFAULT_SIDEBARS[index] : GENERIC_DEFAULT_SIDEBAR)
    );

    // Four different lists: a reordered custom one, an empty one, and the two untouched defaults.
    const sourceSidebars = [['events', 'guidelines', 'intent'], [], L0_DEFAULT_SIDEBARS[2], L0_DEFAULT_SIDEBARS[3]];
    await setSidebar(source.id, sourceStages[0], sourceSidebars[0]);
    await setSidebar(source.id, sourceStages[1], sourceSidebars[1]);
    const expected = sourceStages.map((stage, index) => [stage.name, sourceSidebars[index]]);
    // The target shares no step name with the template, so no step of it is kept (TFC6).
    expect(targetBefore.map(s => s.name).filter(name => sourceStages.some(s => s.name === name))).toEqual([]);

    const template = await captureTemplate({ scope: space.id, kind: 'SPACE', source: source.id, displayName: `Sidebar round-trip ${uid()}` });
    expect(namedSidebars((await flowOf(template.body.id)).stages)).toEqual(expected);

    const applied = await applyTemplate(target.id, template.id, 'flow', ADMIN);
    expect(applied.error, JSON.stringify(applied.error)).toBeUndefined();
    expect(namedSidebars((await flowOf(target.id)).stages)).toEqual(expected);
  });

  test('apply-from-template onto an existing L0 Space replaces its flow wholesale: template states, order and sidebars arrive verbatim over the target values', async () => {
    // Donor: a subspace with every step renamed and the order reversed, so creation order, rank and name all
    // disagree: any pairing other than "the template's step, in the template's order" shows.
    const donor = await newSpace({ parent: space.id });
    const run = uid();
    const original = (await flowOf(donor.id)).stages;
    for (const [index, stage] of original.entries()) {
      expect((await upsertStage(donor.id, { id: stage.id, name: `Donor ${index} ${run}` }, ADMIN)).error).toBeUndefined();
    }
    expect((await reorderStages(donor.id, [...original].reverse().map(s => s.id), ADMIN)).error).toBeUndefined();
    const donorStages = (await flowOf(donor.id)).stages;
    expect(donorStages.map(s => s.name)).toEqual(original.map((_, index) => `Donor ${original.length - 1 - index} ${run}`));
    const expected = namedSidebars(donorStages);

    const template = await captureTemplate({ scope: space.id, kind: 'SPACE', source: donor.id, displayName: `Wholesale apply ${uid()}` });

    // The target's own lists differ from every donor list.
    const target = await newSpace({ account });
    for (const stage of (await flowOf(target.id)).stages) await setSidebar(target.id, stage, ['search']);
    expect(expected.map(([, sidebar]) => sidebar)).not.toContainEqual(['search']);

    const applied = await applyTemplate(target.id, template.id, 'flow', ADMIN);

    expect(applied.error, JSON.stringify(applied.error)).toBeUndefined();
    expect(namedSidebars((await flowOf(target.id)).stages)).toEqual(expected);
  });
});
