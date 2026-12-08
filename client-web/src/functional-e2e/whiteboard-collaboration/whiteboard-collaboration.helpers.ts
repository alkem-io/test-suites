import { expect, type Locator, type Page } from '@playwright/test';
import {
  assignPlan,
  downloadFile,
  type GraphqlActor,
  PostKind,
  postBlueprint,
  readPlans,
  readPost,
  readSpace,
  readWhiteboard,
  TestUser,
  UniqueIDGenerator,
  updateDocument,
  UpdatePolicy,
  type WhiteboardDocumentRead,
} from '@alkemio/tests-lib';
import { createCalloutPost } from '../callouts/callout-posts.helper';
import { must } from '../helpers/lib-actor.helper';
import { connectWhiteboardPeer, storedElementsOf, type RawElement, type WhiteboardPeer } from './whiteboard-peer';

export { connectWhiteboardPeer, type RawElement, type WhiteboardPeer };

/** The plan that lets more than one session edit a whiteboard at once, and the entitlement it carries. */
const MULTI_USER_PLAN = 'SPACE_FEATURE_WHITEBOARD_MULTI_USER';
const MULTI_USER_ENTITLEMENT = 'space-flag-whiteboard-multi-user';

/**
 * A published document post framing an EMPTY whiteboard (legacy: a whiteboard-framed callout), editable by the
 * Space's members: a blueprint document starts with `updatePolicy: ADMINS` on Phoenix, where the legacy framing
 * whiteboard let contributors edit, so the seed states CONTRIBUTORS (a member is then admitted `write` to the room;
 * with ADMINS the room admits them `read`, reason `no-update-access`).
 */
export const createWhiteboardPost = async (
  spaceId: string,
  displayName: string
): Promise<{ calloutId: string; whiteboardId: string }> => {
  const blueprint = postBlueprint({ displayName, kind: PostKind.DOCUMENT }) as { nodes: unknown[] };
  blueprint.nodes.push({
    key: 'doc',
    parent: 'post',
    type: 'document',
    profile: { display_name: 'Whiteboard' },
    attributes: [],
    data: { has_content: false, role: 'content', doc_type: 'excalidraw', engine: 'yjs' },
  });
  const post = await createCalloutPost({ parent: spaceId, displayName, blueprint }, TestUser.SPACE_ADMIN);
  const read = must(await readPost(post.id, TestUser.SPACE_ADMIN), `post ${post.id}`).post;
  const whiteboardId = (read?.content as { document?: { id: string } } | null)?.document?.id;
  if (!whiteboardId) throw new Error(`document post ${displayName} has no content document`);
  await letContributorsEdit(whiteboardId);
  return { calloutId: post.id, whiteboardId };
};

/** Set a whiteboard's update policy to CONTRIBUTORS (see `createWhiteboardPost`); the answer is checked. */
export const letContributorsEdit = async (whiteboardId: string): Promise<void> => {
  const updated = must(
    await updateDocument(whiteboardId, { updatePolicy: UpdatePolicy.Contributors }, TestUser.SPACE_ADMIN),
    `updateDocument(${whiteboardId}, CONTRIBUTORS)`
  ).updateDocument;
  expect(updated.updatePolicy, 'the whiteboard lets contributors edit').toBe(UpdatePolicy.Contributors);
};

/**
 * Give the Space the multi-user whiteboard plan (legacy `entitleSpaceForWhiteboardMultiUser`): without it the room
 * admits ONE writer and every further session `read`, reason `multi-user-not-allowed`, so a Node peer next to an
 * open editor could not write. The plan is assigned by the platform admin and the Space's own entitlements are read
 * back: the seed fails here, not as a refused write later.
 */
export const entitleSpaceForWhiteboardMultiUser = async (spaceId: string): Promise<void> => {
  const plans = must(await readPlans(TestUser.GLOBAL_ADMIN), 'readPlans').plans;
  const plan = plans.find(candidate => candidate.name === MULTI_USER_PLAN);
  if (!plan) throw new Error(`this stack has no ${MULTI_USER_PLAN} plan`);
  must(await assignPlan({ plan: plan.id, target: spaceId }, TestUser.GLOBAL_ADMIN), `assignPlan(${MULTI_USER_PLAN})`);
  const space = must(await readSpace(spaceId, TestUser.GLOBAL_ADMIN), `readSpace(${spaceId})`).node as {
    entitlements?: { name: string }[] | null;
  } | null;
  expect(
    (space?.entitlements ?? []).map(entitlement => entitlement.name),
    'the Space holds the multi-user whiteboard entitlement'
  ).toContain(MULTI_USER_ENTITLEMENT);
};
/** What Phoenix serves of a whiteboard: a `Document` (legacy `lookup.whiteboard`). */
export type WhiteboardDocument = WhiteboardDocumentRead;

/**
 * The whiteboard's document as `actor` reads it (legacy `readWhiteboardState`). Phoenix answers a board the actor
 * may not read like one that does not exist: `undefined` here, never a throw; any other failure throws.
 */
export const readWhiteboardDocument = async (
  whiteboardId: string,
  actor: GraphqlActor = TestUser.GLOBAL_ADMIN
): Promise<WhiteboardDocument | undefined> => {
  const result = await readWhiteboard(whiteboardId, actor);
  if (result.error) {
    const codes = result.error.errors.map(error => error.code);
    if (codes.length === 1 && (codes[0] === 'NOT_FOUND' || codes[0] === 'FORBIDDEN')) return undefined;
    throw new Error(`readWhiteboardDocument(${whiteboardId}) failed: ${JSON.stringify(result.error.errors)}`);
  }
  return result.data.node ?? undefined;
};

/**
 * The whiteboard's elements as STORED: its content file downloaded as `actor` and decoded (see `storedElementsOf`).
 * A load from storage that needs no room release; `undefined` while the board was never saved.
 */
export const readStoredWhiteboard = async (
  whiteboardId: string,
  actor: GraphqlActor = TestUser.GLOBAL_ADMIN
): Promise<{ contentVersion: number; elements: Record<string, RawElement> } | undefined> => {
  const document = await readWhiteboardDocument(whiteboardId, actor);
  if (!document?.contentFile) return undefined;
  const file = await downloadFile(document.contentFile.id, actor);
  if (file.status !== 200) throw new Error(`whiteboard ${whiteboardId}: content file answered ${file.status}`);
  return { contentVersion: document.contentVersion, elements: storedElementsOf(new Uint8Array(file.body)) };
};

import { baseUrl } from '../helpers/space-access.helper';
import { getWhiteboardEditorDialog } from '../templates-CRD/template-types/forms/whiteboards/whiteboard-dialog';
import { TestScenarioFactory, type OrganizationWithSpaceModel } from '../helpers/scenario.helper';

/**
 * Shared by the whiteboard-collaboration walks (excalidraw-yjs#13): the Space
 * seed, how a browser opens the editor, how it draws, and the "is the editor
 * still alive" oracle. The raw-document oracle is the Node peer in the lib
 * (`connectWhiteboardPeer`); the second angle on it is `editorElement`, the
 * element as the editor's own scene holds it. Nothing here reads canvas pixels.
 */

export type WhiteboardSpace = {
  scenario: OrganizationWithSpaceModel;
  calloutId: string;
  whiteboardId: string;
  calloutTitle: string;
};

/**
 * A fresh Space with the multi-user whiteboard plan and one callout framing an
 * empty whiteboard that contributors may edit. Members: space.admin (admin),
 * space.member, qa.user.
 */
export const seedWhiteboardSpace = async (
  name: string,
  record: (scenario: OrganizationWithSpaceModel) => void
): Promise<WhiteboardSpace> => {
  const uid = UniqueIDGenerator.getID();
  const scenario = await TestScenarioFactory.createBaseScenario({
    name: `${name}-${uid}`,
    space: {
      collaboration: { addTutorialCallouts: false },
      community: {
        admins: [TestUser.SPACE_ADMIN],
        members: [TestUser.SPACE_ADMIN, TestUser.SPACE_MEMBER, TestUser.QA_USER],
      },
    },
  });
  record(scenario);
  const calloutTitle = `${name} ${uid} whiteboard callout`;
  const { calloutId, whiteboardId } = await createWhiteboardPost(scenario.space.id, calloutTitle);
  await entitleSpaceForWhiteboardMultiUser(scenario.space.id);
  return { scenario, calloutId, whiteboardId, calloutTitle };
};

/** Page errors of one page, collected from the moment it is called. */
export const collectPageErrors = (page: Page): string[] => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  return errors;
};

/** The editor dialog, and the controls the walks use. */
export const editorOf = (page: Page): Promise<Locator> => getWhiteboardEditorDialog(page);

/**
 * Open the whiteboard of the seeded callout in the editor: Space page → callout
 * link → "Open whiteboard" → the editor dialog, waited until its toolbar and
 * canvas exist (the editor is editable, not just mounted).
 */
export const openWhiteboardInEditor = async (page: Page, space: WhiteboardSpace): Promise<Locator> => {
  await page.goto(`${baseUrl}/${space.scenario.space.nameId}`);
  await page.getByRole('link', { name: new RegExp(`Open .*${space.calloutTitle}`) }).click();
  await page.getByRole('dialog').getByRole('button', { name: /open whiteboard/i }).click();
  const editor = await editorOf(page);
  await expect(editor.getByTitle(/^Rectangle —/)).toBeVisible();
  await expect(editor.locator('canvas.excalidraw__canvas.interactive').first()).toBeVisible();
  return editor;
};

export const canvasOf = (editor: Locator): Locator => editor.locator('canvas.excalidraw__canvas.interactive').first();

/** The geometry of one element as the editor's scene holds it (after the library's read-side defaults). */
export type EditorElement = {
  id: string;
  type: string;
  isDeleted: boolean;
  x: number;
  y: number;
  width: number;
  height: number;
  points?: number[][];
  /** Text elements only (additive: read from the scene element's `text`). */
  text?: string;
};

/**
 * One element as the EDITOR holds it — the second angle next to the raw document
 * the Node peer reads: an update the peer sees in the doc is only "applied" once
 * the editor's scene derived it. Canvas content has no DOM and client-web never
 * installs the Excalidraw debug global, so this walks the React fiber of the
 * interactive canvas up to the Excalidraw app instance and reads
 * `scene.getElement(id)`. That is editor state, not a CSS or DOM accident; it is
 * the same read on the dev and the production bundle (verified 2026-11-03/04 on
 * the local stack and on acc). Undefined when the editor is not mounted or does
 * not know the element.
 */
export const editorElement = (editor: Locator, id: string): Promise<EditorElement | undefined> =>
  canvasOf(editor).evaluate((canvas, elementId) => {
    const fiberKey = Object.keys(canvas).find(key => key.startsWith('__reactFiber$'));
    type Fiber = { stateNode?: { scene?: { getElement?: (id: string) => unknown } }; return?: Fiber };
    let fiber: Fiber | undefined = fiberKey ? (canvas as unknown as Record<string, Fiber>)[fiberKey] : undefined;
    while (fiber) {
      const app = fiber.stateNode;
      if (app?.scene?.getElement) {
        const element = app.scene.getElement(elementId) as Partial<EditorElement> | null | undefined;
        if (!element) return undefined;
        const { id, type, isDeleted, x, y, width, height, points, text } = element;
        return { id, type, isDeleted, x, y, width, height, points, text } as EditorElement;
      }
      fiber = fiber.return;
    }
    throw new Error('editorElement: no Excalidraw app instance above the interactive canvas');
  }, id);

/** Collaborators other than yourself, as Excalidraw's UserList shows them (a class locator: canvas apps expose no role here). */
export const collaboratorAvatars = (editor: Locator): Locator => editor.locator('.UserList .Avatar');

const OOPS = (page: Page): Locator => page.getByRole('heading', { name: 'Oops!' });
const WENT_WRONG = (page: Page): Locator => page.getByText('Looks like something went wrong');

/**
 * Two animation frames: whatever React was going to render for a message that
 * has already been delivered (a throw included) has been rendered. Not a time
 * wait — it resolves on the browser's own frame callbacks.
 */
export const settleFrames = (page: Page): Promise<void> =>
  page.evaluate(
    () =>
      new Promise<void>(resolve => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      })
  );

/**
 * The editor of `page` survived: the dialog with the `Drawing canvas` region is
 * visible (primary oracle) and the top-level error page ("Oops!" /
 * "Looks like something went wrong") is not (secondary one).
 */
export const expectEditorAlive = async (page: Page, who: string): Promise<void> => {
  await settleFrames(page);
  await expect(OOPS(page), `${who}: the crash page is showing`).toHaveCount(0);
  await expect(WENT_WRONG(page), `${who}: the crash copy is showing`).toHaveCount(0);
  const editor = page.getByRole('dialog').filter({ has: page.getByText('Drawing canvas') });
  await expect(editor.last(), `${who}: the editor dialog is gone`).toBeVisible();
};

/**
 * Wait until `page` has shown `count` other collaborators — OR the crash page
 * appeared, so a crash fails at the oracle that names it rather than as a
 * missing avatar.
 */
export const waitForCollaborators = async (page: Page, editor: Locator, count: number, who: string): Promise<void> => {
  await expect
    .poll(async () => (await OOPS(page).count()) > 0 || (await collaboratorAvatars(editor).count()) === count, {
      message: `${who}: waiting for ${count} collaborator avatar(s)`,
    })
    .toBe(true);
};

/** Drag with the mouse in `steps` moves, in canvas-relative coordinates. */
export const dragOnCanvas = async (
  page: Page,
  editor: Locator,
  from: { x: number; y: number },
  to: { x: number; y: number },
  steps = 8
): Promise<void> => {
  const box = await canvasOf(editor).boundingBox();
  if (!box) throw new Error('the whiteboard canvas has no bounding box');
  await page.mouse.move(box.x + from.x, box.y + from.y);
  await page.mouse.down();
  await page.mouse.move(box.x + to.x, box.y + to.y, { steps });
  await page.mouse.up();
};

/** Pick a toolbar tool by its title ("Arrow — A or 5"); the radio inputs are visually hidden. */
export const pickTool = async (editor: Locator, title: RegExp): Promise<void> => {
  await editor.getByTitle(title).click();
};

/** Close every peer; never throws, so one failed close cannot hide the test's own verdict. */
export const closePeers = async (peers: WhiteboardPeer[]): Promise<void> => {
  while (peers.length > 0) await peers.pop()?.close().catch(() => undefined);
};
