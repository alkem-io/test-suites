import {
  expect,
  type Browser,
  type BrowserContext,
  type Page,
  test,
} from '@playwright/test';
import {
  addToSpaceByInvitation,
  deleteIdentity,
  deletePost,
  readDocument,
  readFiles,
  registerTestUser,
  SpaceRole,
  TestUser,
  UniqueIDGenerator,
  type TestUserAccount,
} from '@alkemio/tests-lib';
import { createMemoPost } from '../content-editing/memo.helpers';
import { ensurePersonaState } from '../fixtures/authenticated-session.fixture';
import { grantCookieConsent } from '../helpers/cookies.helper';
import { must } from '../helpers/lib-actor.helper';
import {
  SpacePrivacyMode,
  TestScenarioFactory,
} from '../helpers/scenario.helper';

/**
 * workspace#087-memo-pdf-download — User Story 2 (P1):
 * "Access is enforced exactly like reading the memo".
 *
 * The download is `GET /api/private/rest/document/<memoId>/pdf`, served by the
 * file service (server-go cmd/file/document_pdf.go). A refusal is a bare
 * status with an empty body and an `X-Error-ID` reference: 401 without a
 * session, 404 for a memo that is unknown, malformed or not readable.
 *
 * AS1  a signed-in user who is not a member of the private Space gets the
 *      same answer as for an unknown memo from the download URL: 404 with no
 *      body (and, in the UI, no Download PDF button).
 * AS2  an anonymous visitor on a public Space's memo sees no Download PDF
 *      button, and the direct call answers 401.
 * AS3  a signed-in reader gets 404 for an unknown memo id, the answer AS1
 *      gets, and the same for a malformed id; an id that is not UUID-shaped
 *      is never routed to the download.
 * AS4  skipped: a memo that embeds an image from another memo's bucket cannot
 *      be seeded on this server (see the case).
 * AS5  READ, not membership, is the gate: the same signed-in non-member who is
 *      refused in AS1 downloads a PUBLIC Space's memo (button shown, 200 with
 *      the announced headers). This is AS1's positive control.
 * AS6  a download stores nothing and signs nothing: the Space and the memo
 *      hold the same files and the memo's content is the same version
 *      afterwards.
 *
 * "No render was started" for AS1/AS2/AS3 is a server-log observation; it is
 * not assertable from a browser, so this file asserts the refusal statuses and
 * the absence of a download only.
 *
 * Self-contained: registers two disposable users, seeds a PUBLIC Space P and a
 * PRIVATE Space S, each with one memo callout, through the API as the platform
 * admin, then walks the real UI and the real REST endpoint through the
 * gateway. afterAll deletes the callouts and the users' identities; the server
 * has no Space or user deletion, so those stay (every name is run-unique).
 */

const BASE = (process.env.ALKEMIO_BASE_URL || 'http://localhost:3400').replace(
  /\/$/,
  ''
);
const PDF = (memoId: string) =>
  `${BASE}/api/private/rest/document/${memoId}/pdf`;

const RUN = UniqueIDGenerator.getID();
type Persona = 'reader' | 'outsider';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type MemoFixture = {
  spaceId: string;
  calloutId: string;
  calloutName: string;
  calloutUrl: string;
  memoId: string;
};

/**
 * Everything this run creates that it can remove again, recorded the moment it
 * exists so the afterAll can undo a half-failed beforeAll.
 */
const created = {
  calloutIds: [] as string[],
  users: {} as Partial<Record<Persona, TestUserAccount>>,
};

const fixture = {
  privateMemo: null as unknown as MemoFixture,
  publicMemo: null as unknown as MemoFixture,
};

const emailOf = (persona: Persona): string => {
  const user = created.users[persona];
  if (!user) throw new Error(`${persona} was not registered`);
  return user.email;
};

/** A disposable, verified user that can sign in; never given a role by this call. */
async function registerPersona(persona: Persona, first: string) {
  created.users[persona] = await registerTestUser({
    email: `us2-${persona}-${RUN}@alkem.io`,
    name: { first, last: `Us2${RUN}` },
  });
}

/** A Space of the given privacy with one published memo callout, as the platform admin. */
async function seedSpaceWithMemo(
  privacy: SpacePrivacyMode,
  memoTitle: string,
  markdown: string
): Promise<MemoFixture> {
  const label = privacy.toLowerCase();
  const scenario = await TestScenarioFactory.createBaseScenario({
    name: `memo-pdf-us2-${label}`,
    space: { settings: { privacy: { mode: privacy } } },
  });
  const calloutName = `US2 ${label} memo ${RUN}`;
  const memo = await createMemoPost(
    scenario.space.id,
    calloutName,
    memoTitle,
    markdown,
    TestUser.GLOBAL_ADMIN
  );
  created.calloutIds.push(memo.calloutId);
  return {
    spaceId: scenario.space.id,
    calloutId: memo.calloutId,
    calloutName,
    calloutUrl: `${BASE}${new URL(memo.url, BASE).pathname}`,
    memoId: memo.memoId,
  };
}

/** Contexts opened by the walk; closed after every test, pass or fail. */
const openContexts: BrowserContext[] = [];

async function signIn(browser: Browser, persona: Persona): Promise<Page> {
  const context = await browser.newContext({
    viewport: { width: 1400, height: 900 },
    // The session cookie and cookie consent, so no banner renders over the pages.
    storageState: await ensurePersonaState(browser, emailOf(persona)),
  });
  openContexts.push(context);
  return context.newPage();
}

async function anonymousPage(browser: Browser): Promise<Page> {
  const context = await browser.newContext({
    viewport: { width: 1400, height: 900 },
  });
  openContexts.push(context);
  // Consent is seeded: no banner, and no fixed wait for one that never comes.
  await grantCookieConsent(context);
  return context.newPage();
}

/** GET the download URL with the page's own session; waits out a 429 busy-actor. */
async function getPdf(page: Page, memoId: string) {
  let status = 0;
  let headers: Record<string, string> = {};
  let bytes: Buffer = Buffer.alloc(0);
  await expect(async () => {
    const res = await page
      .context()
      .request.get(PDF(memoId), { failOnStatusCode: false });
    status = res.status();
    headers = res.headers();
    bytes = await res.body();
    expect(status, 'download is not capacity-limited').not.toBe(429);
  }).toPass({ intervals: [500, 1_000, 2_000], timeout: 30_000 });
  return { status, headers, bytes };
}

type PdfAnswer = Awaited<ReturnType<typeof getPdf>>;

/** What a refusal answers with, apart from the headers that differ on every answer. */
const refusal = (res: PdfAnswer) => ({
  status: res.status,
  body: res.bytes.toString('utf8'),
  contentType: res.headers['content-type'] ?? null,
  contentDisposition: res.headers['content-disposition'] ?? null,
});

const NOT_FOUND = {
  status: 404,
  body: '',
  contentType: null,
  contentDisposition: null,
};

/** A 404 carries its own reference number, an `X-Error-ID` that is a UUID. */
const expectErrorReference = (res: PdfAnswer) =>
  expect(
    UUID_RE.test(res.headers['x-error-id'] ?? ''),
    'the refusal carries a reference number'
  ).toBe(true);

/** Opens the callout dialog from its deep link, then the framing memo inside it. */
async function openMemo(page: Page, memo: MemoFixture) {
  await page.goto(memo.calloutUrl);
  // The memo is opened from the callout's own dialog: the Space page behind it
  // lists the same callout with its own "Open Memo".
  const calloutDialog = page.getByRole('dialog', {
    name: memo.calloutName,
    exact: true,
  });
  await expect(calloutDialog).toBeVisible({ timeout: 60_000 });
  await calloutDialog.getByRole('button', { name: 'Open Memo' }).click();
  await expect(page.locator('.ProseMirror').first()).toBeVisible({
    timeout: 45_000,
  });
}

/**
 * Undoes what this run can undo: the callouts (with their memos), then the
 * disposable users' identities. Every step is attempted; any failure fails the
 * hook.
 *
 * PHOENIX GAP: the server has no Space deletion, so the two Spaces this walk
 * seeds (one public, one private, run-unique names) stay behind, as do the
 * Spaces of every other walk that seeds through TestScenarioFactory.
 */
async function teardown() {
  const failures: string[] = [];
  const attempt = async (what: string, step: () => Promise<unknown>) => {
    try {
      await step();
    } catch (error) {
      failures.push(
        `${what}: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  };
  for (const id of created.calloutIds.splice(0).reverse()) {
    await attempt(`delete callout ${id}`, async () =>
      must(await deletePost(id, TestUser.GLOBAL_ADMIN), 'deletePost')
    );
  }
  for (const persona of Object.keys(created.users) as Persona[]) {
    const user = created.users[persona];
    delete created.users[persona];
    if (user) {
      await attempt(`delete identity ${persona}`, () =>
        deleteIdentity(user.identityId)
      );
    }
  }
  expect(failures, 'US2 teardown left fixtures behind').toEqual([]);
}

const fileIds = async (resourceId: string): Promise<string[]> => {
  const files = must(
    await readFiles(resourceId, TestUser.GLOBAL_ADMIN),
    `files of ${resourceId}`
  ).files;
  // One page holds every file of these fixtures; a second page would hide one.
  expect(files.pageInfo.hasNextPage, 'the file listing fits one page').toBe(
    false
  );
  return files.edges.map(edge => edge.node.id).sort();
};

/**
 * What a download could leave behind, read as the platform admin: the files
 * stored for the memo and anywhere in its Space (a stored PDF, a signing
 * preview or a signed copy would be one of them) and the memo's stored content.
 * The memo's signature records themselves are not read: the lib has no call
 * for `Document.attestations`.
 */
async function memoFootprint(memo: MemoFixture) {
  const node = must(
    await readDocument(memo.memoId, TestUser.GLOBAL_ADMIN),
    'memo footprint'
  ).node as {
    contentVersion?: number;
    contentFile?: { id: string } | null;
  } | null;
  if (node?.contentVersion === undefined) {
    throw new Error(`memo ${memo.memoId} is not readable`);
  }
  return {
    spaceFileIds: await fileIds(memo.spaceId),
    memoFileIds: await fileIds(memo.memoId),
    contentVersion: node.contentVersion,
    contentFileId: node.contentFile?.id ?? null,
  };
}

/** The UTC days the server may stamp a request with: it can straddle midnight. */
async function withUtcDays<T>(fn: () => Promise<T>) {
  const day = () => new Date().toISOString().slice(0, 10);
  const before = day();
  const result = await fn();
  const after = day();
  return { result, days: before === after ? [before] : [before, after] };
}

const downloadButton = (page: Page) =>
  page.getByRole('button', { name: /download pdf/i });

test.describe.configure({ mode: 'serial' });

test.describe(
  'US2 — memo PDF download access control',
  { tag: ['@forge-acceptance'] },
  () => {
    // Provisioning and a PDF render per walk need more than the long tier's
    // 180 s. beforeAll/afterAll run on the project timeout, so they set it too.
    const WALK_TIMEOUT_MS = 300_000;
    test.setTimeout(WALK_TIMEOUT_MS);

    test.afterEach(async () => {
      await Promise.all(openContexts.splice(0).map(context => context.close()));
    });

    test.afterAll(async () => {
      test.setTimeout(WALK_TIMEOUT_MS);
      await teardown();
    });

    test.beforeAll(async () => {
      test.setTimeout(WALK_TIMEOUT_MS);
      await registerPersona('reader', 'Rita');
      // Registered, but never given a role anywhere.
      await registerPersona('outsider', 'Otto');

      // P is PUBLIC: anyone may read its memo.
      fixture.publicMemo = await seedSpaceWithMemo(
        SpacePrivacyMode.Public,
        `Public memo ${RUN}`,
        'Public memo text.'
      );

      // S is PRIVATE; the reader is a member (invited by the admin, accepted),
      // the outsider is not.
      fixture.privateMemo = await seedSpaceWithMemo(
        SpacePrivacyMode.Private,
        `Board decision ${RUN}`,
        'Decision text with a link.'
      );
      const reader = created.users.reader!;
      await addToSpaceByInvitation(
        fixture.privateMemo.spaceId,
        { id: reader.id, actor: { session: reader.session } },
        [SpaceRole.MEMBER],
        TestUser.GLOBAL_ADMIN
      );
    });

    test('AS1 — a signed-in non-member is refused', async ({ browser }) => {
      // Precondition: the memo exists and a member downloads it, so the 404
      // below is the outsider's refusal and not a broken fixture.
      const reader = await signIn(browser, 'reader');
      const allowed = await getPdf(reader, fixture.privateMemo.memoId);
      expect(
        {
          status: allowed.status,
          contentType: allowed.headers['content-type'],
          start: allowed.bytes.subarray(0, 5).toString(),
        },
        'a member downloads the private memo as a PDF'
      ).toEqual({ status: 200, contentType: 'application/pdf', start: '%PDF-' });

      const outsider = await signIn(browser, 'outsider');

      // Refused exactly like an unknown memo (AS3): a bare 404, nothing of the memo.
      const res = await getPdf(outsider, fixture.privateMemo.memoId);
      expect(refusal(res)).toEqual(NOT_FOUND);
      expectErrorReference(res);

      // The private memo's page offers the outsider no Download PDF either.
      await outsider.goto(fixture.privateMemo.calloutUrl);
      // Wait for the refusal to render before asserting absences: the client
      // shows the redirect-to-nearest-page dialog (or "Access Restricted" when
      // no ancestor is offered). Without this the zero counts pass on a blank page.
      await expect(
        outsider
          .getByText('We are redirecting you...', { exact: true })
          .or(
            outsider.getByRole('heading', {
              name: 'Access Restricted',
              exact: true,
            })
          )
          .first()
      ).toBeVisible({ timeout: 30_000 });
      await expect(outsider.locator('.ProseMirror')).toHaveCount(0);
      await expect(downloadButton(outsider)).toHaveCount(0);
    });

    test('AS2 — an anonymous visitor sees no Download PDF and gets 401', async ({
      browser,
    }) => {
      const anonymous = await anonymousPage(browser);
      await openMemo(anonymous, fixture.publicMemo);
      // The memo is open and readable, yet no download is offered.
      await expect(anonymous.locator('.ProseMirror').first()).toContainText(
        'Public memo text.'
      );
      await expect(downloadButton(anonymous)).toHaveCount(0);

      const publicCall = await getPdf(anonymous, fixture.publicMemo.memoId);
      expect(refusal(publicCall)).toEqual({ ...NOT_FOUND, status: 401 });
      const privateCall = await getPdf(anonymous, fixture.privateMemo.memoId);
      expect(refusal(privateCall)).toEqual({ ...NOT_FOUND, status: 401 });
    });

    test('AS3 — an unknown id and a malformed id are 404, like a refused memo', async ({
      browser,
    }) => {
      const reader = await signIn(browser, 'reader');

      const unknown = await getPdf(
        reader,
        '00000000-0000-4000-8000-000000000000'
      );
      expect(refusal(unknown)).toEqual(NOT_FOUND);
      expectErrorReference(unknown);
      // The same answer AS1's refused non-member gets.
      const outsider = await signIn(browser, 'outsider');
      const refused = await getPdf(outsider, fixture.privateMemo.memoId);
      expect(refusal(refused)).toEqual(refusal(unknown));

      // UUID-shaped (so the gateway routes it to the download) but not a UUID.
      const malformed = await getPdf(reader, '0'.repeat(36));
      expect(refusal(malformed)).toEqual(NOT_FOUND);
      expectErrorReference(malformed);

      // The gateway routes only a UUID-shaped id to the download; any other
      // path is not a download at all.
      const unrouted = await getPdf(reader, 'not-a-uuid');
      expect(unrouted.headers['content-type'] ?? '').not.toContain(
        'application/pdf'
      );
      expect(unrouted.headers['content-disposition']).toBeUndefined();
      expect(unrouted.bytes.subarray(0, 5).toString()).not.toBe('%PDF-');
    });

    test("AS4 — an image from another memo's bucket makes the memo not exportable (422)", async () => {
      test.skip(
        true,
        "The fixture cannot be seeded: creating a memo from markdown that names another memo's image stores the memo's own copy of it (or refuses when the author may not read it), so no memo holds a reference into another bucket; the 422 answer is covered by server-go cmd/file/document_pdf_test.go"
      );
    });

    test('AS5 — READ, not membership: a signed-in non-member downloads a PUBLIC Space memo (200, announced headers)', async ({
      browser,
    }) => {
      const outsider = await signIn(browser, 'outsider');
      const slug = `public-memo-${RUN.toLowerCase()}`;

      // UI: the outsider is offered the button on a memo they may read, and
      // the saved file carries the server's name.
      await openMemo(outsider, fixture.publicMemo);
      await expect(outsider.locator('.ProseMirror').first()).toContainText(
        'Public memo text.'
      );
      const saved = await withUtcDays(async () => {
        const downloadEvent = outsider.waitForEvent('download');
        await downloadButton(outsider).click();
        return (await downloadEvent).suggestedFilename();
      });
      expect(saved.days.map(day => `${slug}-${day}.pdf`)).toContain(
        saved.result
      );

      // REST: the 200 contract.
      const { result: res, days } = await withUtcDays(() =>
        getPdf(outsider, fixture.publicMemo.memoId)
      );
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toBe('application/pdf');
      expect(
        days.map(day => `attachment; filename="${slug}-${day}.pdf"`)
      ).toContain(res.headers['content-disposition']);
      expect(res.headers['cache-control']).toBe('private, no-store');
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.bytes.subarray(0, 5).toString()).toBe('%PDF-');
    });

    test('AS6 — a download stores nothing and signs nothing', async ({
      browser,
    }) => {
      const outsider = await signIn(browser, 'outsider');
      const before = await memoFootprint(fixture.publicMemo);
      // Precondition: the listings show the memo's stored files, so a new one would show too.
      expect(before.memoFileIds.length).toBeGreaterThan(0);
      expect(before.spaceFileIds).toEqual(
        expect.arrayContaining(before.memoFileIds)
      );
      expect(before.contentFileId).not.toBeNull();

      const res = await getPdf(outsider, fixture.publicMemo.memoId);
      expect(res.status).toBe(200);

      // A stored PDF, a signing preview or a signed copy would land as a file
      // of the memo; a download leaves the files and the content untouched.
      expect(await memoFootprint(fixture.publicMemo)).toEqual(before);
    });
  }
);
