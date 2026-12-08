import {
  expect,
  type Locator,
  type Page,
  type Response,
} from '@playwright/test';
import { createPost, PostKind, readFiles, readPost, resolveActorCookie, testConfig, TestUser, type GraphqlActor } from '@alkemio/tests-lib';
import { must } from '../helpers/lib-actor.helper';
import { CommunityMembershipPolicy, SpacePrivacyMode, TestScenarioFactory, type OrganizationWithSpaceModel } from '../helpers/scenario.helper';

/**
 * Why the reference-file walks (RF-1, RF-2) do not run, as reproduced on 2026-12-07 against phoenix `78226a9` and
 * client-web `60a2f211f`. The client no longer uploads through the legacy multipart mutations: it sends Phoenix
 * `requestUpload` + one PUT (`useNativeReferenceFileUpload`), and the walks are ported to that. Two product defects
 * remain:
 *
 * 1. PHOENIX DEFECT, blocks both cases. Edit Post shows no "Attach file" on a reference row. The dialog reads the
 *    post's upload verdict with `query NativeStorageOwner { config { storage { … } } node(id: <post>) { ... on Post
 *    { can { privileges } } } }`; Phoenix answers `errors: [{ message: "unavailable", path: ["node", "can",
 *    "privileges"], extensions: { code: "UNAVAILABLE" } }], data: { node: null }` (resolver `field_gate.go` ›
 *    `canField`: a post read through `node` refuses `privileges`), while `post(id: <post>) { can { privileges } }`
 *    answers `[…, "FILE_UPLOAD", …]` for the same viewer. With no verdict the client offers no upload
 *    (`useStorageConfig` → `storageConfig: undefined`), and says nothing.
 * 2. CLIENT DEFECT, behind it (RF-1). A reference whose URL is an uploaded file is saved with a broken address: the
 *    row holds `/api/files/<id>`, the save sends `upsertLink(uri: "https:///api/files/<id>")`
 *    (`CalloutFormConnector` and `calloutFormMapper` run `ensureHttps` over the row), Phoenix stores it as sent, and
 *    the post renders a link that resolves to `https://api/files/<id>`. Seen with the storage read of defect 1
 *    answered by hand in a probe, and with no intervention at all on Create Post, where "Attach file" is offered.
 *
 * Also seen behind defect 1 (RF-2): the server refuses the executable at the grant (`MIME_NOT_ALLOWED`, code
 * VALIDATION) and stores nothing, as it should, but the toast the user gets reads "MIME_NOT_ALLOWED".
 */
export const REFERENCE_UPLOAD_DEFECT =
  'PHOENIX DEFECT: Edit Post offers no "Attach file" — the client reads the post\'s upload verdict through node(id) { ... on Post { can { privileges } } }, which Phoenix answers UNAVAILABLE (post(id).can.privileges is served). CLIENT DEFECT behind it: a saved file reference is stored as https:///api/files/<id>';

/**
 * NOT REVISITED (us3, @local-stack, outside the nightly): the reason below is stale. Today's client sends a chat
 * attachment to Matrix media (`POST /_matrix/media/v3/upload`, `userMessaging/matrix/nativeRoomMedia.ts`), not through
 * the legacy `uploadFile` mutation; the walk has not been ported to that or run.
 */
export const UPLOAD_CLIENT_GAP =
  'CLIENT GAP (stale, not revisited): written when chat attachments uploaded through the legacy uploadFile mutation; the client now uploads to Matrix media and the walk is not ported to it';

/**
 * Shared steps for W2 journey 11 (docs/qa/server-rebuild/plan.md § W2 row 11):
 * a file uploaded through the UI is read back from storage. The oracle is
 * always the same three-part read-back:
 *   1. the server holds a file for it (`calloutFiles`: the post's links,
 *      gallery images and `files` listing) with the expected MIME type and size;
 *   2. the URL the server hands out (`/api/files/<id>`) serves exactly the
 *      uploaded bytes with that MIME type (`downloadStoredFile`);
 *   3. somebody without access to the container is refused that URL.
 */

/**
 * A file the walk uploads: run-unique bytes, so a stale or deduplicated file
 * cannot pass. `mimeType` is what the browser declares and what a download
 * must be served as; `stored` is the server's record of it (the `MimeType`
 * enum on a Document), when the file is meant to be accepted.
 */
export type UploadPayload = {
  name: string;
  mimeType: string;
  buffer: Buffer;
  stored?: string;
};

/**
 * A minimal, well-formed one-page PDF whose text carries `marker`. The xref
 * offsets are computed, so a PDF reader opens it; the marker makes the bytes
 * unique to the run.
 */
export const pdfPayload = (name: string, marker: string): UploadPayload => {
  const stream = `BT /F1 12 Tf 20 100 Td (${marker}) Tj ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 144] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let body = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((object, index) => {
    offsets.push(body.length);
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets)
    body += `${String(offset).padStart(10, '0')} 00000 n \n`;
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return {
    name,
    mimeType: 'application/pdf',
    buffer: Buffer.from(body, 'latin1'),
    stored: 'application/pdf',
  };
};

/**
 * A file type no Alkemio bucket accepts: a Windows executable header with a
 * run-unique tail. Its declared type is the one browsers give `.exe`.
 */
export const executablePayload = (
  name: string,
  marker: string
): UploadPayload => ({
  name,
  mimeType: 'application/x-msdownload',
  buffer: Buffer.concat([
    Buffer.from('MZ\x90\x00\x03\x00\x00\x00', 'latin1'),
    Buffer.from(marker),
  ]),
});

/**
 * A PRIVATE, invitation-only L0 Space with `space.admin` as its admin and
 * `space.member` as a plain member, nothing seeded in it. The uploader is
 * served its own document by the document's creator rule (server
 * `document.service.authorization.ts`), so only a member who did not upload
 * proves the Space's member access reaches the file.
 */
export const seedUploadSpace = (
  area: string,
  uid: string
): Promise<OrganizationWithSpaceModel> =>
  TestScenarioFactory.createBaseScenario({
    name: `w2-j11-${area}-${uid}`,
    space: {
      collaboration: {},
      community: {
        admins: [TestUser.SPACE_ADMIN],
        members: [TestUser.SPACE_ADMIN, TestUser.SPACE_MEMBER],
      },
      settings: {
        privacy: { mode: SpacePrivacyMode.Private },
        membership: { policy: CommunityMembershipPolicy.Invitations },
      },
    },
  });

/** Creates a published post (legacy callout) of the given content kind in the space; returns its id and URL. */
export const seedCallout = async (
  spaceId: string,
  displayName: string,
  kind: string = PostKind.TEXT
): Promise<{ id: string; url: string }> => {
  const created = must(
    await createPost(
      { parent: spaceId, displayName, description: 'W2 journey 11', kind, publish: true },
      TestUser.GLOBAL_ADMIN
    ),
    `createPost(${displayName})`
  ).createPost.node as { id: string };
  const post = must(await readPost(created.id, TestUser.GLOBAL_ADMIN), `readPost(${displayName})`).post;
  return { id: created.id, url: post?.url ?? '' };
};

/** A post's links (legacy references), gallery images and stored files, as `actor` sees them. */
export const calloutFiles = async (
  postId: string,
  actor: GraphqlActor = TestUser.GLOBAL_ADMIN
) => {
  const post = must(await readPost(postId, actor), `readPost(${postId})`).post;
  if (!post) throw new Error(`post ${postId} is not readable for this actor`);
  const files = must(await readFiles(postId, actor), `files(${postId})`).files.edges.map(e => e.node);
  const content = post.content as { images?: { file: { id: string; url: string }; alt?: string | null }[] } | null;
  return { links: post.links, images: content?.images ?? [], files };
};

export type StoredFileResponse = { status: number; contentType: string | null; bytes: Buffer };

/** Downloads a served file URL as `actor` (status and bytes; a refusal is a status, not a throw). */
export const downloadStoredFile = async (url: string, actor: GraphqlActor): Promise<StoredFileResponse> => {
  const cookie = await resolveActorCookie(actor);
  const response = await fetch(new URL(url, testConfig.baseUrl), { headers: cookie ? { cookie } : {} });
  return {
    status: response.status,
    contentType: response.headers.get('content-type'),
    bytes: Buffer.from(await response.arrayBuffer()),
  };
};

/**
 * The positive half of every storage read-back: the URL serves the uploaded
 * bytes, unchanged, with the uploaded MIME type.
 */
export const expectServesExactly = async (
  url: string,
  payload: UploadPayload,
  actor: GraphqlActor
): Promise<void> => {
  const served: StoredFileResponse = await downloadStoredFile(url, actor);
  expect(served.status, `download of ${payload.name}`).toBe(200);
  expect(served.contentType, `served MIME type of ${payload.name}`).toBe(
    payload.mimeType
  );
  expect(served.bytes.length, `served size of ${payload.name}`).toBe(
    payload.buffer.length
  );
  expect(
    served.bytes.equals(payload.buffer),
    `served bytes of ${payload.name} equal the upload`
  ).toBe(true);
};

/**
 * The negative half: `actor` (no access to the container) is refused the URL
 * with the authorization denial, and is not handed the bytes in a
 * "successful" error page either. Phoenix's file container answers 403
 * `{"error":"file_access_denied"}` on `/api/files/<id>` (seen 2026-12-07 for
 * a signed-in outsider of a private Space). A 401 (no actor identity) or a
 * 404 (no such file) is a refusal for the wrong reason, so the status is
 * exact.
 */
export const expectDownloadRefused = async (
  url: string,
  payload: UploadPayload,
  actor: GraphqlActor
): Promise<void> => {
  const refused = await downloadStoredFile(url, actor);
  expect(
    refused.status,
    `download of ${payload.name} by an outsider is the authorization denial`
  ).toBe(403);
  expect(
    refused.bytes.includes(payload.buffer),
    'the refusal carries none of the file'
  ).toBe(false);
};

/** Opens the callout's own page (the detail dialog) as the signed-in persona. */
export const openCalloutDialog = async (
  page: Page,
  url: string,
  title: string
): Promise<Locator> => {
  await page.goto(url);
  const dialog = page.getByRole('dialog').filter({
    has: page.getByRole('heading', { level: 1, name: title, exact: true }),
  });
  await expect(dialog).toBeVisible({ timeout: 30_000 });
  return dialog;
};

/**
 * Picks `payload` through the file chooser that `trigger` opens. The input
 * behind every upload affordance here is hidden, so the chooser is the
 * user-facing path; the `accept` filter is the browser's, not the product's,
 * and a chooser ignores it — the product's own checks still run.
 */
export const pickFile = async (
  page: Page,
  trigger: Locator,
  payload: UploadPayload
): Promise<void> => {
  const chooser = page.waitForEvent('filechooser');
  await trigger.click();
  await (await chooser).setFiles(payload);
};

/** The file container's answer to an upload PUT (phoenix `cmd/file/upload.go` › `uploadResponse`). */
export type PublishedFile = { id: string; mime: string; size: number; reused: boolean };

/** The two answers of one browser upload: core's grant, then the file container's receipt of the bytes. */
export type UploadAnswers = { grant: Promise<Response>; put: Promise<Response> };

/**
 * Starts waiting for the answer to the browser's next `requestUpload` mutation: core's upload grant (a token and the
 * bucket URL), or its refusal as GraphQL errors (`MIME_NOT_ALLOWED`, a size limit, no privilege). Create it BEFORE
 * the pick.
 */
export const uploadGrantAnswered = (page: Page): Promise<Response> =>
  page.waitForResponse(
    response =>
      response.url().includes('graphql') &&
      response.request().method() === 'POST' &&
      (response.request().postData() ?? '').includes('requestUpload('),
    { timeout: 60_000 }
  );

/**
 * Starts waiting for both answers of the browser's next upload. A Phoenix upload is two requests: `requestUpload`
 * (the grant), then one PUT of the bytes to `/api/storage/<bucket>/files`, which publishes the file and attaches it
 * to the slot the grant named. Create it BEFORE the pick; for an upload that must be refused at the grant, wait for
 * `uploadGrantAnswered` alone (no PUT follows a refusal).
 */
export const uploadAnswered = (page: Page): UploadAnswers => {
  const grant = uploadGrantAnswered(page);
  const put = page.waitForResponse(
    response =>
      response.request().method() === 'PUT' &&
      /\/api\/storage\/[0-9a-f-]{36}\/files$/.test(new URL(response.url()).pathname),
    { timeout: 60_000 }
  );
  // A refused grant fails the walk at the grant; the PUT that then never comes must not also surface as an
  // unhandled rejection.
  put.catch(() => undefined);
  return { grant, put };
};

/**
 * The upload was granted without GraphQL errors (an HTTP 200 alone does not say so) and the file container published
 * a NEW file for the bytes (201; a 200 is a replacement or a deduplicated retry, which run-unique bytes rule out).
 * Returns the published file.
 */
export const expectUploadAccepted = async (
  answers: UploadAnswers
): Promise<PublishedFile> => {
  const grant = await answers.grant;
  expect(grant.ok(), 'requestUpload HTTP status').toBe(true);
  const granted = (await grant.json()) as { errors?: unknown[] };
  expect(granted.errors, 'requestUpload GraphQL errors').toBeUndefined();
  const put = await answers.put;
  expect(put.status(), 'upload PUT status').toBe(201);
  const published = (await put.json()) as PublishedFile;
  expect(published.reused, 'the upload published a new file').toBe(false);
  return published;
};

/** Width and height from a PNG's IHDR chunk; throws on anything that is not a PNG. */
export const pngDimensions = (
  bytes: Buffer
): { width: number; height: number } => {
  const signature = Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  ]);
  if (
    bytes.length < 24 ||
    !bytes.subarray(0, 8).equals(signature) ||
    bytes.toString('ascii', 12, 16) !== 'IHDR'
  ) {
    throw new Error('not a PNG');
  }
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
};

/**
 * The positive read-back for an IMAGE. file-service canonicalises image bytes
 * on upload (EXIF rotation, metadata strip: server visual.service), so the
 * served bytes are not the uploaded ones by design. What must survive: the
 * URL serves a PNG with the uploaded pixel dimensions, as image/png, and
 * exactly as many bytes as the stored document records.
 */
export const expectServesImage = async (
  url: string,
  payload: UploadPayload,
  storedSize: number,
  actor: GraphqlActor
): Promise<void> => {
  const served = await downloadStoredFile(url, actor);
  expect(served.status, `download of ${payload.name}`).toBe(200);
  expect(served.contentType, `served MIME type of ${payload.name}`).toBe(
    payload.mimeType
  );
  expect(
    served.bytes.length,
    'served size equals the stored document size'
  ).toBe(storedSize);
  expect(pngDimensions(served.bytes), 'served pixel dimensions').toEqual(
    pngDimensions(payload.buffer)
  );
};
