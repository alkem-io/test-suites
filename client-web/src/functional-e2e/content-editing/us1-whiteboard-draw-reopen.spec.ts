// spec: client-web/src/functional-e2e/content-editing/content-editing-test-plan.md
// W2 journey 5 (docs/qa/server-rebuild/plan.md § W2), whiteboard: E8-1 … E8-4.
//
// A whiteboard `Document` has no scene field in GraphQL and canvas pixels are not in the
// DOM, so the board's content is read these ways instead (plan ruling L-1):
//   - the RAW Yjs document of the live room, through the Node peer (`connectWhiteboardPeer`),
//   - the collaboration service's own durability answer (`awaitDurable`: it said
//     `persisted`, i.e. the room's state is in the stores) — never the footer
//     "Saved", which only means "sent",
//   - the STORED checkpoint itself: the document's content file, downloaded and decoded (`readStoredWhiteboard`),
//   - the editor's own scene in a second browser (`editorElement`),
//   - plus the document's `updatedAt` / `contentVersion`, which move when the service's save reaches core.
//
//   author `space.admin` (browser, the editor) · peer P (space.admin's session, the oracle, E8-1 only)
//   colleague `space.member` (a second browser context) · private Space, own seed
//
// Phoenix: the board is a Document (`readWhiteboardDocument`); its preview is rendered by the collaboration service
// from the saved scene (`Document.preview`), not uploaded by the client on close, and there is ONE preview file (no
// separate CARD visual). The preview mode has no GraphQL read; it is `auto` unless set, and the seed never sets it.
//
// The chain is serial: draw (E8-1) → reopen as the author and as the member
// (E8-2) → the card preview (E8-3) → a cold load after the room is released
// (E8-4, `@local-stack`: it needs IDLE_RELEASE_SECONDS=0 on the collaboration service).
//
// What is a load from STORAGE: only E8-4. The peer leaves at the end of E8-1, but the room outlives its last member
// by the service's idle release (30 s by default), so in the nightly E8-2's reopens are served by the still-live room.
// With IDLE_RELEASE_SECONDS=0 (the local-stack runner) the room is released when E8-1's editor closes, and E8-2's
// reopens load from storage too.

import { expect, test, type Locator, type Page } from '@playwright/test';
import { downloadFile, TestUser, TestUserManager } from '@alkemio/tests-lib';
import { readCollaborationRoomsActive } from '../whiteboard-collaboration/collaboration-metrics';
import {
  openPersonaPage,
  type PersonaPage,
} from '../helpers/space-access.helper';
import {
  canvasOf,
  collectPageErrors,
  connectWhiteboardPeer,
  dragOnCanvas,
  editorElement,
  expectEditorAlive,
  openWhiteboardInEditor,
  pickTool,
  readStoredWhiteboard,
  readWhiteboardDocument,
  type RawElement,
  type WhiteboardDocument,
  type WhiteboardPeer,
} from '../whiteboard-collaboration/whiteboard-collaboration.helpers';
import {
  asWhiteboardSpace,
  newUid,
  seedContentSpace,
  spaceUrl,
  teardownContent,
  type SeededContent,
} from './content-editing.helpers';
import { type OrganizationWithSpaceModel } from '../helpers/scenario.helper';

const uid = newUid();
const MARKER = `WB ${uid}`;

let scenario: OrganizationWithSpaceModel | undefined;
let seeded: SeededContent;
let author: PersonaPage | undefined;
const peers: WhiteboardPeer[] = [];
let peer: WhiteboardPeer;

// Recorded by E8-1, read by E8-2 … E8-4.
let rectId = '';
let textId = '';
let rectRaw: RawElement | undefined;
let beforeUpdatedAt = '';
let beforeContentVersion = 0;

test.describe.configure({ mode: 'serial' });

/** The board's document as the author reads it; a board the author cannot read fails the walk here. */
const boardDocument = async (what: string): Promise<WhiteboardDocument> => {
  const document = await readWhiteboardDocument(seeded.whiteboardId!, TestUser.SPACE_ADMIN);
  if (!document) throw new Error(`readWhiteboardDocument (${what}): the author cannot read the board`);
  return document;
};

test.beforeAll(async ({ browser }) => {
  seeded = await seedContentSpace('whiteboard', uid, s => {
    scenario = s;
  });
  author = await openPersonaPage(
    browser,
    TestUserManager.users.spaceAdmin.email
  );
  // Admitted `write` because the Space holds the multi-user plan (the seed asserts it). Closed at the end of E8-1.
  peer = await connectWhiteboardPeer({
    whiteboardId: seeded.whiteboardId!,
    actor: TestUser.SPACE_ADMIN,
  });
  peers.push(peer);
});

// File level, so it also runs when a failure retires the worker mid-file.
test.afterAll(async () => {
  await author?.close();
  await teardownContent(scenario, peers);
  scenario = undefined;
});

const geometry = (el: Record<string, unknown> | undefined) => ({
  type: el?.type,
  isDeleted: el?.isDeleted,
  x: el?.x,
  y: el?.y,
  width: el?.width,
  height: el?.height,
});

/** The editor's own scene must hold the element exactly as the raw document does. */
const expectSceneMatchesRaw = async (
  page: Page,
  editor: Locator,
  who: string
): Promise<void> => {
  await expect
    .poll(async () => geometry(await editorElement(editor, rectId)), {
      message: `${who}: the editor's scene holds the rectangle as stored`,
    })
    .toEqual(geometry(rectRaw));
  await expect
    .poll(async () => (await editorElement(editor, textId))?.text, {
      message: `${who}: the editor's scene holds the stored text`,
    })
    .toBe(MARKER);
  await expectEditorAlive(page, who);
};

test.describe('W2 journey 5 — a whiteboard is drawn on, then reopened', () => {
  test('E8-1 the author draws a rectangle and a text and closes; the board is stored (raw doc holds both, the service answers persisted, the stored checkpoint holds both, updatedAt moved)', async () => {
    const page = author!.page;
    const pageErrors = collectPageErrors(page);

    // Preconditions (positive controls): the peer reads THIS board and it starts empty; nothing is stored yet, and
    // there is no preview (E8-3 relies on it: the preview it finds was rendered after this edit).
    expect(
      peer.liveElements(),
      'the board starts empty at the peer'
    ).toHaveLength(0);
    const before = await boardDocument('before');
    expect(before.contentVersion, 'the board was never saved').toBe(0);
    expect(before.contentFile, 'no stored checkpoint yet').toBeNull();
    expect(before.preview, 'no preview yet').toBeNull();
    beforeUpdatedAt = before.updatedAt;
    beforeContentVersion = before.contentVersion;

    const editor = await openWhiteboardInEditor(
      page,
      asWhiteboardSpace(seeded)
    );
    // Draw at x >= 400: the style panel covers about the left 250 px.
    await pickTool(editor, /^Rectangle —/);
    await dragOnCanvas(page, editor, { x: 450, y: 150 }, { x: 650, y: 260 });
    await pickTool(editor, /^Text —/);
    await canvasOf(editor).click({ position: { x: 500, y: 400 } });
    await page.keyboard.type(MARKER);
    await page.keyboard.press('Escape'); // commits the text element

    // The oracle of record: the RAW document as the live room holds it — exactly those two live elements. It is the
    // room's state, not storage: the durability answer below is what says the room's state is stored.
    // The text element enters the doc on the first keystroke and its value keeps
    // syncing while later keystrokes are in flight, so wait for the whole marker,
    // not just the element count (a remote env read "WB 34d" for "WB 34d3f").
    // A server that drops trailing characters times out here, red.
    const live = await peer.waitFor(() => {
      const elements = peer.liveElements();
      const textSynced = elements.some(
        (el: RawElement) => el.type === 'text' && String(el.text) === MARKER
      );
      return elements.length === 2 && textSynced && elements;
    }, 'the rectangle and the whole marker text to reach the raw document');
    const rects = live.filter((el: RawElement) => el.type === 'rectangle');
    const texts = live.filter((el: RawElement) => el.type === 'text');
    expect(rects, 'exactly one rectangle').toHaveLength(1);
    expect(texts, 'exactly one text').toHaveLength(1);
    expect(
      Number(rects[0].width) > 0 && Number(rects[0].height) > 0,
      'the rectangle has an area'
    ).toBe(true);
    expect(String(texts[0].text), 'the text is the marker').toBe(MARKER);
    rectId = rects[0].id;
    textId = texts[0].id;
    rectRaw = peer.rawElement(rectId);

    // Durable: the service itself says the room's state (both elements, which the peer saw) is stored.
    await peer.awaitDurable();
    // And it is: the stored checkpoint, read from the file store, holds exactly those two elements as the room held
    // them. A load from storage that needs no room release.
    const stored = await readStoredWhiteboard(seeded.whiteboardId!, TestUser.SPACE_ADMIN);
    const storedLive = Object.entries(stored?.elements ?? {}).filter(([, el]) => el.isDeleted !== true);
    expect(storedLive.map(([id]) => id).sort(), 'the stored checkpoint holds exactly the two elements').toEqual(
      [rectId, textId].sort()
    );
    expect(geometry(stored?.elements[rectId]), 'the stored rectangle').toEqual(geometry(rectRaw));
    expect(String(stored?.elements[textId]?.text), 'the stored text').toBe(MARKER);
    // The oracle peer leaves now, so it does not keep the room live for E8-2 … E8-4.
    await peer.close();
    peers.splice(peers.indexOf(peer), 1);
    // Secondary: the document's row was updated after the edit, i.e. the service's save reached core's metadata
    // write (`updatedAt` moved and the content version advanced). It says nothing about the content; the content's
    // durability is the `persisted` answer and the stored checkpoint above.
    await expect
      .poll(async () => Date.parse((await boardDocument('after the edit')).updatedAt), {
        message: "the document's updatedAt moved after the edit",
      })
      .toBeGreaterThan(Date.parse(beforeUpdatedAt));
    expect(
      (await boardDocument('after the edit')).contentVersion,
      'the content version advanced with the save'
    ).toBeGreaterThan(beforeContentVersion);

    // Close the editor.
    await editor.getByRole('button', { name: 'Close whiteboard' }).click();
    await expect(editor).toBeHidden();
    expect(pageErrors, 'no page error while drawing and closing').toEqual([]);
  });

  test('E8-2 the author reloads and reopens, and the member opens it in a fresh context: each editor shows the elements the raw document held', async ({
    browser,
  }) => {
    // Fresh sessions after every earlier one closed. In the nightly the room is still live (idle release 30 s), so this
    // pins the reopen path, not a load from storage (E8-4); see the file header.
    const page = author!.page;
    await page.reload();
    const editor = await openWhiteboardInEditor(
      page,
      asWhiteboardSpace(seeded)
    );
    await expectSceneMatchesRaw(page, editor, 'the author after a reload');
    // History is per session: a disabled Undo proves a FRESH editor session, not the tab's cached scene.
    await expect(editor.getByRole('button', { name: 'Undo' })).toBeDisabled();
    await editor.getByRole('button', { name: 'Close whiteboard' }).click();
    await expect(editor).toBeHidden();

    const member = await openPersonaPage(
      browser,
      TestUserManager.users.spaceMember.email
    );
    try {
      const memberEditor = await openWhiteboardInEditor(
        member.page,
        asWhiteboardSpace(seeded)
      );
      await expectSceneMatchesRaw(
        member.page,
        memberEditor,
        'the member in a fresh context'
      );
      await memberEditor
        .getByRole('button', { name: 'Close whiteboard' })
        .click();
      await expect(memberEditor).toBeHidden();
    } finally {
      await member.close();
    }
  });

  test("E8-3 the board's preview was rendered after the edit, and the callout card on the Space page shows the server's current preview", async () => {
    const page = author!.page;
    // Guards: the preview pipeline silently dropping the preview. E8-1 read NO preview before the edit, so the one
    // found here was rendered from a scene saved after it (the collaboration service renders it from the saved
    // scene, a few seconds after the save). Whether the image depicts the drawing is NOT checked: it is a PNG the
    // author can download, and it is the file the card shows.
    await expect
      .poll(async () => (await boardDocument('preview')).preview?.id ?? '', {
        message: 'the board has a preview after the edit (it had none before)',
      })
      .not.toBe('');
    const preview = (await boardDocument('preview')).preview!;
    expect(preview.mime, 'the preview is a PNG').toBe('image/png');
    const file = await downloadFile(preview.id, TestUser.SPACE_ADMIN);
    expect(file.status, 'the author can download the preview').toBe(200);
    expect(file.body.subarray(0, 8).toString('hex'), 'the preview bytes are a PNG').toBe('89504e470d0a1a0a');

    await page.goto(spaceUrl(seeded));
    // The Space seeds one callout, so the feed holds one whiteboard card: its image is the "Whiteboard" img.
    const image = page
      .getByRole('region', { name: 'Space content feed' })
      .getByRole('button', { name: 'Whiteboard Open Whiteboard' })
      .getByRole('img', { name: 'Whiteboard', exact: true });
    // Compare the card with the server's CURRENT preview on each poll, never with a value read earlier.
    const fileIdOf = (url: string | null | undefined): string =>
      /\/api\/files\/([0-9a-f-]{36})/i.exec(String(url ?? ''))?.[1] ?? '';
    await expect
      .poll(
        async () => {
          const shown = fileIdOf(await image.getAttribute('src'));
          const current = (await boardDocument('preview')).preview?.id ?? '';
          return shown !== '' && shown === current
            ? 'the card shows the stored preview'
            : `card ${shown || '(no image)'} is not the stored preview ${current || '(none)'}`;
        },
        { message: "the card image is the board's stored preview" }
      )
      .toBe('the card shows the stored preview');
    // The image the card points at loads: the browser decoded it.
    await expect
      .poll(() => image.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0), {
        message: 'the card image loaded',
      })
      .toBe(true);
  });

  test(
    'E8-4 the board survives a room release: a fresh peer reads both elements from storage',
    { tag: '@local-stack' },
    async () => {
      // Without release-at-0 the room outlives its last member by the service's default (30 s), the fresh peer would be
      // served from memory, and a green here would prove nothing about storage.
      const metricsUrl = process.env.COLLAB_METRICS_URL;
      if (process.env.COLLAB_IDLE_RELEASE_SECONDS !== '0' || !metricsUrl) {
        throw new Error(
          'stack not set up for E8-4: set IDLE_RELEASE_SECONDS=0 on the collaboration service and publish its :4006, then set COLLAB_IDLE_RELEASE_SECONDS=0 plus COLLAB_METRICS_URL (its /metrics, e.g. http://localhost:4006/metrics) here. ENVIRONMENT LIMIT on the Phoenix local stack (phoenix/deploy/local/compose.yml): the service keeps the 30 s default and publishes only its private :4016'
        );
      }
      const roomsActive = () => readCollaborationRoomsActive(metricsUrl);
      // Barrier: release is asynchronous (the room flushes, then tears down), so a peer that connects before it would
      // join the warm room and read memory. Every member of this board's room has left (E8-1's peer, E8-2's editors),
      // and the gauge is SERVICE-WIDE, so the barrier is "no room is live": it also requires an idle stack (this
      // runner, one worker, nobody else editing on the collaboration-service).
      await expect
        .poll(roomsActive, {
          message:
            "no room is live: this board's room is released (its final flush done)",
        })
        .toBe(0);

      const cold = await connectWhiteboardPeer({
        whiteboardId: seeded.whiteboardId!,
        actor: TestUser.SPACE_MEMBER,
        requireWrite: false,
      });
      peers.push(cold);
      // Positive control: the gauge counts this board's room, so the 0 above was a release, not a gauge that never counts.
      await expect
        .poll(roomsActive, {
          message: "the fresh peer's room is the one live room",
        })
        .toBe(1);
      const text = await cold.waitFor(
        () => cold.rawElement(textId),
        'the text element to load from storage'
      );
      expect(String(text.text), 'the stored text').toBe(MARKER);
      expect(geometry(cold.rawElement(rectId)), 'the stored rectangle').toEqual(
        geometry(rectRaw)
      );
      expect(
        cold.liveElements(),
        'exactly the two stored elements'
      ).toHaveLength(2);
    }
  );
});
