// story: client-web#10423 "Documents in post templates: add a document with
// content" (server#6666 + client-web#10429, workspace#085-document-post-templates).
//
// What this file adds to the feature's own evidence:
//   - DT-1  the authoring walk (spec §5.2 US1-S1) persisted: a real multipart
//           createTemplate from the browser, with the bytes checked afterwards.
//   - DT-2/3 the APPLY flow in the browser — spec residual R-12 / human check 2:
//           "Find Template → Use template → Post" as the admin and as a member,
//           then the new posts' documents are distinct copies whose bytes equal
//           the fixture. The API suite (test-suites#674) hands the server the
//           source id directly and never exercises this client chain.
//   - DT-4  the toolbox route — spec residual R-11 / human check 4: a template
//           in an INNOVATION PACK applied from a space on a different account,
//           by an actor who is not a member of the pack's owner. API-level;
//           it is the issue's headline use case and no AC covers it.
//
// Fixtures: `doc.pdf` (the only importable fixture the spec names) for the
// authoring walk, and a minimal `.docx` under ../fixtures (the accept list is
// .docx/.xlsx/.pptx/.pdf and the issue's example is a Word contract) for the
// seeded template the apply walks copy. Bytes are compared to sha256 of the
// file on disk, never to another served response.

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import * as nodePath from 'node:path';
import { type Browser, expect, type Locator, type Page } from '@playwright/test';
import { TestUser, UniqueIDGenerator } from '@alkemio/tests-lib';
import { phoenixGap, STRUCTURAL_TEMPLATE_PHOENIX_GAP, TEMPLATES_PAGE_CLIENT_GAP } from './phoenix-templates.helper';
import { createPersonaTest, ensurePersonaState } from '../../fixtures/authenticated-session.fixture';
import { fillTemplateForm } from './forms/template-form';
import { sectionAddNewButton } from './section-helpers';
import { TestScenarioFactory, type TestScenarioConfig, type OrganizationWithSpaceModel } from '../../helpers/scenario.helper';

const baseUrl = process.env.ALKEMIO_BASE_URL || 'http://localhost:3400';
const ADMIN = 'admin@alkem.io';
const SPACE_ADMIN = 'space.admin@alkem.io';
const SPACE_MEMBER = 'space.member@alkem.io';
const test = createPersonaTest(SPACE_ADMIN);
const uid = UniqueIDGenerator.getID();

const FIXTURES = {
  pdf: nodePath.resolve(__dirname, '../../../../../server-api/src/functional-api/storage/files-to-upload/doc.pdf'),
  docx: nodePath.resolve(__dirname, '../fixtures/document-template.docx'),
} as const;
const sha256 = (buf: Buffer): string => createHash('sha256').update(buf).digest('hex');
const fixtureHash = (p: string): string => sha256(readFileSync(p));

const NAMES = {
  pdfTemplate: `DT pdf template ${uid}`,
  docxTemplate: `DT contract template ${uid}`,
  postByAdmin: `DT post admin ${uid}`,
  postByMember: `DT post member ${uid}`,
  pack: `DT toolbox pack ${uid}`,
  packTemplate: `DT toolbox template ${uid}`,
  packPost: `DT toolbox post ${uid}`,
} as const;

const scenarioConfig: TestScenarioConfig = {
  name: 'doc-template',
  space: {
    collaboration: { addTutorialCallouts: false },
    settings: { collaboration: { allowMembersToCreateCallouts: true } },
    community: { admins: [TestUser.SPACE_ADMIN], members: [TestUser.SPACE_ADMIN, TestUser.SPACE_MEMBER] },
  },
};
let scenario: OrganizationWithSpaceModel | undefined;
let adminToken = '';
let seeded = { templateId: '', documentId: '', previewUrl: '' };
const toolbox = { packId: '', spaceId: '', spaceCalloutsSetId: '', calloutId: '' };

// ---------------------------------------------------------------------------
// API helpers
// ---------------------------------------------------------------------------
type DocFields = { id: string; documentType: string; previewUrl?: string | null };

// PHOENIX GAP: none of the legacy seeds/reads has a Phoenix equivalent yet — the office-documents licence plan,
// a DOCUMENT/POST template with an uploaded file (createTemplate needs a structural body), the legacy WOPI
// preview/storage REST read of the bytes, and innovation packs. Kept as stubs so the walks read as before; the
// file is skipped.
const entitle = async (spaceID: string): Promise<void> => phoenixGap(`licence plan for ${spaceID}`);

const createDocumentTemplate = async (
  _creator: string,
  _templatesSetID: string,
  name: string,
  _filePath: string,
  _mime: string
): Promise<{ id: string; doc: DocFields }> => phoenixGap(`${STRUCTURAL_TEMPLATE_PHOENIX_GAP} (seed "${name}")`);

const bytesHash = async (previewUrl: string | null | undefined, _creator: string): Promise<string> =>
  phoenixGap(`legacy storage read of ${previewUrl}`);

const templateDocByName = async (_templatesSetID: string, name: string): Promise<DocFields> =>
  phoenixGap(`${STRUCTURAL_TEMPLATE_PHOENIX_GAP} (read "${name}")`);

const calloutDocByName = async (_calloutsSetID: string, name: string): Promise<DocFields> =>
  phoenixGap(`legacy callout document read of "${name}"`);

// ---------------------------------------------------------------------------
// Page helpers
// ---------------------------------------------------------------------------
const viewAs = async (browser: Browser, email: string, walk: (page: Page) => Promise<void>): Promise<void> => {
  const context = await browser.newContext({ storageState: await ensurePersonaState(browser, email), locale: 'en-US' });
  try {
    await walk(await context.newPage());
  } finally {
    await context.close();
  }
};

/** Selects an "Add to post" framing chip, through the "More to add" menu when it is not in the row. */
const selectFraming = async (page: Page, dialog: Locator, name: string): Promise<void> => {
  const group = dialog.getByRole('radiogroup', { name: 'Add to post' });
  await expect(group).toBeVisible();
  const radio = group.getByRole('radio', { name, exact: true });
  if ((await radio.count()) === 0) {
    await dialog.getByRole('button', { name: 'More to add' }).click();
    await page.getByRole('menuitem', { name, exact: true }).click();
  } else {
    await radio.click();
  }
  await expect(radio).toHaveAttribute('aria-checked', 'true');
};

/** "Add Post" → "Find Template" → "Use template" on `templateName`, returning the Create Post dialog. */
const applyTemplateFromFeed = async (page: Page, templateName: string): Promise<Locator> => {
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

test.describe.serial('Document post templates — content travels into each post (client-web#10423)', () => {
  // CLIENT GAP: DT-1 authors on the Templates settings page and DT-2/3 apply through "Find Template", both on
  // legacy GraphQL in the phoenix client. PHOENIX GAP: DOCUMENT templates cannot be seeded through the API (DT-2/3
  // precondition), and DT-4 needs innovation packs.
  test.skip(true, `${TEMPLATES_PAGE_CLIENT_GAP}; ${STRUCTURAL_TEMPLATE_PHOENIX_GAP}`);
  test.beforeAll(async () => {
    test.setTimeout(240_000);
    scenario = await TestScenarioFactory.createBaseScenario(scenarioConfig);
    await entitle(scenario.space.id);
    adminToken = ADMIN;
    const t = await createDocumentTemplate(
      adminToken,
      scenario.space.templateSetId,
      NAMES.docxTemplate,
      FIXTURES.docx,
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    );
    seeded = { templateId: t.id, documentId: t.doc.id, previewUrl: t.doc.previewUrl ?? '' };
    // Preconditions the walks rest on: the seeded template carries the .docx bytes.
    expect(t.doc.documentType).toBe('WORDPROCESSING');
    expect(await bytesHash(t.doc.previewUrl, adminToken)).toBe(fixtureHash(FIXTURES.docx));
  });

  test.afterAll(async () => {
    test.setTimeout(180_000);
    const failures: string[] = [];
    const step = async (label: string, fn: () => Promise<unknown>) => {
      try {
        await fn();
      } catch (e) {
        failures.push(`${label}: ${e instanceof Error ? e.message : String(e)}`);
      }
    };
    // PHOENIX GAP: spaces and packs cannot be deleted.
    if (scenario) await step('scenario', () => TestScenarioFactory.cleanUpBaseScenario(scenario!));
    if (failures.length) throw new Error(`teardown left entities behind:\n${failures.join('\n')}`);
  });

  test('DT-1 — US1-S1: a document template is created in the browser from an uploaded doc.pdf; the saved template carries those bytes', async ({
    page,
  }) => {
    test.setTimeout(150_000);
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

    await fillTemplateForm(dialog, {
      displayName: NAMES.pdfTemplate,
      description: 'Contract template for every initiative (QA, client-web#10423).',
      tags: ['toolbox'],
    });
    await dialog.getByRole('textbox', { name: 'Title' }).fill(`${NAMES.pdfTemplate} post`);
    await selectFraming(page, dialog, 'Document');

    // The upload zone: a real file goes in, the staged name shows, with a remove control.
    await dialog.locator('input[type="file"]').setInputFiles(FIXTURES.pdf);
    await expect(dialog.getByText('doc.pdf', { exact: true })).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Remove file', exact: true })).toBeVisible();
    await expect(dialog.getByRole('alert')).toHaveCount(0);

    const save = dialog.getByRole('button', { name: 'Save', exact: true });
    await expect(save).toBeEnabled();
    await save.click();
    await expect(dialog).not.toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(NAMES.pdfTemplate, { exact: true }).first()).toBeVisible({ timeout: 15_000 });

    // AC1 through the browser's own multipart: type derived from the file, bytes equal the fixture.
    const doc = await templateDocByName(scenario!.space.templateSetId, NAMES.pdfTemplate);
    expect(doc.documentType).toBe('PDF');
    expect(await bytesHash(doc.previewUrl, adminToken)).toBe(fixtureHash(FIXTURES.pdf));
  });

  test('DT-2 — R-12 / human check 2: the admin creates a post from the .docx template through Find Template; the post gets its own copy with the template\'s bytes', async ({
    page,
  }) => {
    test.setTimeout(150_000);
    const dialog = await applyTemplateFromFeed(page, NAMES.docxTemplate);
    // The template's callout title is prefilled and the Document framing is the one checked.
    await expect(dialog.getByRole('textbox', { name: 'Title', exact: true })).toHaveValue(NAMES.docxTemplate);
    await expect(dialog.getByRole('radio', { name: 'Document', exact: true })).toHaveAttribute('aria-checked', 'true');
    await dialog.getByRole('textbox', { name: 'Title', exact: true }).fill(NAMES.postByAdmin);
    await dialog.getByRole('button', { name: 'Post', exact: true }).click();
    await expect(dialog).not.toBeVisible({ timeout: 30_000 });

    const feed = page.getByRole('region', { name: 'Space content feed' });
    const heading = feed.getByRole('heading', { name: NAMES.postByAdmin, exact: true });
    await heading.scrollIntoViewIfNeeded();
    await expect(heading).toBeVisible();
    // A word-processing document post offers its editor.
    await expect(heading.locator('xpath=ancestor::*[2]').getByRole('button', { name: 'Open Document' }).first()).toBeVisible({
      timeout: 15_000,
    });

    const doc = await calloutDocByName(scenario!.space.collaboration.calloutsSetId, NAMES.postByAdmin);
    expect(doc.id).not.toBe(seeded.documentId);
    expect(doc.documentType).toBe('WORDPROCESSING');
    expect(await bytesHash(doc.previewUrl, adminToken)).toBe(fixtureHash(FIXTURES.docx));
    // The template itself is untouched by the apply.
    expect(await bytesHash(seeded.previewUrl, adminToken)).toBe(fixtureHash(FIXTURES.docx));
  });

  test('DT-3 — AC2 in the browser: a plain member applies the same template; three distinct documents, all the fixture\'s bytes', async ({
    browser,
  }) => {
    test.setTimeout(150_000);
    await viewAs(browser, SPACE_MEMBER, async page => {
      const dialog = await applyTemplateFromFeed(page, NAMES.docxTemplate);
      await dialog.getByRole('textbox', { name: 'Title', exact: true }).fill(NAMES.postByMember);
      await dialog.getByRole('button', { name: 'Post', exact: true }).click();
      await expect(dialog).not.toBeVisible({ timeout: 30_000 });
      const heading = page.getByRole('region', { name: 'Space content feed' }).getByRole('heading', { name: NAMES.postByMember, exact: true });
      await heading.scrollIntoViewIfNeeded();
      await expect(heading).toBeVisible();
    });
    const byAdmin = await calloutDocByName(scenario!.space.collaboration.calloutsSetId, NAMES.postByAdmin);
    const byMember = await calloutDocByName(scenario!.space.collaboration.calloutsSetId, NAMES.postByMember);
    expect(new Set([seeded.documentId, byAdmin.id, byMember.id]).size).toBe(3);
    expect(await bytesHash(byMember.previewUrl, adminToken)).toBe(fixtureHash(FIXTURES.docx));
  });

  test('DT-4 — R-11 / human check 4, the toolbox route: a template in an innovation pack is applied from a space on another account by a non-member of the pack\'s owner', async () => {
    test.setTimeout(180_000);
    // PHOENIX GAP: the toolbox route needs an organisation-owned innovation pack holding a DOCUMENT template —
    // Phoenix creates neither organizations nor packs, and a DOCUMENT template needs a structural body.
    phoenixGap('PHOENIX GAP: innovation packs / organizations cannot be created; DOCUMENT templates cannot be seeded');
  });
});
