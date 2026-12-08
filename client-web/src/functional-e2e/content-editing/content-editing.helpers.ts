import {
  expect,
  type FrameLocator,
  type Locator,
  type Page,
} from '@playwright/test';
import { PostKind, postBlueprint, readPost, TestUser, UniqueIDGenerator } from '@alkemio/tests-lib';
import { must } from '../helpers/lib-actor.helper';
import { createCalloutPost } from '../callouts/callout-posts.helper';
import { createMemoPost, letContributorsEditMemo, memoDialog } from './memo.helpers';
import { createOfficeTextPost, entitleSpaceForOfficeDocuments } from './office-document.helpers';
import type { WhiteboardPeer } from './phoenix-gaps';
import { baseUrl, teardownScenario } from '../helpers/space-access.helper';
import {
  closePeers,
  entitleSpaceForWhiteboardMultiUser,
  letContributorsEdit,
  type WhiteboardSpace,
} from '../whiteboard-collaboration/whiteboard-collaboration.helpers';
import { SpacePrivacyMode, TestScenarioFactory, type OrganizationWithSpaceModel } from '../helpers/scenario.helper';

/**
 * Shared by the three content-editing walks (W2 journey 5): the private Space
 * seed per content type, the memo and Collabora openers, the memo paragraph
 * reader, and the teardown. The whiteboard editor's own helpers (open, draw,
 * `editorElement`) are the ones of `whiteboard-collaboration/`.
 *
 * The oracle of every case is a server or service read-back, never the editor:
 * the whiteboard's raw Yjs doc and the durability barrier (lib peer), the
 * memo's stored checkpoint (`readMemoContent`), the Collabora document's stored
 * bytes (`readOfficeDocumentText`).
 */

export type ContentKind = 'whiteboard' | 'memo' | 'collabora';

export type SeededContent = {
  scenario: OrganizationWithSpaceModel;
  uid: string;
  calloutId: string;
  /** The callout's heading on the Space page. */
  calloutTitle: string;
  whiteboardId?: string;
  memoId?: string;
  /** The memo's own title: it differs from the callout's, so the two dialogs are distinguishable. */
  memoTitle?: string;
  calloutUrl?: string;
  collaboraDocumentId?: string;
};

/**
 * A PRIVATE Space (so the second persona's reads are member reads) with the
 * admin and the member, and ONE framed callout of the requested kind.
 * `record` is called with the scenario the moment it exists, so a half-failed
 * `beforeAll` can still be torn down.
 */
export const seedContentSpace = async (
  kind: ContentKind,
  uid: string,
  record: (scenario: OrganizationWithSpaceModel) => void
): Promise<SeededContent> => {
  const scenario = await TestScenarioFactory.createBaseScenario({
    name: `content-${kind}-${uid}`,
    space: {
      collaboration: {
        addTutorialCallouts: false,
        addPostCollectionCallout: false,
      },
      settings: { privacy: { mode: SpacePrivacyMode.Private } },
      community: {
        admins: [TestUser.SPACE_ADMIN],
        members: [TestUser.SPACE_ADMIN, TestUser.SPACE_MEMBER],
      },
    },
  });
  record(scenario);
  const spaceId = scenario.space.collaboration.calloutsSetId;
  switch (kind) {
    case 'whiteboard': {
      const calloutTitle = `WB callout ${uid}`;
      const { calloutId, documentId } = await createDocumentPost(spaceId, calloutTitle, 'excalidraw', 'Whiteboard');
      // The two legacy defaults the whiteboard walks rely on, stated on Phoenix: contributors may edit the board (a
      // blueprint document starts ADMINS-only, so a member's editor would be read-only), and the Space holds the
      // multi-user whiteboard plan (without it the room admits ONE writer: the Node peer next to an open editor, or a
      // guest next to the peer, would be admitted `read`, reason `multi-user-not-allowed`). Both are read back.
      await letContributorsEdit(documentId);
      await entitleSpaceForWhiteboardMultiUser(scenario.space.id);
      return { scenario, uid, calloutId, calloutTitle, whiteboardId: documentId };
    }
    case 'memo': {
      const calloutTitle = `Memo callout ${uid}`;
      const memoTitle = `Memo ${uid}`;
      // Seeded with one paragraph (`Seed ${uid}`), as the walks read it back before they type.
      const memo = await createMemoPost(spaceId, calloutTitle, memoTitle, `Seed ${uid}`, TestUser.SPACE_ADMIN);
      // The member edits in E10-2: see `letContributorsEditMemo` (a new memo is ADMINS-only on Phoenix today).
      await letContributorsEditMemo(memo.memoId, TestUser.SPACE_ADMIN);
      return { scenario, uid, calloutId: memo.calloutId, calloutTitle, memoId: memo.memoId, memoTitle, calloutUrl: memo.url };
    }
    case 'collabora': {
      const calloutTitle = `Doc ${uid}`;
      // The Space needs the office-documents plan before the document exists (legacy `entitleSpaceForOfficeDocuments`).
      await entitleSpaceForOfficeDocuments(scenario.space.id);
      const { calloutId, documentId } = await createOfficeTextPost(spaceId, calloutTitle, TestUser.SPACE_ADMIN);
      return { scenario, uid, calloutId, calloutTitle, collaboraDocumentId: documentId };
    }
  }
};

/**
 * A document-framed post (legacy whiteboard / memo framed callout): the post blueprint carries its content
 * document as a child node (`data.has_content: false` = starts empty; `doc_type` excalidraw | richtext).
 */
export const createDocumentPost = async (
  spaceId: string,
  displayName: string,
  docType: 'excalidraw' | 'richtext',
  documentTitle: string
): Promise<{ calloutId: string; documentId: string; url: string | null }> => {
  const blueprint = postBlueprint({ displayName, kind: PostKind.DOCUMENT }) as { nodes: unknown[] };
  blueprint.nodes.push({
    key: 'doc',
    parent: 'post',
    type: 'document',
    profile: { display_name: documentTitle },
    attributes: [],
    data: { has_content: false, role: 'content', doc_type: docType, engine: 'yjs' },
  });
  const post = await createCalloutPost({ parent: spaceId, displayName, blueprint }, TestUser.SPACE_ADMIN);
  const read = must(await readPost(post.id, TestUser.SPACE_ADMIN), `post ${post.id}`).post;
  const documentId = (read?.content as { document?: { id: string } } | null)?.document?.id;
  if (!documentId) throw new Error(`document post ${displayName} has no content document`);
  return { calloutId: post.id, documentId, url: read?.url ?? null };
};

/** The whiteboard editor helpers take the shape of the whiteboard-collaboration seed. */
export const asWhiteboardSpace = (seeded: SeededContent): WhiteboardSpace => ({
  scenario: seeded.scenario,
  calloutId: seeded.calloutId,
  whiteboardId: seeded.whiteboardId ?? '',
  calloutTitle: seeded.calloutTitle,
});

/**
 * File-level teardown: peers are closed first (never throwing), then the Space
 * tree and organization go, and a leak fails the hook.
 */
export const teardownContent = async (
  scenario: OrganizationWithSpaceModel | undefined,
  peers: WhiteboardPeer[] = []
): Promise<void> => {
  await closePeers(peers);
  await teardownScenario(scenario);
};

/**
 * A memo's paragraphs as `Memo.markdown` serialises them: blocks separated by
 * blank lines. Exact and in order, so "the new text appeared somewhere" cannot pass.
 */
export const paragraphsOf = (markdown: string | null | undefined): string[] =>
  (markdown ?? '')
    .trim()
    .split(/\n{2,}/)
    .map(block => block.trim());

/**
 * Open the memo of the seeded callout: the callout's deep link, then the
 * callout DIALOG (named after the callout), then its "Open Memo", then the memo
 * dialog (`memoDialog`: it has no name on Phoenix today). Opening the memo from the Space page
 * behind a lazily arriving callout dialog makes it nameless (see
 * authz-admin-guard/memo-sign-action-gate.spec.ts, nightlies 2026-10-22 and 2026-10-27).
 */
export const openMemo = async (
  page: Page,
  seeded: SeededContent
): Promise<{ dialog: Locator; editor: Locator }> => {
  await page.goto(seeded.calloutUrl ?? '');
  const calloutDialog = page.getByRole('dialog', {
    name: seeded.calloutTitle,
    exact: true,
  });
  await expect(calloutDialog).toBeVisible();
  await calloutDialog.getByRole('button', { name: 'Open Memo' }).click();
  const dialog = memoDialog(page);
  await expect(dialog).toBeVisible();
  await expect(
    dialog.getByRole('button', { name: 'Close', exact: true })
  ).toBeVisible();
  // `.ProseMirror` is the editor's own class: it has no role for its editable root.
  return { dialog, editor: dialog.locator('.ProseMirror').first() };
};

/**
 * Append a new paragraph holding `text` at the END of the memo. The caret is put there by clicking the last
 * paragraph and pressing End, and the selection is READ BACK before any key that edits: a click on the editor
 * root right after the dialog opens was seen (2026-11-09, local stack) landing before the collaborative content
 * had settled, which left the caret at the start of the document and made "Enter + type" prepend instead of append.
 *
 * The read-back covers the EDITOR's selection as well as the browser's. On its first focus ProseMirror starts a
 * 20 ms timer that writes its own selection back into the page when the two differ. With several files running
 * at once the click's selection can reach the editor after that timer: the page then shows the caret at the end
 * while the editor still holds the start, and the timer moves the caret back there (seen 2026-11-17, three
 * workers: the browser's selection read "end" 9 ms before Enter landed at the start). Once the editor itself
 * holds the end, the timer can only write the end.
 */
export const appendMemoParagraph = async (
  page: Page,
  editor: Locator,
  text: string
): Promise<void> => {
  await expect(async () => {
    await editor.getByRole('paragraph').last().click();
    await page.keyboard.press('End');
    const caret = await editor.evaluate(root => {
      const selection = root.ownerDocument.getSelection();
      const last = root.querySelector('p:last-of-type');
      const node = selection?.anchorNode ?? null;
      const inPage = Boolean(
        selection?.isCollapsed &&
        last &&
        node &&
        last.contains(node) &&
        selection.anchorOffset === (node.textContent ?? '').length
      );
      // Tiptap puts its editor on the ProseMirror root element.
      const state = (
        root as unknown as {
          editor?: {
            state: {
              doc: { lastChild: { content: { size: number } } | null };
              selection: {
                empty: boolean;
                $anchor: { parent: unknown; parentOffset: number };
              };
            };
          };
        }
      ).editor?.state;
      const lastBlock = state?.doc.lastChild;
      const inEditor = Boolean(
        state &&
        lastBlock &&
        state.selection.empty &&
        state.selection.$anchor.parent === lastBlock &&
        state.selection.$anchor.parentOffset === lastBlock.content.size
      );
      return { inPage, inEditor };
    });
    expect(
      caret,
      'the caret sits at the end of the last paragraph, in the page and in the editor'
    ).toEqual({ inPage: true, inEditor: true });
  }).toPass();
  await page.keyboard.press('Enter');
  await page.keyboard.type(text);
};

/**
 * Open the Collabora document of the seeded callout from the Space page and wait until COOL has loaded it.
 *
 * - The editor is a full-screen dialog named after the document (`calloutTitle`, the title the seed gave it)
 *   that mounts `iframe[title="Document Editor"]`.
 * - client-web's footer has NO "connected" text and starts at "Saved", so it is no readiness signal. COOL's own
 *   status bar ("Page 1 of 1", rendered once the document is loaded) is the probe.
 * - CODE shows a "What's new" welcome modal (an iframe inside the editor frame) once per browser profile, and it
 *   swallows the keystrokes meant for the document. It arrives after the load, from COOL itself. Rather than wait a
 *   fixed time for a modal that may never come, the helper asks COOL's own decision (`welcomeState`): it waits while
 *   COOL still means to show it, dismisses it with Escape once it shows, and goes on at once when COOL will not show
 *   it. The first typed edit's "Unsaved changes" stays the proof that keys reached the document.
 */
export const openDocument = async (
  page: Page,
  seeded: SeededContent
): Promise<{ dialog: Locator; frame: FrameLocator }> => {
  await page.goto(spaceUrl(seeded));
  await page
    .getByRole('button', { name: 'Open Document', exact: true })
    .click();
  const dialog = page.getByRole('dialog', {
    name: seeded.calloutTitle,
    exact: true,
  });
  await expect(dialog).toBeVisible();
  // The dialog shows "The document editor is temporarily unavailable" instead when the server cannot mint the editor
  // URL (`openDocument` answers an error: the file service's WOPI routes unreachable from core, Collabora down, no
  // office-documents plan). That is an environment red, and it is meant to be loud.
  await expect(
    dialog.locator('iframe[title="Document Editor"]'),
    'the Collabora editor did not mount: check openDocument on this stack (file service WOPI reachable from core, WOPI_COLLABORA_URL, CODE up)'
  ).toBeVisible();
  const frame = dialog.frameLocator('iframe[title="Document Editor"]');
  await expect(frame.getByText(/^Page \d+ of \d+$/)).toBeVisible();
  const welcome = frame.locator('iframe.iframe-welcome-modal');
  await expect
    .poll(() => welcomeState(frame, welcome), {
      message:
        "COOL's welcome modal: shown, or not coming (COOL's own decision)",
    })
    .not.toBe('pending');
  if ((await welcomeState(frame, welcome)) === 'shown') {
    await page.keyboard.press('Escape');
    await expect(welcome).toBeHidden();
  }
  return { dialog, frame };
};

/**
 * Where COOL's welcome modal stands, from COOL's own state inside the editor frame:
 * - `shown`: the modal is visible;
 * - `pending`: COOL means to show it and has not yet (`app.map.welcome.shouldWelcome()`, the check COOL itself runs on
 *   load, with `autoShowWelcome` and the not-a-guest condition: a fresh profile that has not dismissed it, and its
 *   content has not failed to load);
 * - `none`: it will not show (the welcome is disabled, closed through its own button in this profile, or its content
 *   failed to load).
 * Read it only before the modal is dismissed: Escape hides the modal without recording the dismissal, so COOL still
 * answers "would welcome" afterwards (observed 2026-11-10, CODE on the local stack).
 * Throws when `app.map` is missing: COOL's internals moved, see the plan's rebaseline register.
 */
const welcomeState = async (
  frame: FrameLocator,
  welcome: Locator
): Promise<'shown' | 'pending' | 'none'> => {
  if (await welcome.isVisible()) return 'shown';
  type CoolWindow = {
    autoShowWelcome?: boolean;
    app?: {
      map?: {
        welcome?: { isGuest: () => boolean; shouldWelcome: () => boolean };
      };
    };
  };
  const decision = await frame.locator('html').evaluate(() => {
    const cool = window as unknown as CoolWindow;
    if (!cool.app?.map) return 'no-map';
    const handler = cool.app.map.welcome;
    return handler &&
      cool.autoShowWelcome &&
      !handler.isGuest() &&
      handler.shouldWelcome()
      ? 'pending'
      : 'none';
  });
  if (decision === 'no-map') {
    throw new Error(
      "COOL's window.app.map is missing in the editor frame: rebaseline the welcome-modal check"
    );
  }
  return decision;
};

/** The footer's save chip: "Saved" / "Saving…" / "Unsaved changes" / "Error saving". It STARTS at "Saved". */
export const saveStatus = (dialog: Locator, text: string): Locator =>
  dialog.getByText(text, { exact: true });

export const spaceUrl = (seeded: SeededContent): string =>
  `${baseUrl}/${seeded.scenario.space.nameId}`;

export const newUid = (): string => UniqueIDGenerator.getID();
