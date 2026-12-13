/**
 * Shared fixtures for the comment-images acceptance walks
 * (`comment-images-us*.spec.ts`): API seeding and fail-loud teardown,
 * disposable Kratos identities, sign-in, image files generated in-process and
 * synthetic paste / drag events.
 *
 * Every walk owns its data: `seedCommentImages` creates a private Space (with
 * its organization) through the API under a run-unique name, a published
 * callout C with comments, and on request a post P with its own comments, a
 * calendar event E and a platform forum discussion D. People are disposable
 * Kratos identities registered per run (`addMember`, `addSpaceAdmin`,
 * `addOutsider`); the shared harness personas are never modified. Every id is
 * recorded on the seed the moment it exists, so `cleanUpCommentImages` can
 * undo a half-failed `beforeAll`.
 */

import { deflateSync } from 'node:zlib';
import {
  expect,
  type Browser,
  type Locator,
  type Page,
  type BrowserContext,
  type Request,
  type Response,
  type Route,
} from '@playwright/test';
import {
  addToSpaceByInvitation,
  createPost,
  deleteIdentity,
  execute,
  matrixClient,
  PostKind,
  readViewer,
  registerTestUser,
  SpaceRole,
  TestUser,
  UniqueIDGenerator,
  type TestUserAccount,
} from '@alkemio/tests-lib';
import {
  SpacePrivacyMode,
  TestScenarioFactory,
  type OrganizationWithSpaceModel,
} from '../src/functional-e2e/helpers/scenario.helper';
import { ensurePersonaState } from '../src/functional-e2e/fixtures/authenticated-session.fixture';

export const BASE_URL = process.env.ALKEMIO_BASE_URL || 'http://localhost:3400';
export const ADMIN_EMAIL = 'admin@alkem.io';
/**
 * The upload every comment image goes through. Phoenix: comments are native Matrix rooms, an image is uploaded to
 * the Matrix content repository (`POST /_matrix/media/v3/upload`) and sent as an `m.image` event carrying the mxc url.
 */
export const UPLOAD_ROUTE = '**/_matrix/media/v3/upload**';
/** Screen-reader text a failed chip carries, so it is not marked by colour alone. */
export const UPLOAD_FAILED_LABEL = 'Upload failed';

export const UPLOAD_FAILED_MESSAGE =
  'Upload failed. Send again to retry, or remove the file.';

// --- files ---------------------------------------------------------------------------------------

export type TransferFile = { name: string; mimeType: string; buffer: Buffer };

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

/** Width and height of {@link makePng}'s picture. */
export const PNG_SIZE = 32;

/** The single colour `[r, g, b]` of {@link makePng}'s picture for `seed`. */
export function pngColour(seed: string): [number, number, number] {
  const hash = [...seed].reduce(
    (h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0,
    7
  );
  return [hash & 0xff, (hash >>> 8) & 0xff, (hash >>> 16) & 0xff];
}

/**
 * A real 32x32 RGB PNG whose colour derives from `seed`, so two names never
 * produce the same bytes (and are never served as one cached blob).
 */
export function makePng(seed: string): Buffer {
  const size = PNG_SIZE;
  const [r, g, b] = pngColour(seed);
  const row = Buffer.concat([
    Buffer.from([0]),
    Buffer.from(Array.from({ length: size }, () => [r, g, b]).flat()),
  ]);
  const raw = Buffer.concat(Array.from({ length: size }, () => row));
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr.writeUInt8(8, 8); // bit depth
  ihdr.writeUInt8(2, 9); // colour type: truecolour
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

export const image = (name: string): TransferFile => ({
  name,
  mimeType: 'image/png',
  buffer: makePng(name),
});

/**
 * Dispatches a synthetic paste, drop or drag-over on a comment field, carrying
 * at most one file plus any extra clipboard flavours (`text/plain`, `text/rtf`,
 * …). A paste focuses the field first, as a real Ctrl+V does. Resolves to
 * whether a handler cancelled the event's default action (for a drag-over,
 * the `dragover` event's).
 */
export async function transfer(
  box: Locator,
  kind: 'paste' | 'drop' | 'dragover',
  file: TransferFile | null,
  data: Record<string, string> = {}
): Promise<boolean> {
  return box.evaluate(
    (el, { kind, file, data }) => {
      const dt = new DataTransfer();
      if (file) {
        const bytes = Uint8Array.from(atob(file.base64), c => c.charCodeAt(0));
        dt.items.add(new File([bytes], file.name, { type: file.mimeType }));
      }
      for (const [type, value] of Object.entries(data)) dt.setData(type, value);
      const init = { bubbles: true, cancelable: true };
      // dispatchEvent returns false once any handler has called preventDefault.
      if (kind === 'paste') {
        (el as HTMLElement).focus();
        return !el.dispatchEvent(
          new ClipboardEvent('paste', { ...init, clipboardData: dt })
        );
      }
      if (kind === 'drop') {
        return !el.dispatchEvent(
          new DragEvent('drop', { ...init, dataTransfer: dt })
        );
      }
      el.dispatchEvent(
        new DragEvent('dragenter', { ...init, dataTransfer: dt })
      );
      return !el.dispatchEvent(
        new DragEvent('dragover', { ...init, dataTransfer: dt })
      );
    },
    {
      kind,
      file: file
        ? {
            name: file.name,
            mimeType: file.mimeType,
            base64: file.buffer.toString('base64'),
          }
        : null,
      data,
    }
  );
}

// --- seeding -------------------------------------------------------------------------------------

export type Identity = { id: string; email: string };

export type CommentImagesSeed = {
  uid: string;
  scenario?: OrganizationWithSpaceModel;
  /** Disposable identities, recorded as soon as each exists. */
  users: TestUserAccount[];
  eventId?: string;
  discussionId?: string;
  contexts: BrowserContext[];
  calloutId: string;
  calloutName: string;
  calloutUrl: string;
  postName: string;
  postUrl: string;
  eventUrl: string;
  discussionUrl: string;
};

export const newSeed = (): CommentImagesSeed => ({
  uid: UniqueIDGenerator.getID(),
  users: [],
  contexts: [],
  calloutId: '',
  calloutName: '',
  calloutUrl: '',
  postName: '',
  postUrl: '',
  eventUrl: '',
  discussionUrl: '',
});

/** The app URL for a server-generated (relative or absolute) URL, rebased on the URL under test. */
function appUrl(url: string | null | undefined, what: string): string {
  if (!url) throw new Error(`seed: ${what} has no URL`);
  return `${BASE_URL}${new URL(url, BASE_URL).pathname}`;
}

/** Creates a published post as the platform admin; returns its id and app URL. */
async function seedPost(
  input: Parameters<typeof createPost>[0],
  what: string
): Promise<{ id: string; url: string }> {
  const res = await createPost({ publish: true, ...input }, TestUser.GLOBAL_ADMIN);
  const node = res.data?.createPost.node as { id: string; url?: string | null } | undefined;
  if (res.error || !node?.id) throw new Error(`seed: ${what} was not created: ${JSON.stringify(res.error)}`);
  return { id: node.id, url: appUrl(node.url, what) };
}

/**
 * Creates the private Space S with callout C (a published post in the Space), and on request post P (a response of
 * a posts collection), calendar event E (an event post) and platform forum discussion D (a post in the forum's
 * "help" category).
 */
export async function seedCommentImages(
  seed: CommentImagesSeed,
  label: string,
  parts: { post?: boolean; event?: boolean; discussion?: boolean } = {}
): Promise<void> {
  const { uid } = seed;
  seed.scenario = await TestScenarioFactory.createBaseScenario({
    name: `comment-images-${label}-${uid}`,
    space: { settings: { privacy: { mode: SpacePrivacyMode.Private } } },
  });
  const spaceId = seed.scenario.space.id;

  seed.calloutName = `Comment images ${label} ${uid}`;
  const callout = await seedPost({ parent: spaceId, displayName: seed.calloutName }, 'callout C');
  seed.calloutId = callout.id;
  seed.calloutUrl = callout.url;

  if (parts.post) {
    const posts = await seedPost(
      { parent: spaceId, displayName: `Comment images posts ${label} ${uid}`, responseKind: PostKind.TEXT },
      'posts callout'
    );
    seed.postName = `Comment images post ${label} ${uid}`;
    const post = await seedPost(
      { parent: posts.id, displayName: seed.postName, description: 'A post with its own comments.', notify: false },
      'post P'
    );
    seed.postUrl = post.url;
  }

  if (parts.event) {
    const start = Date.now() + 7 * 24 * 60 * 60 * 1000;
    const event = await seedPost(
      {
        parent: spaceId,
        displayName: `Comment images event ${label} ${uid}`,
        kind: PostKind.EVENT,
        data: {
          starts_at: new Date(start).toISOString(),
          ends_at: new Date(start + 60 * 60 * 1000).toISOString(),
          timezone: 'Europe/Amsterdam',
        },
      },
      'calendar event E'
    );
    seed.eventId = event.id;
    seed.eventUrl = event.url;
  }

  if (parts.discussion) {
    const pointers = await execute(
      'query { config { pointers { forumSpace } } }' as never,
      {},
      TestUser.GLOBAL_ADMIN
    );
    if (pointers.error) throw new Error(`seed: forum pointer: ${JSON.stringify(pointers.error)}`);
    const forum = await execute(
      'query ($id: UUID!) { node(id: $id) { ... on Forum { categories { id handle } } } }' as never,
      { id: (pointers.data as any).config.pointers.forumSpace },
      TestUser.GLOBAL_ADMIN
    );
    const help = ((forum.data as any)?.node?.categories ?? []).find((c: { handle: string }) => c.handle === 'help');
    if (!help) throw new Error(`seed: forum has no "help" category: ${JSON.stringify(forum.error ?? forum.data)}`);
    const discussion = await seedPost(
      { parent: help.id, displayName: `Comment images discussion ${label} ${uid}`, description: 'Text comments only.' },
      'forum discussion D'
    );
    seed.discussionId = discussion.id;
    seed.discussionUrl = discussion.url;
  }
}

/**
 * The size limit a comment room enforces on an attached image. Phoenix: one limit for every room, the Matrix
 * content repository's `m.upload.size` (`GET /_matrix/client/v1/media/config`), which the client reads to build
 * its image policy.
 */
export async function commentRoomMaxFileSize(_seed: CommentImagesSeed): Promise<number> {
  const res = await matrixClient(TestUser.GLOBAL_ADMIN).request<{ 'm.upload.size'?: number }>(
    'GET',
    '/v1/media/config'
  );
  const max = res.body?.['m.upload.size'];
  if (res.status !== 200 || !max || max <= 0) throw new Error(`seed: media config reports no size limit (${res.status})`);
  return max;
}

/**
 * The profile display name the platform shows for a user, read as that user (`viewer`): Phoenix answers another
 * user's actor node to the platform admin with UNAVAILABLE.
 */
export async function displayNameOf(identity: Identity, seed?: CommentImagesSeed): Promise<string> {
  const account = seed?.users.find(u => u.id === identity.id);
  const res = await readViewer(account ? { session: account.session } : { email: identity.email });
  const name = res.data?.viewer.actor?.about?.displayName;
  if (!name) throw new Error(`seed: user ${identity.id} has no display name (${JSON.stringify(res.error)})`);
  return name;
}

/** Registers a disposable, verified user (it can sign in); recorded on the seed for teardown. */
async function registerIdentity(seed: CommentImagesSeed, role: string): Promise<TestUserAccount> {
  const account = await registerTestUser({
    email: `ci-${role}-${seed.uid}@alkem.io`,
    name: { first: `${role[0].toUpperCase()}${role.slice(1)}${seed.uid}`, last: 'Walker' },
  });
  seed.users.push(account);
  return account;
}

/**
 * A disposable ORDINARY member of the seeded Space (member role only). Phoenix: a top-level Space admits members
 * only by invite + accept, so the admin invites and the user accepts.
 */
export async function addMember(seed: CommentImagesSeed, role: string): Promise<Identity> {
  return join(seed, role, [SpaceRole.MEMBER]);
}

/** A disposable member of the seeded Space who also holds its Admin role. */
export async function addSpaceAdmin(seed: CommentImagesSeed, role: string): Promise<Identity> {
  return join(seed, role, [SpaceRole.MEMBER, SpaceRole.ADMIN]);
}

async function join(seed: CommentImagesSeed, role: string, roles: string[]): Promise<Identity> {
  if (!seed.scenario) throw new Error('seed: seedCommentImages must run before adding members');
  const account = await registerIdentity(seed, role);
  await addToSpaceByInvitation(
    seed.scenario.space.id,
    { id: account.id, actor: { session: account.session } },
    roles,
    TestUser.GLOBAL_ADMIN
  );
  return { id: account.id, email: account.email };
}

/** A disposable signed-in user who is NOT a member of the seeded Space. */
export const addOutsider = async (seed: CommentImagesSeed, role: string): Promise<Identity> => {
  const account = await registerIdentity(seed, role);
  return { id: account.id, email: account.email };
};

/**
 * A fresh browser context signed in as `email` (BFF session cookie + cookie consent as storage state); closed by
 * `cleanUpCommentImages`.
 */
export async function signIn(
  browser: Browser,
  seed: CommentImagesSeed,
  email: string,
  viewport = { width: 1280, height: 1100 }
): Promise<Page> {
  const context = await browser.newContext({ viewport, storageState: await ensurePersonaState(browser, email) });
  seed.contexts.push(context);
  return context.newPage();
}

// --- composer ------------------------------------------------------------------------------------

export type Composer = {
  dlg: Locator;
  box: Locator;
  stagedList: Locator;
  addImage: Locator;
  send: Locator;
  fileInput: Locator;
};

/**
 * Opens the top-level comment composer of the dialog at `url`, waiting until
 * it accepts files.
 */
export async function openComposer(page: Page, url: string): Promise<Composer> {
  await page.goto(url);
  const dlg = page.locator('[role=dialog]').last();
  const box = dlg.getByRole('textbox', { name: 'Add a comment...' });
  await box.waitFor();
  const addImage = dlg.getByRole('button', { name: 'Add image' });
  // The field renders before the room's storage bucket is known, and until
  // then the composer ignores pasted and dropped files. The image button
  // appears with the bucket, so it marks the composer as ready for them.
  await expect(addImage).toBeVisible();
  return {
    dlg,
    box,
    stagedList: dlg.getByRole('list', { name: 'Files to send' }),
    addImage,
    send: dlg.getByRole('button', { name: 'Send', exact: true }),
    fileInput: dlg.locator('input[type=file]').first(),
  };
}

export const inlineImage = (scope: Locator, name: string): Locator =>
  scope.getByRole('img', { name: `Attached image: ${name}` });

/**
 * The list items (comment and reply rows) inside `scope` that hold an element
 * whose text is exactly `text`.
 */
export function rowsWithText(scope: Page | Locator, text: string): Locator {
  // A `has` locator is resolved inside each row, so it starts from the page.
  const page = 'mainFrame' in scope ? scope : scope.page();
  return scope
    .getByRole('listitem')
    .filter({ has: page.getByText(text, { exact: true }) });
}

/** The open reply box inside `scope`. */
export const replyBox = (scope: Page | Locator): Locator =>
  scope.locator('[id^="comment-reply-input-"]');

/**
 * Holds every comment-image upload at the network until the returned function
 * is called; calling it lets the held uploads through. The route stays (an
 * open gate passes later uploads straight on): unrouting while an upload is
 * still held would hand it to Playwright and fail its continue.
 */
export async function holdUploads(page: Page): Promise<() => void> {
  let open: () => void = () => undefined;
  const gate = new Promise<void>(resolve => {
    open = resolve;
  });
  await page.route(UPLOAD_ROUTE, async (route: Route) => {
    await gate;
    await route.continue();
  });
  return open;
}

// --- sends ---------------------------------------------------------------------------------------

/**
 * A comment and a reply, by their legacy GraphQL names. Phoenix: both are one Matrix
 * `PUT /_matrix/client/v3/rooms/{room}/send/m.room.message/{txn}`; a reply carries an `m.thread` relation.
 */
export type SendOperation = 'sendMessageToRoom' | 'sendMessageReplyToRoom';

type MatrixContent = {
  msgtype?: string;
  body?: string;
  url?: string;
  filename?: string;
  'm.relates_to'?: { rel_type?: string };
};

const contentOf = (request: Request): MatrixContent => {
  try {
    return JSON.parse(request.postData() ?? '{}');
  } catch {
    return {};
  }
};

export const isSendOf =
  (operation: SendOperation) =>
  (request: Request): boolean => {
    if (request.method() !== 'PUT' || !/\/_matrix\/client\/v3\/rooms\/[^/]+\/send\/m\.room\.message\//.test(request.url()))
      return false;
    const isReply = contentOf(request)['m.relates_to']?.rel_type === 'm.thread';
    return operation === 'sendMessageReplyToRoom' ? isReply : !isReply;
  };

const isUpload = (request: Request): boolean =>
  request.method() === 'POST' && request.url().includes('/_matrix/media/v3/upload');

export type SendTracker = {
  requests: Request[];
  /** The legacy-shaped answer per send: `{ data: { [operation]: { message, attachments } } }` or `{ errors }`. */
  bodies: Array<{ data?: any; errors?: unknown }>;
  stop: () => void;
};

/**
 * Collects the page's sends of one kind. `requests` records each send as it leaves the page, in order; `bodies`
 * fills in as the responses land, shaped like the legacy GraphQL answer (message text and attachments with their
 * MIME type, taken from the Matrix event content and the preceding media upload).
 */
export function trackSends(page: Page, operation: SendOperation = 'sendMessageToRoom'): SendTracker {
  const isSend = isSendOf(operation);
  const requests: Request[] = [];
  const bodies: Array<{ data?: any; errors?: unknown }> = [];
  const uploads = new Map<string, string>();
  let lastUploadType: string | undefined;
  const onRequest = (request: Request) => {
    if (isSend(request)) requests.push(request);
    if (isUpload(request)) lastUploadType = request.headers()['content-type'];
  };
  const onResponse = async (response: Response) => {
    const request = response.request();
    if (isUpload(request) && response.ok()) {
      const uri = (await response.json().catch(() => ({})))?.content_uri;
      if (uri && lastUploadType) uploads.set(uri, lastUploadType);
      return;
    }
    if (!isSend(request)) return;
    if (!response.ok()) {
      bodies.push({ errors: [{ status: response.status(), body: await response.text().catch(() => '') }] });
      return;
    }
    const content = contentOf(request);
    const attachments =
      content.msgtype === 'm.image' && content.url
        ? [{ url: content.url, name: content.filename, mimeType: uploads.get(content.url) ?? lastUploadType }]
        : [];
    bodies.push({ data: { [operation]: { message: content.body ?? '', attachments } } });
  };
  page.on('request', onRequest);
  page.on('response', onResponse);
  return {
    requests,
    bodies,
    stop: () => {
      page.off('request', onRequest);
      page.off('response', onResponse);
    },
  };
}

/** A counted send in the legacy variables shape: `{ messageData: { message, attachmentUpload } }`. */
export const sentVariables = (request: Request): Record<string, any> => {
  const content = contentOf(request);
  return {
    messageData: {
      message: content.body ?? '',
      attachmentUpload: content.msgtype === 'm.image' ? (content.url ?? null) : null,
    },
  };
};

/**
 * Checks that exactly one `operation` send was made, carrying one image (and `text` / of `mimeType` when given),
 * and that it did not error. Call it once the send has settled.
 */
export async function expectOneSend(
  sends: SendTracker,
  operation: SendOperation,
  expected: { text?: string; mimeType?: string } = {}
): Promise<void> {
  await expect.poll(() => sends.bodies.length).toBe(1);
  sends.stop();
  expect(sends.requests, `exactly one ${operation} call`).toHaveLength(1);
  const [body] = sends.bodies;
  expect(body.errors, `${operation} must not error`).toBeUndefined();
  const sent = body.data[operation];
  expect(sent.attachments).toHaveLength(1);
  if (expected.text !== undefined) expect(sent.message).toBe(expected.text);
  if (expected.mimeType) expect(sent.attachments[0].mimeType).toBe(expected.mimeType);
}

/**
 * Undoes what the seed recorded. PHOENIX GAP: spaces, users and forum posts are not deleted (no deletion of
 * spaces/users; the scenario cleanup is a no-op and every name is run-unique); only the disposable Kratos
 * identities are removed. The forum discussion is deleted through `deletePost`.
 */
export async function cleanUpCommentImages(seed: CommentImagesSeed): Promise<void> {
  const failures: string[] = [];
  for (const context of seed.contexts) await context.close().catch(() => undefined);
  if (seed.discussionId) {
    const res = await execute(
      'mutation ($id: UUID!) { deletePost(id: $id) { deletedId } }' as never,
      { id: seed.discussionId },
      TestUser.GLOBAL_ADMIN
    );
    if (res.error) failures.push(`discussion ${seed.discussionId}: ${JSON.stringify(res.error)}`);
  }
  for (const user of seed.users) {
    await deleteIdentity(user.identityId).catch((e: Error) => failures.push(`${user.email}: ${e.message}`));
  }
  await TestScenarioFactory.cleanUpBaseScenario(seed.scenario);
  if (failures.length > 0) throw new Error(`comment-images teardown leaked fixtures: ${failures.join('; ')}`);
}
