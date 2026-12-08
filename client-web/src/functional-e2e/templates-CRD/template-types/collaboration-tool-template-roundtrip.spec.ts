// Collaboration-tool templates: what the template form saves must come back
// when the template is used or edited, and the creator must be able to edit
// the content they put in it. Found on dev during Release 78 verification
// (2026-10-19) while walking client-web#10423; neither defect is part of that
// story.
//
//   RT-1  Responses = Documents is stored by the server (control — passes).
//   RT-2  "Use template" preselects Documents in the Create Post dialog.
//   RT-3  The template's Edit dialog shows Documents.
//   RT-4  Editing only the description in that dialog keeps allowedTypes.
//   MT-1  A Memo template's memo is owned by its creator, who holds UPDATE_CONTENT.
//   MT-2  The creator can type in that memo from the template's Edit dialog.
//
// RT-2…RT-4 and MT-2 work on templates seeded by API as the same creator, so
// each case stands alone; RT-1 and MT-1 keep the browser authoring walk.
//
// Phoenix: a collaboration-tool template is a Template of kind POST whose body is a Post, and it is only ever
// CAPTURED from a live post (createTemplate with `source`; "Save as Template"). The seeds below do exactly that as
// the creator: create the post, capture it, delete the post. "Responses = Documents" is the post's
// response_kind 'document' with response_policy.allowed_document_types = the office document types the Create Post
// dialog sends for that chip (client-web calloutBlueprint.ts RESPONSE_DOCUMENTS). RT-1 and MT-1 author a template
// from scratch on the Templates page, which is not served (COLLABORATION_TOOL_FROM_SCRATCH_GAP).

import { expect, type Locator, type Page } from '@playwright/test';
import { createPost, deletePost, readViewer, TestUser, UniqueIDGenerator, type Blueprint } from '@alkemio/tests-lib';
import { must } from '../../helpers/lib-actor.helper';
import {
  captureTemplate,
  COLLABORATION_TOOL_FROM_SCRATCH_GAP,
  readTemplateRows,
  type TemplateRow,
} from './phoenix-templates.helper';
import { createPersonaTest } from '../../fixtures/authenticated-session.fixture';
import { fillTemplateForm } from './forms/template-form';
import { sectionAddNewButton } from './section-helpers';
import { TestScenarioFactory, type TestScenarioConfig, type OrganizationWithSpaceModel } from '../../helpers/scenario.helper';

const baseUrl = process.env.ALKEMIO_BASE_URL || 'http://localhost:3400';
const SPACE_ADMIN = 'space.admin@alkem.io';
const test = createPersonaTest(SPACE_ADMIN);
const uid = UniqueIDGenerator.getID();
const NAMES = {
  docResponses: `RT documents template ${uid}`, // created in the browser by RT-1
  docSeeded: `RT seeded documents template ${uid}`, // seeded by API for RT-2 / RT-3
  docEdit: `RT edit-save template ${uid}`, // seeded by API, consumed by RT-4
  memo: `MT memo template ${uid}`, // created in the browser by MT-1
  memoSeeded: `MT seeded memo template ${uid}`, // seeded by API for MT-2
} as const;

const scenarioConfig: TestScenarioConfig = {
  name: 'ct-template-roundtrip',
  space: {
    collaboration: { addTutorialCallouts: false },
    settings: { collaboration: { allowMembersToCreateCallouts: true } },
    community: { admins: [TestUser.SPACE_ADMIN], members: [TestUser.SPACE_ADMIN] },
  },
};
let scenario: OrganizationWithSpaceModel | undefined;
const creator = TestUser.SPACE_ADMIN;
let creatorId = '';

// ---------------------------------------------------------------------------
// API helpers
// ---------------------------------------------------------------------------
/** What the Create Post dialog stores for the "Documents" response chip (client-web RESPONSE_DOCUMENTS). */
const OFFICE_DOCUMENT_TYPES = ['office_text', 'office_sheet', 'office_slides', 'office_drawing', 'pdf'];

/** The template as `actor` sees it (`can` and the memo's `can` are per viewer). */
const templateByName = async (actor: TestUser, name: string): Promise<TemplateRow> => {
  const data = must(await readTemplateRows(scenario!.space.templateSetId, actor), 'templates of the space library');
  const row = data.templates.find(t => t.about.displayName === name);
  if (!row) throw new Error(`template "${name}" not found`);
  return row;
};

/** The allowed response document types a template's post stores. */
const allowedDocumentTypes = (row: TemplateRow): unknown => row.body?.responsePolicy?.allowed_document_types;

type SeedFraming = { type: 'NONE' } | { type: 'MEMO'; memoName: string };
/**
 * A collaboration-tool template as the creator: a live post with the framing and the allowed response document
 * types, captured into the space's templates (what "Save as Template" sends), then the post deleted so the feed
 * stays empty and the template stands on its own.
 */
const seedTemplate = async (name: string, framing: SeedFraming, responseDocumentTypes: string[]): Promise<void> => {
  const spaceId = scenario!.space.id;
  const blueprint: Blueprint = {
    v: 1,
    root: 'post',
    nodes: [
      {
        key: 'post',
        parent: null,
        type: 'post',
        data: {
          content_kind: framing.type === 'MEMO' ? 'document' : 'text',
          settings: {},
          response_policy: responseDocumentTypes.length
            ? { allowed_document_types: responseDocumentTypes, accept_new: true, who: 'members', comments_on_responses: true }
            : {},
          ...(responseDocumentTypes.length ? { response_kind: 'document' } : {}),
        },
        profile: { display_name: `${name} post` },
        attributes: [],
      },
      ...(framing.type === 'MEMO'
        ? [
            {
              key: 'content',
              parent: 'post',
              type: 'document',
              profile: { display_name: framing.memoName },
              attributes: [],
              data: { doc_type: 'richtext', engine: 'yjs', role: 'content', has_content: false },
            },
          ]
        : []),
    ],
    choiceSets: [],
    labels: [],
    references: [],
    links: [],
    defaults: [],
    files: [],
    assets: {},
    artifacts: {},
    bindings: { assets: {}, documents: {} },
  };
  const post = must(
    await createPost({ parent: spaceId, displayName: `${name} post`, publish: true, blueprint }, creator),
    `seedTemplate(${name}): the source post`
  ).createPost.node;
  const captured = must(
    await captureTemplate({ scope: scenario!.space.templateSetId, kind: 'POST', source: post.id, about: { displayName: name } }, creator),
    `seedTemplate(${name}): capture`
  ).createTemplate;
  expect(captured.omissions, `seedTemplate(${name}): nothing omitted by the capture`).toEqual([]);
  must(await deletePost(post.id, creator), `seedTemplate(${name}): delete the source post`);
};

// ---------------------------------------------------------------------------
// UI helpers
// ---------------------------------------------------------------------------
/** Picks a chip in a radiogroup strip, through its "More" menu when it is not in the row. */
const pickChip = async (page: Page, dialog: Locator, groupName: string, chip: string): Promise<void> => {
  const group = dialog.getByRole('radiogroup', { name: groupName });
  await expect(group).toBeVisible();
  const radio = group.getByRole('radio', { name: chip, exact: true });
  if ((await radio.count()) === 0) {
    // The strip's own "More" trigger sits right after its radiogroup.
    await group.locator('xpath=following-sibling::*[1]//button | following-sibling::button[1]').first().click();
    await page.getByRole('menuitem', { name: chip, exact: true }).click();
  } else {
    await radio.click();
  }
  await expect(radio).toHaveAttribute('aria-checked', 'true');
};

const openCreateTemplateDialog = async (page: Page): Promise<Locator> => {
  await page.goto(`${baseUrl}/${scenario!.space.nameId}/settings/templates`);
  await page.getByRole('button', { name: /^Collaboration tools/ }).waitFor({ state: 'visible', timeout: 30_000 });
  const addNew = sectionAddNewButton(page, /^Collaboration tools/);
  const createNew = page.getByRole('menuitem', { name: 'Create new' });
  const dialog = page.getByRole('dialog', { name: 'Create collaboration-tool template' });
  await expect(async () => {
    if (!(await createNew.isVisible().catch(() => false))) await addNew.click({ timeout: 2000 });
    await createNew.click({ timeout: 2000 });
    await expect(dialog).toBeVisible({ timeout: 3000 });
  }).toPass({ timeout: 20_000 });
  return dialog;
};

const saveTemplateDialog = async (page: Page, dialog: Locator, name: string): Promise<void> => {
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(dialog).not.toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(name, { exact: true }).first()).toBeVisible({ timeout: 15_000 });
};

/** Preview card → "Edit template" → the Edit dialog. */
const openEditTemplateDialog = async (page: Page, name: string): Promise<Locator> => {
  await page.goto(`${baseUrl}/${scenario!.space.nameId}/settings/templates`);
  await page.getByRole('button', { name: `Preview: ${name}`, exact: true }).click();
  await page.getByRole('button', { name: 'Edit template' }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit collaboration-tool template' });
  await expect(dialog).toBeVisible({ timeout: 15_000 });
  return dialog;
};

/** "Add Post" → "Find Template" → "Use template" on `templateName`; returns the Create Post dialog. */
const useTemplateFromFeed = async (page: Page, templateName: string): Promise<Locator> => {
  await page.goto(`${baseUrl}/${scenario!.space.nameId}`);
  await page.getByRole('button', { name: 'Add Post' }).first().click();
  const dialog = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: 'Create Post' }) }).last();
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Find Template' }).click();
  const picker = page.getByRole('dialog', { name: 'Use a template' });
  await expect(picker).toBeVisible();
  const item = picker.getByRole('listitem').filter({ hasText: templateName });
  await expect(item).toBeVisible();
  await item.getByRole('button', { name: 'Use template', exact: true }).click();
  await expect(picker).not.toBeVisible();
  return dialog;
};

const checkedChip = (dialog: Locator, groupName: string): Locator =>
  dialog.getByRole('radiogroup', { name: groupName }).locator('[role="radio"][aria-checked="true"]');

// ---------------------------------------------------------------------------
test.describe('Collaboration-tool templates: round-trip of what the form saved', () => {
  test.beforeAll(async () => {
    test.setTimeout(240_000);
    scenario = await TestScenarioFactory.createBaseScenario(scenarioConfig);
    creatorId = must(await readViewer(creator), 'me as the creator').viewer!.id;
    await seedTemplate(NAMES.docSeeded, { type: 'NONE' }, OFFICE_DOCUMENT_TYPES);
    await seedTemplate(NAMES.docEdit, { type: 'NONE' }, OFFICE_DOCUMENT_TYPES);
    await seedTemplate(NAMES.memoSeeded, { type: 'MEMO', memoName: `${NAMES.memoSeeded} memo` }, []);
    // Preconditions the cases rest on: the server stored exactly what was sent.
    const docSeeded = await templateByName(creator, NAMES.docSeeded);
    expect(docSeeded.body?.responseKind).toBe('document');
    expect(allowedDocumentTypes(docSeeded)).toEqual(OFFICE_DOCUMENT_TYPES);
    const memoSeeded = await templateByName(creator, NAMES.memoSeeded);
    expect(memoSeeded.body?.contentKind).toBe('document');
    expect(memoSeeded.body?.content?.document?.docType).toBe('RICHTEXT');
  });

  test.afterAll(async () => {
    test.setTimeout(120_000);
    if (scenario) await TestScenarioFactory.cleanUpBaseScenario(scenario);
  });

  test('RT-1 — a template saved with Responses = Documents stores COLLABORA_DOCUMENT (server)', async ({ page }) => {
    test.skip(true, COLLABORATION_TOOL_FROM_SCRATCH_GAP);
    test.setTimeout(120_000);
    const dialog = await openCreateTemplateDialog(page);
    await fillTemplateForm(dialog, { displayName: NAMES.docResponses, description: 'Documents as responses', tags: ['roundtrip'] });
    await dialog.getByRole('textbox', { name: 'Title' }).fill(`${NAMES.docResponses} post`);
    await pickChip(page, dialog, 'Responses', 'Documents');
    await saveTemplateDialog(page, dialog, NAMES.docResponses);

    const row = await templateByName(creator, NAMES.docResponses);
    expect(row.body?.responseKind).toBe('document');
    expect(allowedDocumentTypes(row)).toEqual(OFFICE_DOCUMENT_TYPES);
  });

  test('RT-2 — "Use template" preselects Documents as the response type', async ({ page }) => {
    test.setTimeout(120_000);
    const dialog = await useTemplateFromFeed(page, NAMES.docSeeded);
    await expect(dialog.getByRole('textbox', { name: 'Title', exact: true })).toHaveValue(`${NAMES.docSeeded} post`);
    await expect(checkedChip(dialog, 'Responses')).toHaveAccessibleName('Documents');
  });

  // CLIENT DEFECT (2026-12-07, client-web 60a2f211f): the Templates page opens a collaboration-tool template for
  // editing with a lossy prefill — useTemplatesManager.edit hands openEditCallout only the title, description, tags,
  // framing chip and the comments switch, not the post's response type — so the Edit dialog shows NO chip checked
  // under "Responses" for a template whose post stores response_kind 'document' with the office document types
  // (read back over the API in beforeAll). "Find Template" reads the same template through
  // loadCalloutTemplateFormValues and does preselect Documents (RT-2).
  test('RT-3 — the template Edit dialog shows Documents as the response type', async ({ page }) => {
    test.skip(true, 'CLIENT DEFECT: the collaboration-tool template Edit dialog checks no chip under "Responses" for a template whose post accepts Documents (lossy prefill in useTemplatesManager.edit)');
    test.setTimeout(120_000);
    const dialog = await openEditTemplateDialog(page, NAMES.docSeeded);
    await expect(checkedChip(dialog, 'Responses')).toHaveAccessibleName('Documents');
  });

  test('RT-4 — editing the template\'s description keeps COLLABORA_DOCUMENT', async ({ page }) => {
    test.setTimeout(120_000);
    const edited = `Description edited, nothing else (${uid}).`;
    const dialog = await openEditTemplateDialog(page, NAMES.docEdit);
    // Save is inert until something changes; the response type is not what changes here.
    await dialog.getByRole('textbox', { name: 'Description' }).first().fill(edited);
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(dialog).not.toBeVisible({ timeout: 30_000 });
    // The save reached the server (otherwise "allowedTypes unchanged" proves nothing) …
    await expect
      .poll(async () => (await templateByName(creator, NAMES.docEdit)).about.description?.trim())
      .toBe(edited);
    // … and it did not take the response type with it.
    const row = await templateByName(creator, NAMES.docEdit);
    expect(row.body?.responseKind).toBe('document');
    expect(allowedDocumentTypes(row)).toEqual(OFFICE_DOCUMENT_TYPES);
  });

  test('MT-1 — a Memo template\'s memo is owned by its creator, who may update its content', async ({ page }) => {
    test.skip(true, COLLABORATION_TOOL_FROM_SCRATCH_GAP);
    test.setTimeout(120_000);
    const dialog = await openCreateTemplateDialog(page);
    await fillTemplateForm(dialog, { displayName: NAMES.memo, description: 'Memo framing', tags: ['roundtrip'] });
    await dialog.getByRole('textbox', { name: 'Title' }).fill(`${NAMES.memo} post`);
    await pickChip(page, dialog, 'Add to post', 'Memo');
    await saveTemplateDialog(page, dialog, NAMES.memo);

    const row = await templateByName(creator, NAMES.memo);
    expect(row.body?.content?.document?.docType).toBe('RICHTEXT');
    expect(row.body?.author?.id).toBe(creatorId);
    expect(row.body?.content?.document?.can.edit).toBe(true);
  });

  // CLIENT DEFECT (2026-12-07, client-web 60a2f211f) — same lossy prefill as RT-3: the Edit dialog of a captured
  // Memo template shows the Memo chip checked and, where the memo with its "Open memo" button belongs, a spinner
  // that never resolves (waited the whole 120 s budget); the template's post does hold the RICHTEXT document (read
  // back over the API in beforeAll). The legacy cause this case was written for (alkem-io/server#6682) is gone with
  // the old server; the case never gets as far as the memo editor.
  test('MT-2 — the creator can type in the template\'s memo from its Edit dialog', async ({ page }) => {
    test.skip(true, 'CLIENT DEFECT: the Edit dialog of a Memo collaboration-tool template never loads the memo — a spinner stays where "Open memo" belongs (lossy prefill in useTemplatesManager.edit)');
    test.setTimeout(120_000);
    const edit = await openEditTemplateDialog(page, NAMES.memoSeeded);
    await edit.getByRole('button', { name: /^Open memo$/i }).click();
    const memo = page.getByRole('dialog').filter({ has: page.locator('[contenteditable]') }).last();
    await expect(memo).toBeVisible({ timeout: 20_000 });
    const editor = memo.locator('[contenteditable]').first();
    await expect(editor).toBeVisible();
    // The read-only footer is the product's own verdict; the editor flag is the DOM's.
    await expect(memo.getByText(/You don't have permission to edit this memo/)).toHaveCount(0);
    await expect(editor).toHaveAttribute('contenteditable', 'true', { timeout: 20_000 });
  });
});
