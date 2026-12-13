// spec: client-web/src/functional-e2e/file-uploads/file-uploads-test-plan.md
// W2 journey 11 (docs/qa/server-rebuild/plan.md § W2 row 11), audit row N4:
// MA-1 a user sends a PDF in a conversation, the other member gets it,
// and storage serves exactly that file to the conversation's members only;
// MA-2 a file type the conversation does not accept is refused in the
// composer and nothing is uploaded.
//
// @local-stack: chat goes browser → Matrix, and the shared test cluster's
// homeserver is not reachable from the browser (alkem-io/infrastructure-
// provisioning#51), so the nightly leaves these out and
// config/playwright.config.local-stack.ts runs them. On a stack whose
// homeserver does not answer, each case skips with the probe's reason.

import { randomUUID } from 'node:crypto';
import { test, expect, type Page } from '@playwright/test';
import { matrixClient, readFiles, TestUser, TestUserManager, UniqueIDGenerator, uuidOf, type GraphqlActor } from '@alkemio/tests-lib';
import { must } from '../helpers/lib-actor.helper';
import {
  openPersonaPage,
  type PersonaPage,
} from '../helpers/space-access.helper';
import {
  chatPanel,
  matrixSendPath,
  openChatPanel,
  openConversation,
} from '../chat-avatars/chat-avatars.helpers';
import {
  deleteDisposableUser,
  registerDisposableUser,
  type DisposableUser,
} from '../forum-discussions/forum-discussions.helpers';
import {
  executablePayload,
  expectDownloadRefused,
  expectServesExactly,
  pdfPayload,
  pickFile,
} from './file-uploads.helpers';

/**
 * Two disposable users and one two-member GROUP conversation between them,
 * created by the sender over the API (starting a chat is not what this
 * journey tests). A GROUP, not a DIRECT one: a DIRECT conversation can be
 * neither left nor deleted by anyone, so it would outlive the run.
 *   sender "Crud j11s<uid>" sends · recipient "Crud j11r<uid>" receives
 *   outsider `non.space` (read-only use: a download it must be refused)
 */
/** A chat attachment goes from the browser straight to the homeserver's media store. */
const MATRIX_MEDIA_UPLOAD = '/_matrix/media/v3/upload';
const MATRIX_MEDIA_DOWNLOAD = '/_matrix/client/v1/media/download/';

const uid = UniqueIDGenerator.getID();
const groupName = `J11 files ${uid}`;
let sender: DisposableUser | undefined;
let recipient: DisposableUser | undefined;
let senderPage: PersonaPage | undefined;
let recipientPage: PersonaPage | undefined;
let conversationId = '';
let senderActor: GraphqlActor;
let recipientActor: GraphqlActor;

test.describe('Message attachments', { tag: '@local-stack' }, () => {
  test.beforeAll(async ({ browser }) => {
    test.setTimeout(240_000);
    // No scenario is seeded here, so the persona map the lib's admin calls use is loaded by hand.
    await TestUserManager.ensure();
    sender = await registerDisposableUser(`j11s${uid}`);
    recipient = await registerDisposableUser(`j11r${uid}`);
    senderActor = { email: sender.email };
    recipientActor = { email: recipient.email };
    // Phoenix: a group chat is a native Matrix room created with its members.
    conversationId = await matrixClient(senderActor).createRoom({
      invite: [recipient.id],
      isDirect: false,
      name: groupName,
    });
    senderPage = await openPersonaPage(browser, sender.email);
    recipientPage = await openPersonaPage(browser, recipient.email);
  });

  // File level, so it also runs when a failure retires the worker mid-file.
  test.afterAll(async () => {
    try {
      await senderPage?.close();
      await recipientPage?.close();
      if (conversationId) {
        // A group room goes away when its last member leaves.
        await matrixClient(senderActor).leave(conversationId);
        await matrixClient(recipientActor).leave(conversationId);
        conversationId = '';
      }
    } finally {
      try {
        await deleteDisposableUser(sender);
      } finally {
        await deleteDisposableUser(recipient);
      }
    }
  });

  /** The conversation's open thread, or a skip when the browser cannot reach Matrix. */
  const openThread = async (page: Page): Promise<void> => {
    const path = await matrixSendPath(page);
    test.skip(!path.reachable, path.reachable ? '' : path.reason);
    await openChatPanel(page);
    await openConversation(page, [groupName]);
  };

  /** The conversation's stored files, as the recipient reads them (Phoenix `files(resource: <room>)`). */
  const storedFiles = async () =>
    must(await readFiles(uuidOf(conversationId), recipientActor), 'files(conversation)').files.edges.map(
      e => e.node
    );

  test('MA-1 — a PDF sent in a conversation reaches the other member, and storage serves exactly that file to members only', async ({ browser }) => {
    const page = senderPage!.page;
    const payload = pdfPayload(`j11-minutes-${uid}.pdf`, `J11 MA-1 ${uid}`);
    await openThread(page);

    expect(await storedFiles(), 'the conversation starts without files').toEqual([]);

    const panel = chatPanel(page);
    await pickFile(
      page,
      panel.getByRole('button', { name: 'Attach files', exact: true }),
      payload
    );
    const staged = panel.getByRole('list', { name: 'Files to send' });
    await expect(staged).toContainText(payload.name);
    const uploaded = page.waitForResponse(r =>
      r.url().includes(MATRIX_MEDIA_UPLOAD)
    );
    await panel.getByRole('button', { name: 'Send', exact: true }).click();
    expect((await uploaded).ok(), 'media upload HTTP status').toBe(true);
    await expect(staged).toBeHidden();

    // Read-back 1: the server placed the file in the conversation's bucket
    // (asynchronously, when the message event comes back from Matrix) and the
    // message carries it.
    await expect
      .poll(async () => (await storedFiles()).length, {
        message: 'one file stored for the conversation',
        timeout: 30_000,
      })
      .toBe(1);
    const [document] = await storedFiles();
    // The listing answers `name: null` for a message attachment although the
    // file is stored under its name (seen 2026-12-13, cause not traced), so the
    // name is checked where a member sees it: the recipient's download link.
    expect(
      { mime: document.mime, size: document.size },
      'the stored attachment'
    ).toEqual({ mime: payload.mimeType, size: payload.buffer.length });

    // Read-back 2: the other member downloads exactly the sent bytes.
    await expectServesExactly(document.url, payload, recipientActor);
    // Read-back 3: a signed-in user outside the conversation is refused.
    await expectDownloadRefused(
      document.url,
      payload,
      TestUser.NON_SPACE_MEMBER
    );

    // The recipient's thread offers the file, linked to the stored document.
    // A fresh load, so the thread is read from the server and not from a
    // client cache that only ever saw the conversation empty.
    const other = recipientPage!.page;
    // The address the recipient's client fetches the attachment from.
    const mediaFetch = other.waitForRequest(
      r => r.url().includes(MATRIX_MEDIA_DOWNLOAD),
      { timeout: 60_000 }
    );
    await other.reload();
    await openThread(other);
    // Same budget as chat-avatars' expectMessageReceived: the thread loads through Matrix.
    const download = chatPanel(other).getByRole('link', {
      name: `Download ${payload.name}`,
      exact: true,
    });
    await expect(download).toBeVisible({ timeout: 30_000 });
    // The link holds an in-page copy (a `blob:` address) the client fetched
    // from the homeserver as the recipient, so it is read inside the page:
    // it must be the sent bytes.
    const offered = await download.evaluate(async link => {
      const blob = await (await fetch((link as HTMLAnchorElement).href)).blob();
      return {
        type: blob.type,
        bytes: Array.from(new Uint8Array(await blob.arrayBuffer())),
      };
    });
    // The in-page copy is typed application/octet-stream (so the browser saves
    // it and does not render it); the stored MIME type is read-back 2's.
    expect(await download.getAttribute('download'), 'the name the file is saved under').toBe(payload.name);
    expect(
      Buffer.from(offered.bytes).equals(payload.buffer),
      'the offered file is the sent bytes'
    ).toBe(true);

    // The address behind the link is the homeserver's media download. The
    // recipient's session is served the sent bytes from it (the control for
    // the refusal below), and a signed-in user outside the conversation is
    // refused with theirs: 404, the homeserver's answer for media the caller
    // may not see (seen 2026-12-13).
    const mediaRequest = await mediaFetch;
    const mediaUrl = mediaRequest.url();
    // The homeserver wants the client's name and one client-instance id on
    // every request. Both sides send a fresh instance id, so the only
    // difference between the two requests is who is signed in.
    const clientHeaders = () => ({
      'x-alkemio-client': mediaRequest.headers()['x-alkemio-client'],
      'x-alkemio-client-instance': randomUUID(),
    });
    const asRecipient = await other.request.get(mediaUrl, {
      headers: clientHeaders(),
    });
    expect(asRecipient.status(), 'the recipient reads the media address').toBe(200);
    expect(
      (await asRecipient.body()).equals(payload.buffer),
      'the media address serves the sent bytes'
    ).toBe(true);
    const outsider = await openPersonaPage(
      browser,
      TestUserManager.users.nonSpaceMember.email
    );
    try {
      const refused = await outsider.page.request.get(mediaUrl, {
        headers: clientHeaders(),
      });
      expect(
        refused.status(),
        'an outsider is refused the media address'
      ).toBe(404);
      expect(
        (await refused.body()).includes(payload.buffer),
        'the refusal carries none of the file'
      ).toBe(false);
    } finally {
      await outsider.close();
    }
  });

  test('MA-2 — a file type the conversation does not accept is refused in the composer, and nothing is uploaded', async () => {
    const page = senderPage!.page;
    const refused = executablePayload(
      `j11-setup-${uid}.exe`,
      `J11 MA-2 ${uid}`
    );
    const control = pdfPayload(
      `j11-control-${uid}.pdf`,
      `J11 MA-2 control ${uid}`
    );
    await openThread(page);
    const documentsBefore = (await storedFiles()).length;

    const uploads: string[] = [];
    page.on('request', request => {
      if (request.url().includes(MATRIX_MEDIA_UPLOAD))
        uploads.push(request.url());
    });

    const panel = chatPanel(page);
    const attach = panel.getByRole('button', {
      name: 'Attach files',
      exact: true,
    });
    await pickFile(page, attach, refused);
    await expect(
      panel.getByText(`${refused.name} has an unsupported file type.`, {
        exact: true,
      })
    ).toBeVisible();
    await expect(
      panel.getByRole('list', { name: 'Files to send' })
    ).toHaveCount(0);

    // Positive control: an accepted file is staged by the same button…
    await pickFile(page, attach, control);
    const staged = panel.getByRole('list', { name: 'Files to send' });
    await expect(staged).toContainText(control.name);
    // …and removed again without sending: selection alone uploads nothing.
    await staged
      .getByRole('button', { name: `Remove ${control.name}`, exact: true })
      .click();
    await expect(staged).toHaveCount(0);

    expect(uploads, 'no file left the browser').toEqual([]);
    expect(
      (await storedFiles()).length,
      'nothing was stored'
    ).toBe(documentsBefore);
  });
});
