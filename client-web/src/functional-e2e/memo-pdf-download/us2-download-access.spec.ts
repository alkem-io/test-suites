import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import {
  expect,
  type Browser,
  type BrowserContext,
  type Page,
  test,
} from '@playwright/test';
import { type GraphqlActor, type GraphqlResult } from '@alkemio/tests-lib';
import { phoenixGap, type LegacyAny } from './phoenix-gap';

/**
 * NOT PORTED (2026-12-07). The reason this walk was skipped with is no longer true: Phoenix serves the memo PDF at
 * `GET /api/private/rest/document/<memoId>/pdf` and memo editor sessions open (US1 runs on both). What is left is
 * the port: the fixtures below are still the legacy callout / space / user API (the stand-ins that follow), and the
 * refusals this walk pins are the legacy server's (a JSON body with `code: FORBIDDEN_POLICY`, 400 for a malformed
 * id), where Phoenix answers bare statuses (phoenix cmd/file/document_pdf.go › pdfFailure: 401, 404, 422, 501, 503).
 * Not in the nightly project (its testMatch names US1 only).
 */
const MEMO_PDF_GAP = 'NOT PORTED: Phoenix serves the memo PDF today (GET /api/private/rest/document/<memoId>/pdf, see US1), but this walk still seeds through the legacy callout/space/user API and pins the legacy refusal bodies; it needs a port, not a server change';
// Legacy stand-ins (this walk's fixtures are the legacy callout/space/user API; see MEMO_PDF_GAP).
const applyForEntryRoleOnRoleSet: (...args: LegacyAny[]) => Promise<GraphqlResult<LegacyAny>> = phoenixGap('applyForEntryRoleOnRoleSet', 'legacy lib call');
const createCalloutWithData: (...args: LegacyAny[]) => Promise<GraphqlResult<LegacyAny>> = phoenixGap('createCalloutWithData', 'legacy lib call');
const createContributionOnCallout: (...args: LegacyAny[]) => Promise<GraphqlResult<LegacyAny>> = phoenixGap('createContributionOnCallout', 'legacy lib call');
const createSpaceOnAccount: (...args: LegacyAny[]) => Promise<GraphqlResult<LegacyAny>> = phoenixGap('createSpaceOnAccount', 'legacy lib call');
const deleteCallout: (...args: LegacyAny[]) => Promise<GraphqlResult<LegacyAny>> = phoenixGap('deleteCallout', 'legacy lib call');
const deleteSpace: (...args: LegacyAny[]) => Promise<GraphqlResult<LegacyAny>> = phoenixGap('deleteSpace', 'legacy lib call');
const deleteUser: (...args: LegacyAny[]) => Promise<GraphqlResult<LegacyAny>> = phoenixGap('deleteUser', 'legacy lib call');
const eventOnApplication: (...args: LegacyAny[]) => Promise<GraphqlResult<LegacyAny>> = phoenixGap('eventOnApplication', 'legacy lib call');
const readMemoDocuments: (...args: LegacyAny[]) => Promise<GraphqlResult<LegacyAny>> = phoenixGap('readMemoDocuments', 'legacy lib call');
const readMyUser: (...args: LegacyAny[]) => Promise<GraphqlResult<LegacyAny>> = phoenixGap('readMyUser', 'legacy lib call');
const readSpaceRefs: (...args: LegacyAny[]) => Promise<GraphqlResult<LegacyAny>> = phoenixGap('readSpaceRefs', 'legacy lib call');
const updateCalloutVisibility: (...args: LegacyAny[]) => Promise<GraphqlResult<LegacyAny>> = phoenixGap('updateCalloutVisibility', 'legacy lib call');
const uploadFileOnStorageBucket: (...args: LegacyAny[]) => Promise<LegacyAny> = phoenixGap('uploadFileOnStorageBucket', 'legacy lib call');
const CalloutContributionType: Record<string, string> = new Proxy({}, { get: (_t, name) => String(name) });
const CalloutFramingType: Record<string, string> = new Proxy({}, { get: (_t, name) => String(name) });
const CalloutVisibility: Record<string, string> = new Proxy({}, { get: (_t, name) => String(name) });

import { grantCookieConsent } from '../helpers/cookies.helper';
import { must, NOT_AVAILABLE_MESSAGE } from '../helpers/lib-actor.helper';
import { loginViaCrd } from '../helpers/login.helper';
import { SpacePrivacyMode } from '../helpers/scenario.helper';

/**
 * workspace#087-memo-pdf-download — User Story 2 (P1):
 * "Access is enforced exactly like reading the memo".
 *
 * AS1  a signed-in user who is not a member of the private Space gets the
 *      same answer as for an unknown memo from the download URL: 404 with the
 *      generic FORBIDDEN_POLICY body (and, in the UI, no Download PDF button).
 * AS2  an anonymous visitor on a public Space's memo sees no Download PDF
 *      button, and the direct call answers 401.
 * AS3  a signed-in reader gets 404 for an unknown memo id, with the body AS1
 *      gets, and 400 for a malformed one.
 * AS4  a memo the reader may read that embeds an image from another memo's
 *      bucket is refused as not exportable: 422 with the neutral message, the
 *      "too large / cannot be exported" toast, the memo stays open and
 *      readable, and no file is downloaded.
 * AS5  READ, not membership, is the gate: the same signed-in non-member who is
 *      refused in AS1 downloads a PUBLIC Space's memo (button shown, 200 with
 *      the announced headers). This is AS1's positive control.
 * AS6  a download stores nothing and signs nothing: the memo's bucket holds
 *      the same documents and the memo has no signed copy afterwards.
 *
 * "No render was started" for AS1/AS2/AS3 is a server-log observation (a
 * rejected request never logs a "Memo PDF render completed" line); it is not
 * assertable from a browser, so this file asserts the refusal statuses and the
 * absence of a download only.
 *
 * Self-contained: provisions its own Kratos identities (admin API), a PUBLIC
 * Space P and a PRIVATE Space S (holding the memo under test and a second memo
 * whose bucket owns the embedded image) through the non-interactive GraphQL
 * endpoint, then walks the real UI and the real REST endpoint through the
 * gateway. Everything it creates is deleted again in afterAll (Spaces supplied
 * through the env vars are left alone). An image READ denial (same bucket, no
 * READ) maps to the same 422 in MemoPdfDownloadService; it has unit coverage
 * and is not re-created here.
 *
 * Environment (defaults suit the local forge stack; the file self-skips without
 * KRATOS_ADMIN_URL):
 *   ALKEMIO_BASE_URL        http://localhost:3400
 *   KRATOS_ADMIN_URL        Kratos ADMIN base, e.g. http://localhost:34515
 *   ALKEMIO_ADMIN_EMAIL     admin@alkem.io
 *   ALKEMIO_ADMIN_PASSWORD  the platform admin's password
 *   US2_PUBLIC_SPACE_ID     (optional) existing PUBLIC Space to use as P
 *   US2_PRIVATE_SPACE_ID    (optional) existing PRIVATE Space to use as S
 */

const BASE = (process.env.ALKEMIO_BASE_URL || 'http://localhost:3400').replace(
  /\/$/,
  ''
);
const KRATOS_ADMIN = (process.env.KRATOS_ADMIN_URL || '').replace(/\/$/, '');
const ADMIN_EMAIL = process.env.ALKEMIO_ADMIN_EMAIL || 'admin@alkem.io';
const ADMIN_PASSWORD =
  process.env.ALKEMIO_ADMIN_PASSWORD ||
  process.env.AUTH_ADMIN_PASSWORD ||
  'password';
// Optional: reuse existing Spaces instead of creating them (the platform
// admin's account has a small free-Space quota). The public one must allow
// anonymous reads; the private one must be PRIVATE and not list the personas.
const PUBLIC_SPACE_ID = process.env.US2_PUBLIC_SPACE_ID || '';
const PRIVATE_SPACE_ID = process.env.US2_PRIVATE_SPACE_ID || '';
const PDF = (memoId: string) => `${BASE}/api/private/rest/memo/${memoId}/pdf`;
// Per-run secret for the throwaway identities this walk provisions.
const USER_PASSWORD =
  process.env.FORGE_PERSONA_PASSWORD || `F087-${randomUUID()}-Aa1!`;

const RUN = Date.now().toString(36);
type Persona = 'reader' | 'outsider';
const personaEmail: Record<Persona, string> = {
  reader: `us2-reader-${RUN}@alkem.io`,
  outsider: `us2-outsider-${RUN}@alkem.io`,
};

// 1x1 transparent PNG.
const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64'
);

const tokens = new Map<string, string>();

/**
 * Everything this run creates, recorded the moment it exists so the afterAll
 * can undo a half-failed beforeAll. Spaces supplied through the env vars are
 * never recorded here, so they are never deleted.
 */
const created = {
  spaceIds: [] as string[],
  calloutIds: [] as string[],
  identityIds: {} as Partial<Record<Persona, string>>,
  userIds: {} as Partial<Record<Persona, string>>,
};

async function mintToken(userEmail: string) {
  const password = userEmail === ADMIN_EMAIL ? ADMIN_PASSWORD : USER_PASSWORD;
  const cached = tokens.get(userEmail);
  if (cached) return cached;
  let token = '';
  // The endpoint is rate limited; retry with a bounded backoff instead of sleeping.
  await expect(async () => {
    const res = await fetch(`${BASE}/api/auth/non-interactive-login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: userEmail, password }),
    });
    expect(res.status, `login ${userEmail}`).toBe(201);
    token = ((await res.json()) as { api_token: string }).api_token;
  }).toPass({ intervals: [1_000, 5_000, 15_000], timeout: 120_000 });
  tokens.set(userEmail, token);
  return token;
}

/** The lib actor for one of this run's identities: its bearer, minted once. */
async function actorFor(userEmail: string): Promise<GraphqlActor> {
  // Phoenix actors are cookie sessions: the lib signs the identity in with the harness password.
  return { email: userEmail };
}

async function createIdentity(persona: Persona, first: string, last: string) {
  const userEmail = personaEmail[persona];
  const res = await fetch(`${KRATOS_ADMIN}/identities`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      schema_id: 'default',
      state: 'active',
      traits: { email: userEmail, accepted_terms: true, name: { first, last } },
      credentials: { password: { config: { password: USER_PASSWORD } } },
      verifiable_addresses: [
        { value: userEmail, verified: true, via: 'email', status: 'completed' },
      ],
    }),
  });
  expect(res.status, `kratos identity ${userEmail}`).toBe(201);
  created.identityIds[persona] = ((await res.json()) as { id: string }).id;
}

/** Signs the persona in once over the API, which registers its Alkemio user. */
async function registerAlkemioUser(persona: Persona) {
  created.userIds[persona] = must(
    await readMyUser(await actorFor(personaEmail[persona])),
    `${persona} me`
  ).me.user!.id;
}

/** Contexts opened by the walk; closed after every test, pass or fail. */
const openContexts: BrowserContext[] = [];

async function signIn(browser: Browser, userEmail: string): Promise<Page> {
  const context = await browser.newContext({
    viewport: { width: 1400, height: 900 },
  });
  openContexts.push(context);
  // Consent is seeded, so the banner never renders over the signed-in pages.
  await grantCookieConsent(context);
  const page = await context.newPage();
  await loginViaCrd(page, userEmail, USER_PASSWORD, BASE);
  return page;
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
  let contentType = '';
  let body = '';
  let headers: Record<string, string> = {};
  let bytes: Buffer = Buffer.alloc(0);
  await expect(async () => {
    const res = await page
      .context()
      .request.get(PDF(memoId), { failOnStatusCode: false });
    status = res.status();
    headers = res.headers();
    contentType = headers['content-type'] ?? '';
    bytes = await res.body();
    body = bytes.toString('utf8').slice(0, 300);
    expect(status, 'download is not capacity-limited').not.toBe(429);
  }).toPass({ intervals: [500, 1_000, 2_000], timeout: 30_000 });
  return { status, contentType, body, headers, bytes };
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A refusal's JSON body, or null when the answer is not JSON. */
function refusalBody(res: { contentType: string; bytes: Buffer }) {
  if (!res.contentType.includes('application/json')) return null;
  try {
    return JSON.parse(res.bytes.toString('utf8')) as Record<string, unknown>;
  } catch {
    // A parse error quotes the text it read; the caller sees null instead.
    return null;
  }
}

/** The body without the two fields that differ on every answer. */
function withoutPerAnswerFields(body: Record<string, unknown> | null) {
  if (!body) return null;
  const rest = { ...body };
  delete rest.errorId;
  delete rest.timestamp;
  return rest;
}

type MemoFixture = {
  calloutUrl: string;
  memoId: string;
  bucketId: string;
  title?: string;
};

type Container = {
  id: string;
  community: { roleSet: { id: string } };
  collaboration: { calloutsSet: { id: string } };
};

/** A Space of the given privacy: an existing one (env id) or a freshly created one. */
async function space(
  existingId: string,
  privacy: SpacePrivacyMode
): Promise<Container> {
  const admin = await actorFor(ADMIN_EMAIL);
  const lookup = async (id: string): Promise<Container | null> => {
    const r = await readSpaceRefs(id, admin);
    expect(r.error?.errors, 'space lookup').toBeUndefined();
    return r.data?.lookup.space ?? null;
  };
  if (existingId) {
    const found = await lookup(existingId);
    expect(
      found,
      `existing ${privacy} Space ${existingId} resolves`
    ).not.toBeNull();
    return found!;
  }
  const account = must(await readMyUser(admin), 'admin account').me.user!
    .account!.id;
  const nameId = `us2-${privacy.toLowerCase()}-${RUN}`;
  const newSpace = must(
    await createSpaceOnAccount(
      {
        accountID: account,
        nameID: nameId,
        about: { profileData: { displayName: nameId } },
        collaborationData: { calloutsSetData: {} },
        settings: { privacy: { mode: privacy } },
      },
      admin
    ),
    `create ${privacy} space`
  ).createSpace;
  created.spaceIds.push(newSpace.id);
  let found: Container | null = null;
  // Space creation finishes asynchronously; poll the lookup until it resolves.
  await expect(async () => {
    found = await lookup(newSpace.id);
    expect(found).not.toBeNull();
  }).toPass({ intervals: [1_000, 2_000], timeout: 90_000 });
  return found!;
}

async function createMemoCallout(
  calloutsSetId: string,
  title: string,
  markdown: string,
  publish = true
): Promise<MemoFixture> {
  const admin = await actorFor(ADMIN_EMAIL);
  const callout = must(
    await createCalloutWithData(
      {
        calloutsSetID: calloutsSetId,
        framing: {
          type: CalloutFramingType.Memo,
          profile: { displayName: title, description: 'memo' },
          memo: { markdown, profile: { displayName: title } },
        },
        settings: {
          visibility: CalloutVisibility.Draft,
          contribution: { enabled: false },
          framing: { commentsEnabled: false },
        },
      },
      admin
    ),
    `create memo callout ${title}`
  ).createCalloutOnCalloutsSet;
  created.calloutIds.push(callout.id);
  if (publish) {
    must(
      await updateCalloutVisibility(
        callout.id,
        CalloutVisibility.Published,
        admin,
        false
      ),
      `publish ${title}`
    );
  }
  return {
    calloutUrl: callout.framing.profile.url,
    memoId: callout.framing.memo!.id,
    bucketId: callout.framing.memo!.profile.storageBucket.id,
  };
}

/**
 * A memo CONTRIBUTION, written by `contributor`, on a fresh contributions
 * callout. Creating a memo from markdown copies every referenced image the
 * author may READ into the new memo's own bucket; an image the author may not
 * read is left pointing where it was. The foreign image below is in a DRAFT
 * memo's bucket, which the reader cannot read, so the URL survives and still
 * points into another memo's bucket.
 */
async function createMemoContribution(
  calloutsSetId: string,
  title: string,
  markdown: string,
  contributor: string
): Promise<MemoFixture> {
  const callout = must(
    await createCalloutWithData(
      {
        calloutsSetID: calloutsSetId,
        framing: {
          type: CalloutFramingType.None,
          profile: {
            displayName: `${title} contributions`,
            description: 'd',
          },
        },
        settings: {
          visibility: CalloutVisibility.Published,
          contribution: {
            enabled: true,
            allowedTypes: [CalloutContributionType.Memo],
          },
          framing: { commentsEnabled: false },
        },
        sendNotification: false,
      },
      await actorFor(ADMIN_EMAIL)
    ),
    `create contributions callout ${title}`
  ).createCalloutOnCalloutsSet;
  created.calloutIds.push(callout.id);
  const contribution = must(
    await createContributionOnCallout(
      {
        calloutID: callout.id,
        type: CalloutContributionType.Memo,
        memo: { markdown, profile: { displayName: title } },
      },
      await actorFor(contributor)
    ),
    `create memo contribution ${title}`
  ).createContributionOnCallout;
  return {
    calloutUrl: callout.framing.profile.url,
    memoId: contribution.memo!.id,
    bucketId: contribution.memo!.profile.storageBucket.id,
    title,
  };
}

async function uploadToBucket(bucketId: string) {
  const res = await uploadFileOnStorageBucket(
    bucketId,
    { bytes: PNG_1X1, fileName: 'foreign.png', mimeType: 'image/png' },
    await actorFor(ADMIN_EMAIL)
  );
  expect(
    res.body.errors,
    `upload foreign image: ${JSON.stringify(res.body.errors)}`
  ).toBeUndefined();
  return res.body.data!.uploadFileOnStorageBucket.url;
}

/** Opens the callout dialog, then the framing memo inside it. */
async function openMemo(page: Page, calloutUrl: string) {
  await page.goto(calloutUrl);
  const dialog = page.getByRole('dialog').first();
  await dialog.waitFor({ state: 'visible', timeout: 60_000 });
  await dialog
    .getByRole('button', { name: /open memo/i })
    .first()
    .click();
  await expect(page.locator('.ProseMirror').first()).toBeVisible({
    timeout: 45_000,
  });
}

/** Opens a contributions callout, then one memo card inside it. */
async function openContributionMemo(page: Page, memo: MemoFixture) {
  await page.goto(memo.calloutUrl);
  const dialog = page.getByRole('dialog').first();
  await dialog.waitFor({ state: 'visible', timeout: 60_000 });
  const card = dialog.getByRole('button', {
    name: `Open ${memo.title}`,
    exact: true,
  });
  const showMore = dialog.getByRole('button', { name: /show more/i });
  // The card sits behind "show more" when the contribution list is collapsed.
  await expect(card.or(showMore).first()).toBeVisible({ timeout: 30_000 });
  if (await showMore.isVisible()) await showMore.click();
  await card.click();
  await expect(page.locator('.ProseMirror').first()).toBeVisible({
    timeout: 45_000,
  });
}

async function deleteKratosIdentity(identityId: string) {
  const res = await fetch(`${KRATOS_ADMIN}/identities/${identityId}`, {
    method: 'DELETE',
  });
  // 404: already gone, which is the state teardown wants.
  if (res.status !== 204 && res.status !== 404) {
    throw new Error(`kratos DELETE answered ${res.status}`);
  }
}

/**
 * Undoes everything recorded in `created`, children first: callouts (with
 * their memos, the uploaded image and the contribution), then the Spaces this
 * run created (with the reader's membership and application), then the
 * throwaway users and their Kratos identities. Every step is attempted; any
 * failure fails the hook, because a leaked fixture breaks the next run.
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
  const admin = await actorFor(ADMIN_EMAIL);
  for (const id of created.calloutIds.splice(0).reverse()) {
    await attempt(`delete callout ${id}`, async () =>
      must(await deleteCallout(id, admin), 'deleteCallout')
    );
  }
  for (const id of created.spaceIds.splice(0).reverse()) {
    await attempt(`delete space ${id}`, async () =>
      must(await deleteSpace(id, admin), 'deleteSpace')
    );
  }
  for (const persona of Object.keys(personaEmail) as Persona[]) {
    const userId = created.userIds[persona];
    const identityId = created.identityIds[persona];
    delete created.userIds[persona];
    delete created.identityIds[persona];
    if (userId) {
      // deleteIdentity also removes the Kratos identity behind the user.
      await attempt(`delete user ${persona}`, async () =>
        must(await deleteUser(userId, admin, true), 'deleteUser')
      );
    } else if (identityId) {
      // The identity exists but its Alkemio user was never registered.
      await attempt(`delete kratos identity ${persona}`, () =>
        deleteKratosIdentity(identityId)
      );
    }
  }
  expect(
    failures,
    'US2 teardown left fixtures behind; the next run may fail in beforeAll'
  ).toEqual([]);
}

/** The memo's stored documents and signed copies, read as the platform admin. */
async function memoFootprint(memoId: string) {
  const memo = must(
    await readMemoDocuments(memoId, await actorFor(ADMIN_EMAIL)),
    'memo footprint'
  ).lookup.memo!;
  return {
    documentIds: memo.profile.storageBucket.documents.map((d: LegacyAny) => d.id).sort(),
    signatureIds: memo.signatures.map((s: LegacyAny) => s.id),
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

const fixture = {
  privateMemo: null as unknown as MemoFixture,
  publicMemo: null as unknown as MemoFixture,
};

test.describe.configure({ mode: 'serial' });

test.describe(
  'US2 — memo PDF download access control',
  { tag: ['@forge-acceptance'] },
  () => {
    // Not ported yet (see MEMO_PDF_GAP).
    test.skip(true, MEMO_PDF_GAP);
    test.skip(
      KRATOS_ADMIN === '',
      'KRATOS_ADMIN_URL must point at the Kratos admin API (e.g. http://localhost:34515)'
    );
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
      await createIdentity('reader', 'Rita', 'Reader');
      await createIdentity('outsider', 'Otto', 'Outsider');
      // Both personas must exist as Alkemio users before they are used.
      await registerAlkemioUser('reader');
      // Registered, but never given a role anywhere.
      await registerAlkemioUser('outsider');

      // P is PUBLIC: an anonymous visitor may read its memo.
      const spaceP = await space(PUBLIC_SPACE_ID, SpacePrivacyMode.Public);
      fixture.publicMemo = await createMemoCallout(
        spaceP.collaboration.calloutsSet.id,
        `Public memo ${RUN}`,
        'Public memo text.'
      );

      // S is PRIVATE; the reader is a member (application, approved by the
      // admin), the outsider is not.
      const spaceS = await space(PRIVATE_SPACE_ID, SpacePrivacyMode.Private);
      const applied = must(
        await applyForEntryRoleOnRoleSet(
          spaceS.community.roleSet.id,
          await actorFor(personaEmail.reader)
        ),
        'reader applies to S'
      ).applyForEntryRoleOnRoleSet;
      must(
        await eventOnApplication(
          applied.id,
          'APPROVE',
          await actorFor(ADMIN_EMAIL)
        ),
        'admin approves the reader'
      );

      // Another memo of S owns the image the reader's memo points at: an image
      // from another memo's bucket.
      const memoF = await createMemoCallout(
        spaceS.collaboration.calloutsSet.id,
        `US2 foreign bucket ${RUN}`,
        'bucket owner',
        false
      );
      const foreignUrl = await uploadToBucket(memoF.bucketId);
      fixture.privateMemo = await createMemoContribution(
        spaceS.collaboration.calloutsSet.id,
        `Board decision ${RUN}`,
        `Decision text with a link.\n\n![foreign bucket image](${foreignUrl})\n`,
        personaEmail.reader
      );
    });

    test('AS1 — a signed-in non-member is refused', async ({ browser }) => {
      const outsider = await signIn(browser, personaEmail.outsider);

      // Refused exactly like an unknown memo (AS3): 404 and the generic answer.
      const res = await getPdf(outsider, fixture.privateMemo.memoId);
      expect(res.status).toBe(404);
      expect(res.contentType).not.toContain('application/pdf');
      const body = refusalBody(res);
      expect(body !== null, 'the refusal is a JSON body').toBe(true);
      expect(body?.code).toBe('FORBIDDEN_POLICY');
      expect(
        body?.message === NOT_AVAILABLE_MESSAGE,
        'the refusal carries the generic sentence'
      ).toBe(true);
      expect(
        typeof body?.errorId === 'string' && UUID_RE.test(body.errorId),
        'the refusal carries a reference number'
      ).toBe(true);

      // The private memo's page offers the outsider no Download PDF either.
      await outsider.goto(fixture.privateMemo.calloutUrl);
      // Wait for the refusal to render before asserting absences: the URL
      // resolver answers Forbidden for the callout, which the client shows as
      // the redirect-to-nearest-page dialog (or "Access Restricted" when no
      // ancestor is offered). Without this the zero counts pass on a blank page.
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
      await openMemo(anonymous, fixture.publicMemo.calloutUrl);
      // The memo is open and readable, yet no download is offered.
      await expect(anonymous.locator('.ProseMirror').first()).toContainText(
        'Public memo text.'
      );
      await expect(downloadButton(anonymous)).toHaveCount(0);

      const publicCall = await anonymous
        .context()
        .request.get(PDF(fixture.publicMemo.memoId), {
          failOnStatusCode: false,
        });
      expect(publicCall.status()).toBe(401);
      const privateCall = await anonymous
        .context()
        .request.get(PDF(fixture.privateMemo.memoId), {
          failOnStatusCode: false,
        });
      expect(privateCall.status()).toBe(401);
    });

    test('AS3 — an unknown id is 404 and a malformed id is 400', async ({
      browser,
    }) => {
      const reader = await signIn(browser, personaEmail.reader);

      const unknown = await getPdf(
        reader,
        '00000000-0000-4000-8000-000000000000'
      );
      expect(unknown.status).toBe(404);
      // The same answer AS1's refused non-member gets, apart from the two
      // fields that differ on every answer.
      const outsider = await signIn(browser, personaEmail.outsider);
      const refused = await getPdf(outsider, fixture.privateMemo.memoId);
      const unknownBody = withoutPerAnswerFields(refusalBody(unknown));
      expect(
        unknownBody !== null &&
          isDeepStrictEqual(
            unknownBody,
            withoutPerAnswerFields(refusalBody(refused))
          ),
        'an unknown memo and a refused one get the same answer'
      ).toBe(true);

      const malformed = await getPdf(reader, 'not-a-uuid');
      expect(malformed.status).toBe(400);
    });

    test("AS4 — an image from another memo's bucket makes the memo not exportable (422)", async ({
      browser,
    }) => {
      const reader = await signIn(browser, personaEmail.reader);

      // REST: not refused (the memo itself is readable), a neutral 422 message.
      const direct = await getPdf(reader, fixture.privateMemo.memoId);
      expect(direct.status).toBe(422);
      expect(direct.contentType).toContain('application/json');
      // The bucket guard (memo.pdf.image.resolver.ts) — not a size cap, not
      // the READ fallback ("…contains content that cannot be exported").
      expect(JSON.parse(direct.body)).toEqual({
        message: 'Memo PDF image does not belong to the memo bucket',
      });

      // UI: Download PDF -> non-retryable toast; the memo stays open and readable.
      await openContributionMemo(reader, fixture.privateMemo);
      await expect(reader.locator('.ProseMirror').first()).toContainText(
        'Decision text with a link.'
      );
      let downloaded = false;
      reader.on('download', () => {
        downloaded = true;
      });
      const response = reader.waitForResponse(
        r =>
          r.url().includes(`/memo/${fixture.privateMemo.memoId}/pdf`) &&
          r.request().method() === 'GET'
      );
      await downloadButton(reader).click();
      expect((await response).status()).toBe(422);

      // The refusal is a typed Sonner toast carrying the neutral message.
      await expect(
        reader
          .locator(
            '[data-sonner-toast][data-type="error"], [data-sonner-toast][data-type="warning"]'
          )
          .filter({
            hasText: /too large or contains content that cannot be exported/i,
          })
      ).toBeVisible();
      await expect(reader.getByRole('dialog').first()).toBeVisible();
      await expect(reader.locator('.ProseMirror').first()).toContainText(
        'Decision text with a link.'
      );
      await expect(downloadButton(reader)).toBeEnabled();
      expect(downloaded).toBe(false);
    });

    test('AS5 — READ, not membership: a signed-in non-member downloads a PUBLIC Space memo (200, announced headers)', async ({
      browser,
    }) => {
      const outsider = await signIn(browser, personaEmail.outsider);
      const slug = `public-memo-${RUN}`;

      // UI: the outsider is offered the button on a memo they may read, and
      // the saved file carries the server's name.
      await openMemo(outsider, fixture.publicMemo.calloutUrl);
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

      // REST: the 200 contract of server#6686.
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
      const outsider = await signIn(browser, personaEmail.outsider);
      const before = await memoFootprint(fixture.publicMemo.memoId);

      const res = await getPdf(outsider, fixture.publicMemo.memoId);
      expect(res.status).toBe(200);

      const after = await memoFootprint(fixture.publicMemo.memoId);
      // A signing preview would land in this bucket as a document, and a
      // signed copy would show here; a download leaves both untouched.
      expect(after.documentIds).toEqual(before.documentIds);
      expect(after.signatureIds).toEqual([]);
    });
  }
);
