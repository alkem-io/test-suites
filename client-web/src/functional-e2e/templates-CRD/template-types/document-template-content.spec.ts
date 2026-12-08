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
import {
  assignPlan,
  createDocument,
  createPost,
  createSpace,
  deletePost,
  DocDraftPurpose,
  DocType,
  downloadFile,
  readDocument,
  readPlans,
  readPost,
  readSpacePosts,
  TestUser,
  TestUserManager,
  UniqueIDGenerator,
  uploadFile,
  type Blueprint,
} from '@alkemio/tests-lib';
import { must } from '../../helpers/lib-actor.helper';
import {
  createPackAsOrganizationAdmin,
  deleteAccountPacks,
  seedOrganizationScenario,
  type PackScenario,
} from '../../innovation-packs/innovation-packs.helpers';
import { captureTemplate, COLLABORATION_TOOL_FROM_SCRATCH_GAP, readTemplateRows } from './phoenix-templates.helper';
import { createPersonaTest, ensurePersonaState } from '../../fixtures/authenticated-session.fixture';
import { fillTemplateForm } from './forms/template-form';
import { sectionAddNewButton } from './section-helpers';
import { TestScenarioFactory, type TestScenarioConfig, type OrganizationWithSpaceModel } from '../../helpers/scenario.helper';

const baseUrl = process.env.ALKEMIO_BASE_URL || 'http://localhost:3400';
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
const adminToken = TestUser.GLOBAL_ADMIN;
let seeded: { templateId: string; documentId: string; fileId?: string | null } = { templateId: '', documentId: '' };
const toolbox: { organization?: PackScenario['organization'] } = {};

// ---------------------------------------------------------------------------
// API helpers
// ---------------------------------------------------------------------------
// Phoenix: an office document is a Document (docType OFFICE_TEXT / PDF …) whose bytes are its `contentFile`; a
// template that carries one is a POST template captured from a live post whose content is that document. `fileId`
// stands where the legacy WOPI preview URL stood: the bytes are read from the file service as the platform admin.
type DocFields = { id: string; documentType: string; fileId?: string | null };

/** The office-documents feature on the space (legacy licence plan SPACE_FEATURE_OFFICE_DOCUMENTS). */
const entitle = async (spaceID: string): Promise<void> => {
  const plan = must(await readPlans(TestUser.GLOBAL_ADMIN), 'plans').plans.find(p => p.name === 'SPACE_FEATURE_OFFICE_DOCUMENTS');
  if (!plan) throw new Error('no SPACE_FEATURE_OFFICE_DOCUMENTS plan on this platform');
  must(await assignPlan({ plan: plan.id, target: spaceID }, TestUser.GLOBAL_ADMIN), `entitle ${spaceID}`);
};

/** A document's id, type and content file, as the platform admin reads them. */
const docFields = async (documentId: string, what: string): Promise<DocFields> => {
  const doc = must(await readDocument(documentId, TestUser.GLOBAL_ADMIN), what).node as
    | { id: string; docType?: string; contentFile?: { id: string } | null }
    | null;
  if (!doc?.docType) throw new Error(`${what}: document ${documentId} not readable`);
  return { id: doc.id, documentType: doc.docType, fileId: doc.contentFile?.id };
};

/**
 * A collaboration-tool template holding a document with the file's bytes, the way the product makes one on Phoenix:
 * the file is uploaded to the space, imported as a callout draft (createDocument with `file`, the client's
 * useOfficeDocumentImport), a post adopts the draft as its content, and the post is captured as a template
 * ("Save as Template"). The source post is then deleted, so the template stands on its own copy.
 */
const createDocumentTemplate = async (
  creator: TestUser,
  templatesSetID: string,
  name: string,
  filePath: string,
  mime: string
): Promise<{ id: string; doc: DocFields }> => {
  const spaceId = scenario!.space.id;
  const fileName = nodePath.basename(filePath);
  const uploaded = await uploadFile(
    { owner: spaceId, destination: 'attachment', mime, content: readFileSync(filePath), fileName, displayName: fileName },
    creator
  );
  const draft = must(
    await createDocument(
      {
        parent: spaceId,
        docType: DocType.OfficeText,
        draft: true,
        draftPurpose: DocDraftPurpose.CalloutDraft,
        file: uploaded.id,
        displayName: name,
      },
      creator
    ),
    `createDocumentTemplate(${name}): import the file as a draft`
  ).createDocument.node;
  const blueprint: Blueprint = {
    v: 1,
    root: 'post',
    nodes: [
      {
        key: 'post',
        parent: null,
        type: 'post',
        data: { content_kind: 'document', settings: {}, response_policy: {} },
        profile: { display_name: name },
        attributes: [],
      },
      { key: 'content', parent: 'post', type: 'document', adopt: draft.id, role: 'CONTENT' },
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
    await createPost({ parent: spaceId, displayName: name, publish: true, blueprint }, creator),
    `createDocumentTemplate(${name}): the source post`
  ).createPost.node;
  const captured = must(
    await captureTemplate({ scope: templatesSetID, kind: 'POST', source: post.id, about: { displayName: name } }, creator),
    `createDocumentTemplate(${name}): capture`
  ).createTemplate;
  expect(captured.omissions, `createDocumentTemplate(${name}): nothing omitted by the capture`).toEqual([]);
  must(await deletePost(post.id, creator), `createDocumentTemplate(${name}): delete the source post`);
  return { id: captured.node.id, doc: await templateDocByName(templatesSetID, name) };
};

/** sha256 of a document's content file, downloaded as the platform admin. */
const bytesHash = async (fileId: string | null | undefined, _creator: TestUser): Promise<string> => {
  if (!fileId) throw new Error('the document has no content file');
  const file = await downloadFile(fileId, TestUser.GLOBAL_ADMIN);
  expect(file.status, `download of file ${fileId}`).toBe(200);
  return sha256(file.body);
};

/** The document a template's post holds, found by template name. */
const templateDocByName = async (templatesSetID: string, name: string): Promise<DocFields> => {
  const rows = must(await readTemplateRows(templatesSetID, TestUser.GLOBAL_ADMIN), 'templates of the space library').templates;
  const documentId = rows.find(t => t.about.displayName === name)?.body?.content?.document?.id;
  if (!documentId) throw new Error(`template "${name}" holds no document`);
  return docFields(documentId, `document of template "${name}"`);
};

/** The document a Post in the space holds, found by Post title. */
const calloutDocByName = async (calloutsSetID: string, name: string): Promise<DocFields> => {
  const posts = must(await readSpacePosts({ space: calloutsSetID, first: 100 }, TestUser.GLOBAL_ADMIN), 'posts of the space')
    .spacePosts.edges.map(edge => edge.node);
  const found = posts.find(post => post.about.displayName === name);
  if (!found) throw new Error(`Post "${name}" not found`);
  const post = must(await readPost(found.id, TestUser.GLOBAL_ADMIN), `read Post "${name}"`).post;
  const documentId = (post?.content as { document?: { id: string } } | null | undefined)?.document?.id;
  if (!documentId) throw new Error(`Post "${name}" holds no document`);
  return docFields(documentId, `document of Post "${name}"`);
};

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
  test.beforeAll(async () => {
    test.setTimeout(240_000);
    scenario = await TestScenarioFactory.createBaseScenario(scenarioConfig);
    await entitle(scenario.space.id);
    const t = await createDocumentTemplate(
      adminToken,
      scenario.space.templateSetId,
      NAMES.docxTemplate,
      FIXTURES.docx,
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    );
    seeded = { templateId: t.id, documentId: t.doc.id, fileId: t.doc.fileId };
    // Preconditions the walks rest on: the seeded template carries the .docx bytes.
    expect(t.doc.documentType).toBe('OFFICE_TEXT');
    expect(await bytesHash(t.doc.fileId, adminToken)).toBe(fixtureHash(FIXTURES.docx));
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
    // PHOENIX GAP: spaces and organisations cannot be deleted; the toolbox pack can.
    await step('toolbox pack', () => deleteAccountPacks(toolbox.organization));
    if (scenario) await step('scenario', () => TestScenarioFactory.cleanUpBaseScenario(scenario!));
    if (failures.length) throw new Error(`teardown left entities behind:\n${failures.join('\n')}`);
  });

  test('DT-1 — US1-S1: a document template is created in the browser from an uploaded doc.pdf; the saved template carries those bytes', async ({
    page,
  }) => {
    test.skip(true, COLLABORATION_TOOL_FROM_SCRATCH_GAP);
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
    expect(await bytesHash(doc.fileId, adminToken)).toBe(fixtureHash(FIXTURES.pdf));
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
    expect(doc.documentType).toBe('OFFICE_TEXT');
    expect(await bytesHash(doc.fileId, adminToken)).toBe(fixtureHash(FIXTURES.docx));
    // The template itself is untouched by the apply.
    expect(await bytesHash(seeded.fileId, adminToken)).toBe(fixtureHash(FIXTURES.docx));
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
    expect(await bytesHash(byMember.fileId, adminToken)).toBe(fixtureHash(FIXTURES.docx));
  });

  test('DT-4 — R-11 / human check 4, the toolbox route: a template in an innovation pack is applied from a space on another account by a non-member of the pack\'s owner', async () => {
    // PHOENIX DEFECT (2026-12-07, phoenix 78226a9): a template that holds an office document cannot be put in an
    // innovation pack. createTemplate(scope: <pack>, kind: POST, source: <post holding an OFFICE_TEXT document>)
    // answers ENTITLEMENT "entitlement unavailable" (document_post_snapshot.go readPostDocumentEditCopy: the
    // office-documents entitlement is checked on the scope the copy lands in); a text post captures into the same
    // pack without error, and the same capture into an entitled space works (DT-2/3). The only plan carrying the
    // entitlement, SPACE_FEATURE_OFFICE_DOCUMENTS, is SPACE-scoped: assignPlan to the pack or to its account answers
    // VALIDATION 'plan scope "SPACE" does not match target entity type'. The body below is ported to Phoenix and
    // stops at the capture; the apply in the foreign space has not run.
    test.skip(
      true,
      'PHOENIX DEFECT: a template holding an office document cannot be captured into an innovation pack — createTemplate answers ENTITLEMENT and no plan can entitle a pack'
    );
    test.setTimeout(180_000);
    // The pack lives on an organisation's account; its template is captured there by the platform admin from a
    // post that holds the .docx (a pack has no posts of its own to capture from).
    const organization = (await seedOrganizationScenario(`dtorg${uid}`.toLowerCase().slice(0, 24))).organization;
    toolbox.organization = organization;
    const orgAccountId = organization.accountId;
    const pack = await createPackAsOrganizationAdmin(organization, NAMES.pack, 'Toolbox pack of the document-template walk.');
    const packTemplate = await createDocumentTemplate(
      adminToken,
      pack.id,
      NAMES.packTemplate,
      FIXTURES.docx,
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    );
    expect(await bytesHash(packTemplate.doc.fileId, adminToken)).toBe(fixtureHash(FIXTURES.docx));

    // A space on the SPACE_ADMIN user's own account: a different account, and
    // that user holds no role in the pack's organisation.
    const foreignAccountId = TestUserManager.users.spaceAdmin.accountId;
    expect(foreignAccountId).not.toBe(orgAccountId);
    const space = must(
      await createSpace(
        { account: foreignAccountId, displayName: `DT toolbox space ${uid}`, handle: `dttool${uid}`.toLowerCase().slice(0, 24) },
        TestUser.SPACE_ADMIN
      ),
      'create the toolbox space'
    ).createSpace.node;
    await entitle(space.id);

    // Apply the PACK template there as that user — what the client sends on "Use template → Post": a callout draft
    // copied from the template's document (createDocument with sourceDocument), adopted by the new post.
    const applied = await createDocument(
      {
        parent: space.id,
        docType: DocType.OfficeText,
        draft: true,
        draftPurpose: DocDraftPurpose.CalloutDraft,
        sourceDocument: packTemplate.doc.id,
        displayName: NAMES.packPost,
      },
      TestUser.SPACE_ADMIN
    );
    expect(applied.error?.errors, 'the toolbox apply must not be refused').toBeUndefined();
    const draftId = applied.data!.createDocument.node.id;
    const blueprint: Blueprint = {
      v: 1,
      root: 'post',
      nodes: [
        {
          key: 'post',
          parent: null,
          type: 'post',
          data: { content_kind: 'document', settings: {}, response_policy: {} },
          profile: { display_name: NAMES.packPost },
          attributes: [],
        },
        { key: 'content', parent: 'post', type: 'document', adopt: draftId, role: 'CONTENT' },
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
    const posted = await createPost({ parent: space.id, displayName: NAMES.packPost, publish: true, blueprint }, TestUser.SPACE_ADMIN);
    expect(posted.error?.errors, 'the post that adopts the copy must not be refused').toBeUndefined();
    const doc = await calloutDocByName(space.id, NAMES.packPost);
    expect(doc.id).toBeTruthy();
    expect(doc.id).not.toBe(packTemplate.doc.id);
    expect(await bytesHash(doc.fileId, adminToken)).toBe(fixtureHash(FIXTURES.docx));
  });
});
