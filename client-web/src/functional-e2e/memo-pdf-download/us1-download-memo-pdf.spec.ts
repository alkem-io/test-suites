// spec: specs/087-memo-pdf-download/spec.md — User Story 1 (P1)
// workspace#087-memo-pdf-download, alkem-io/server#6660.
//
// A signed-in reader opens a memo in the CRD memo dialog, clicks "Download PDF"
// and the browser saves `<title-slug>-<YYYY-MM-DD UTC>.pdf` whose text is the
// memo's CURRENT content. Walked through the gateway with the real cookie
// session.
//
// On Phoenix the download is `GET /api/private/rest/document/<memoId>/pdf`,
// served by the file service from the collaboration service's HTML of the
// memo's current content (phoenix cmd/file/document_pdf.go, memo_pdf.go). The
// memos are seeded the way the client's create dialog does it (`createMemoPost`:
// a RICHTEXT draft with `initialMarkdown`, adopted by the post).
//
// Not reproduced here:
//  - US1-AS7 (document / signing_attempt counts unchanged) needs loopback DB
//    access, which the nightly harness does not have.
//  - the uploaded-image half of US1-AS3 needs a file upload into the memo;
//    the external-image half is asserted.
//  - a standalone memo outside any space: no UI route opens one.
import { expect, Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import {
  assignPlan,
  readPlans,
  readSpace,
  revokePlan,
  TestUser,
  TestUserManager,
  UniqueIDGenerator,
} from '@alkemio/tests-lib';
import { createPersonaTest } from '../fixtures/authenticated-session.fixture';
import { appendMemoParagraph } from '../content-editing/content-editing.helpers';
import { createMemoPost, memoDialog } from '../content-editing/memo.helpers';
import { must } from '../helpers/lib-actor.helper';
import { TestScenarioConfig, OrganizationWithSpaceModel, TestScenarioFactory } from '../helpers/scenario.helper';
import { openPersonaPage } from '../helpers/space-access.helper';

const SIGNING_PLAN_NAME = 'SPACE_FEATURE_MEMO_SIGNING';
const SIGNING_ENTITLEMENT = 'space-flag-memo-signing';
const uniqueId = UniqueIDGenerator.getID();
// Provisioning and a PDF render per walk need more than the long tier's 180 s.
const WALK_TIMEOUT_MS = 300_000;
const utcDay = () => new Date().toISOString().slice(0, 10);

const scenarioConfig: TestScenarioConfig = {
  name: 'memo-pdf-download-us1',
  space: {
    collaboration: { addTutorialCallouts: false, addPostCollectionCallout: false },
    community: {
      admins: [TestUser.SPACE_ADMIN],
      members: [TestUser.SPACE_ADMIN, TestUser.SPACE_MEMBER],
    },
  },
};

let baseScenario: OrganizationWithSpaceModel;
let planId = '';
/** The id of the plan assignment US1-AS6 made on the Space, revoked in afterAll. */
let planAssignmentId = '';
const test = createPersonaTest('space.member@alkem.io');

type Seeded = { calloutUrl: string; calloutName: string; title: string };
const seeded: Record<string, Seeded> = {};

const createMemoCallout = async (
  key: string,
  title: string,
  markdown: string
): Promise<void> => {
  const calloutName = `${key} ${uniqueId}`;
  const memo = await createMemoPost(baseScenario.space.id, calloutName, title, markdown, TestUser.GLOBAL_ADMIN);
  seeded[key] = { calloutUrl: memo.url, calloutName, title };
};

test.beforeAll(async () => {
  test.setTimeout(WALK_TIMEOUT_MS);
  baseScenario = await TestScenarioFactory.createBaseScenario(scenarioConfig);
  await createMemoCallout(
    'board',
    'Board decision — Q4',
    [
      'Decision text with emoji 🎉 and ==highlight== and a [link text](https://example.com).',
      '',
      '![external image](https://example.com/x.png)',
    ].join('\n')
  );
  await createMemoCallout('cyrillic', 'Решение', 'Cyrillic title memo body.');
  await createMemoCallout('punct', '!!! ??? ...', 'Punctuation title memo body.');
  // Profile display names are capped at 128 characters by the server, so the
  // longest seedable title is 128; 120 is still well past the 80-character slug cap.
  await createMemoCallout('long', 'A'.repeat(120), 'Very long title memo body.');
  await createMemoCallout('live', `Live memo ${uniqueId}`, 'Initial paragraph.');
  const plans = must(await readPlans(TestUser.GLOBAL_ADMIN), 'readPlans').plans;
  planId = plans.find(plan => plan.name === SIGNING_PLAN_NAME)?.id ?? '';
});

test.afterAll(async () => {
  test.setTimeout(WALK_TIMEOUT_MS);
  // The revocation is checked, but the house cleanup runs either way; a failed
  // revocation is raised only after it.
  let revokeFailure = '';
  try {
    if (planAssignmentId) {
      const revoked = await revokePlan(planAssignmentId, TestUser.GLOBAL_ADMIN);
      if (revoked.error) revokeFailure = JSON.stringify(revoked.error.errors);
    }
  } finally {
    await TestScenarioFactory.cleanUpBaseScenario(baseScenario);
  }
  if (revokeFailure) {
    throw new Error(`revoking ${SIGNING_PLAN_NAME} from Space ${baseScenario.space.id} failed: ${revokeFailure}`);
  }
});

const openMemo = async (page: Page, key: string) => {
  await page.goto(seeded[key].calloutUrl);
  // The callout deep link opens the callout detail dialog (named after the
  // callout). The memo must be opened from THAT dialog's "Open Memo" once it is
  // up, never from the first matching button on the page: the space page
  // behind it also lists the memo callouts with their own "Open Memo", and a
  // memo opened from there mounts BELOW the (lazily arriving) callout dialog,
  // which then hides it from assistive tech — nameless dialog, nameless
  // "Download PDF" (nightlies 2026-10-22 and 2026-10-27 on test-alkem.io).
  const calloutDialog = page.getByRole('dialog', { name: seeded[key].calloutName, exact: true });
  await expect(calloutDialog).toBeVisible();
  await calloutDialog.getByRole('button', { name: 'Open Memo' }).click();
  // The memo dialog has no name on Phoenix today (CLIENT DEFECT, see `memoDialog`): the legacy walk located it by
  // the memo's own title, `getByRole('dialog', { name: seeded[key].title, exact: true })`.
  const dialog = memoDialog(page);
  await expect(dialog).toBeVisible();
  return dialog;
};

/** The memo download as the client requests it (client-web useMemoPdfDownload › memoPdfDownloadPath). */
const PDF_REQUEST = /\/api\/private\/rest\/document\/[^/]+\/pdf$/;

const download = async (page: Page, savePath: string) => {
  const button = page.getByRole('button', { name: /download pdf/i });
  await expect(button).toBeEnabled();
  // Phoenix answers the render in tens of milliseconds, less than one poll of the busy state (seen 2026-12-07: the
  // button was back to idle before its first read). The request is therefore held at the browser until the busy state
  // has been read, then let through unchanged: "busy until it arrives" is asserted on a request that is still out.
  let release: () => void = () => undefined;
  const held = new Promise<void>(resolve => {
    release = resolve;
  });
  await page.route(PDF_REQUEST, async route => {
    await held;
    await route.continue();
  });
  try {
    const downloadPromise = page.waitForEvent('download');
    await button.click();
    // Busy = announced AND inert, so a second click cannot start a second render.
    await expect(button).toHaveAttribute('aria-busy', 'true');
    await expect(button).toBeDisabled();
    release();
    const file = await downloadPromise;
    await file.saveAs(savePath);
    await expect(button).toHaveAttribute('aria-busy', 'false');
    await expect(button).toBeEnabled();
    return { name: file.suggestedFilename(), bytes: fs.readFileSync(savePath) };
  } finally {
    release();
    await page.unroute(PDF_REQUEST);
  }
};

/**
 * Runs a poppler tool on the saved PDF. A missing binary FAILS the test: these
 * reads are the only oracle for the content ACs, and a skipped oracle proves
 * nothing (install `poppler-utils`; the nightly workflow does).
 */
const poppler = (tool: 'pdftotext' | 'pdffonts', args: string[]): string => {
  try {
    return execFileSync(tool, args, { encoding: 'utf8' });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new Error(`${tool} is required for the memo PDF content checks: install poppler-utils`);
    }
    throw error;
  }
};
const pdfText = (path: string): string => poppler('pdftotext', ['-layout', path, '-']);
/** `pdffonts` rows: font name and whether it is embedded ("emb" is 5th from the end). */
const pdfFonts = (path: string): { name: string; embedded: boolean }[] =>
  poppler('pdffonts', [path])
    .split('\n')
    .slice(2)
    .filter(line => line.trim())
    .map(line => {
      const cols = line.trim().split(/\s+/);
      return { name: cols[0], embedded: cols[cols.length - 5] === 'yes' };
    });

/** The UTC days the server may have stamped a download with: the request can straddle midnight. */
const downloadDays = async <T>(fn: () => Promise<T>): Promise<{ result: T; days: string[] }> => {
  const before = utcDay();
  const result = await fn();
  const after = utcDay();
  return { result, days: before === after ? [before] : [before, after] };
};

// Sonner marks the variant on the toast element (`data-type`); it carries no status role.
const errorToast = (page: Page) =>
  page.locator('[data-sonner-toast][data-type="error"], [data-sonner-toast][data-type="warning"]');

test.describe('US1 — a reader downloads a memo as PDF', () => {
  test.setTimeout(WALK_TIMEOUT_MS);

  test('US1-AS1 @forge-acceptance — saves <slug>-<today UTC>.pdf, busy until it arrives, no error toast, within 10 s', async ({ page }, testInfo) => {
    await openMemo(page, 'board');
    const started = Date.now();
    const {
      result: { name, bytes },
      days,
    } = await downloadDays(() => download(page, testInfo.outputPath('as1.pdf')));
    expect(Date.now() - started).toBeLessThanOrEqual(10_000);
    expect(days.map(day => `board-decision-q4-${day}.pdf`)).toContain(name);
    expect(bytes.subarray(0, 5).toString()).toBe('%PDF-');
    await expect(errorToast(page)).toHaveCount(0);
  });

  test('US1-AS2 @forge-acceptance — the button is on the callout framing / contribution dialog for an authenticated reader', async ({ page }, testInfo) => {
    const dialog = await openMemo(page, 'board');
    await expect(dialog.getByRole('button', { name: /download pdf/i })).toBeVisible();
    const { name } = await download(page, testInfo.outputPath('as2.pdf'));
    expect(name).toMatch(/^[a-z0-9-]+-\d{4}-\d{2}-\d{2}\.pdf$/);
  });

  test('US1-AS3 @forge-acceptance — mark, emoji, link text and a labelled external-image link; no header, no "sign" wording', async ({ page }, testInfo) => {
    await openMemo(page, 'board');
    const path = testInfo.outputPath('as3.pdf');
    const { bytes } = await download(page, path);
    const text = pdfText(path);
    expect(text).toContain('highlight');
    // The ==mark== was parsed into a mark, not printed as literal markdown.
    expect(text).not.toContain('==');
    expect(text).toContain('link text');
    // ...and "link text" is a live link to its target, not just its words.
    expect(bytes.includes(Buffer.from('/URI (https://example.com)'))).toBe(true);
    expect(text).toContain('🎉');
    expect(text).toContain('external image');
    expect(text).not.toMatch(/sign/i);
    expect(text).not.toContain('Board decision');
    expect(bytes.includes(Buffer.from('/URI (https://example.com/x.png)'))).toBe(true);
    // Fonts travel with the file, and the emoji is drawn by an emoji font
    // rather than a missing-glyph box.
    const fonts = pdfFonts(path);
    expect(fonts.length).toBeGreaterThan(0);
    expect(fonts.filter(font => !font.embedded)).toEqual([]);
    expect(fonts.some(font => /emoji/i.test(font.name))).toBe(true);
  });

  test('US1-AS4 @forge-acceptance — a paragraph typed by another collaborator is in the PDF (live read)', async ({ page, browser }, testInfo) => {
    // A scenario Space has no memo multi-user entitlement, so only the FIRST
    // connection to the memo may edit; everyone after it is a read-only viewer.
    // The collaborator therefore opens the memo first and types; the reader
    // joins the same live room afterwards and downloads.
    //
    // The collaborator is the Space admin in its own browser context (own cookie jar).
    const collab = await openPersonaPage(browser, TestUserManager.users.spaceAdmin.email);
    try {
      const collabDialog = await openMemo(collab.page, 'live');
      const marker = `LIVE-${Date.now().toString(36)}`;
      const editor = collabDialog.locator('.ProseMirror').first();
      await expect(editor).toHaveAttribute('contenteditable', 'true');
      await appendMemoParagraph(collab.page, editor, `New paragraph ${marker}.`);
      // Precondition: the collaborator really edited the memo.
      await expect(editor).toContainText(marker);

      // The reader joins while the collaborator is still in the room.
      const dialog = await openMemo(page, 'live');
      await expect(dialog.locator('.ProseMirror').first()).toContainText(marker, { timeout: 15_000 });
      const path = testInfo.outputPath('as4.pdf');
      await download(page, path);
      expect(pdfText(path)).toContain(marker);
    } finally {
      await collab.close();
    }
  });

  test('US1-AS5 @forge-acceptance — non-Latin / punctuation-only titles fall back to memo-<date>.pdf; a 120-char title yields an 80-char slug', async ({ page }, testInfo) => {
    for (const key of ['cyrillic', 'punct']) {
      await openMemo(page, key);
      const {
        result: { name },
        days,
      } = await downloadDays(() => download(page, testInfo.outputPath(`as5-${key}.pdf`)));
      expect(days.map(day => `memo-${day}.pdf`)).toContain(name);
    }
    await openMemo(page, 'long');
    const {
      result: { name },
      days,
    } = await downloadDays(() => download(page, testInfo.outputPath('as5-long.pdf')));
    expect(days.map(day => `${'a'.repeat(80)}-${day}.pdf`)).toContain(name);
  });

  test('US1-AS6 @forge-acceptance — Download PDF is present with and without the signing entitlement', async ({ page }, testInfo) => {
    expect(planId, `license plan ${SIGNING_PLAN_NAME} exists on this stack`).not.toBe('');
    const signingEnabled = async (): Promise<boolean> => {
      const space = must(await readSpace(baseScenario.space.id, TestUser.GLOBAL_ADMIN), 'readSpace').node as {
        entitlements?: { name: string }[] | null;
      } | null;
      return (space?.entitlements ?? []).some(entitlement => entitlement.name === SIGNING_ENTITLEMENT);
    };
    // Precondition: the "without" half really runs without the entitlement.
    expect(await signingEnabled()).toBe(false);
    const dialog = await openMemo(page, 'board');
    await expect(dialog.getByRole('button', { name: /download pdf/i })).toBeVisible();
    const noEntitlement = await download(page, testInfo.outputPath('as6-off.pdf'));
    expect(noEntitlement.bytes.subarray(0, 5).toString()).toBe('%PDF-');

    const assigned = await assignPlan({ plan: planId, target: baseScenario.space.id }, TestUser.GLOBAL_ADMIN);
    if (!assigned.error) planAssignmentId = assigned.data?.assignPlan.id ?? '';
    expect(assigned.error).toBeUndefined();
    await expect.poll(signingEnabled, { timeout: 30_000 }).toBe(true);
    const entitledDialog = await openMemo(page, 'board');
    await expect(entitledDialog.getByRole('button', { name: /download pdf/i })).toBeVisible();
    const entitled = await download(page, testInfo.outputPath('as6-on.pdf'));
    expect(entitled.bytes.subarray(0, 5).toString()).toBe('%PDF-');
  });
});
