import {
  createDocument,
  deleteDocument,
  deletePost,
  DocDraftPurpose,
  DocType,
  downloadFile,
  PostKind,
  postBlueprint,
  readDocument,
  readPost,
  updateDocument,
  UpdatePolicy,
  type GraphqlActor,
} from '@alkemio/tests-lib';
import type { Locator, Page } from '@playwright/test';
import * as Y from 'yjs';
import { must } from '../helpers/lib-actor.helper';
import { createCalloutPost } from '../callouts/callout-posts.helper';

/**
 * Memo (Phoenix: a RICHTEXT document) primitives shared by content-editing and memo-pdf-download.
 */

export type MemoPost = {
  /** The post (legacy callout) the memo frames. */
  calloutId: string;
  /** The post's deep link, relative to the gateway origin. */
  url: string;
  /** The memo document. */
  memoId: string;
};

/**
 * A published document post framed by a memo that already holds `markdown`, created the way the client's
 * create-callout dialog does it (client-web useCalloutCreation › createDraft): a RICHTEXT draft of the space
 * with `initialMarkdown`, then the post, whose blueprint adopts that draft as its content document.
 * An empty `markdown` gives the blueprint's own empty document instead (the client's path when the form's memo
 * is left empty).
 */
export const createMemoPost = async (
  spaceId: string,
  calloutTitle: string,
  memoTitle: string,
  markdown: string,
  actor: GraphqlActor
): Promise<MemoPost> => {
  const blueprint = postBlueprint({ displayName: calloutTitle, kind: PostKind.DOCUMENT }) as { nodes: unknown[] };
  let draftId = '';
  if (markdown) {
    const draft = must(
      await createDocument(
        {
          parent: spaceId,
          docType: DocType.Richtext,
          displayName: memoTitle,
          initialMarkdown: markdown,
          draft: true,
          draftPurpose: DocDraftPurpose.CalloutDraft,
        },
        actor
      ),
      `memo draft "${memoTitle}"`
    ).createDocument.node as { id: string } | null;
    if (!draft?.id) throw new Error(`memo draft "${memoTitle}": no node`);
    draftId = draft.id;
    blueprint.nodes.push({ key: 'content', parent: 'post', type: 'document', adopt: draft.id, role: 'CONTENT' });
  } else {
    blueprint.nodes.push({
      key: 'content',
      parent: 'post',
      type: 'document',
      profile: { display_name: memoTitle },
      attributes: [],
      data: { has_content: false, role: 'content', doc_type: 'richtext', engine: 'yjs' },
    });
  }
  let post: { id: string };
  try {
    post = await createCalloutPost({ parent: spaceId, displayName: calloutTitle, blueprint }, actor);
  } catch (error) {
    // The post never existed, so nothing adopted the draft: remove it (best effort) before failing.
    if (draftId) await deleteDocument(draftId, actor).catch(() => undefined);
    throw error;
  }
  try {
    const read = must(await readPost(post.id, actor), `post ${post.id}`).post;
    const memoId = (read?.content as { document?: { id: string } } | null)?.document?.id;
    if (!memoId) throw new Error(`memo post "${calloutTitle}" has no content document`);
    if (!read?.url) throw new Error(`memo post "${calloutTitle}" has no url`);
    return { calloutId: post.id, url: read.url, memoId };
  } catch (error) {
    // The caller never learns the post's id, so it cannot clean it up: remove it (best effort) before failing.
    await deletePost(post.id, actor).catch(() => undefined);
    throw error;
  }
};

/**
 * Sets the memo's editing mode to CONTRIBUTORS, so the Space's members may edit it.
 *
 * PHOENIX DEFECT (2026-12-07, phoenix 78226a9): a new memo is created with the editing mode ADMINS, so a Space member
 * reads `can.edit: false` and privileges without UPDATE_CONTENT and is admitted read-only. The legacy server created
 * memos (and whiteboards) with CONTRIBUTORS (memo.service.ts:78), and Phoenix's own decision B3.8 says "update_policy
 * default 'contributors'" (specs/000-domain-model/map/decisions/B3.md), yet the seeded type default of the
 * `content_update` fact is `admins` (migrations/0001_initial.up.sql:6197) and the client's create blueprint sends no
 * `update_policy`. A walk that needs a member to edit sets the mode explicitly; drop the call when the default is fixed.
 */
export const letContributorsEditMemo = async (memoId: string, actor: GraphqlActor): Promise<void> => {
  const updated = must(
    await updateDocument(memoId, { updatePolicy: UpdatePolicy.Contributors }, actor),
    `updateDocument(${memoId}, CONTRIBUTORS)`
  ).updateDocument;
  if (updated.updatePolicy !== UpdatePolicy.Contributors) {
    throw new Error(`memo ${memoId}: editing mode is ${updated.updatePolicy} after setting CONTRIBUTORS`);
  }
};

export type MemoContent = {
  /** The STORED content's top-level blocks, as text, in order. */
  paragraphs: string[];
  /** Moves when a save of the collaboration service reaches core (legacy `Memo.updatedDate`). */
  updatedAt: string;
  /** The stored checkpoint's version. */
  contentVersion: number;
  /** What `actor` may do with the memo (`Document.can.privileges`). */
  privileges: string[];
};

/**
 * A memo as the platform STORES it, read as `actor` (legacy `lookup.memo { markdown updatedDate authorization }`):
 * the document through GraphQL, then the checkpoint its content pointer names (`Document.contentFile`), downloaded
 * from the file service as the same actor and decoded. The checkpoint is a bare Yjs v2 snapshot whose `default` XML
 * fragment is the editor's document, one element per block. It is NOT the live room: a typed paragraph shows here
 * only once the collaboration service has saved, and a save that never moved the pointer shows the old content.
 */
export const readMemoContent = async (memoId: string, actor: GraphqlActor): Promise<MemoContent> => {
  const node = must(await readDocument(memoId, actor), `memo ${memoId}`).node as {
    updatedAt?: string;
    contentVersion?: number;
    contentFile?: { id: string } | null;
    can?: { privileges: string[] };
  } | null;
  if (!node?.can || node.updatedAt === undefined || node.contentVersion === undefined) {
    throw new Error(`memo ${memoId} is not readable by this actor`);
  }
  let paragraphs: string[] = [];
  if (node.contentFile) {
    const file = await downloadFile(node.contentFile.id, actor);
    if (file.status !== 200) throw new Error(`memo ${memoId}: checkpoint ${node.contentFile.id} answered ${file.status}`);
    const doc = new Y.Doc();
    try {
      Y.applyUpdateV2(doc, new Uint8Array(file.body));
      paragraphs = doc
        .getXmlFragment('default')
        .toArray()
        .map(block => blockText(block));
    } finally {
      doc.destroy();
    }
  }
  return {
    paragraphs,
    updatedAt: node.updatedAt,
    contentVersion: node.contentVersion,
    privileges: node.can.privileges,
  };
};

/** The text of one block of the stored memo: its text runs, marks and inline wrappers dropped. */
const blockText = (node: Y.XmlElement | Y.XmlText | Y.XmlHook): string => {
  if (node instanceof Y.XmlText) {
    return node
      .toDelta()
      .map((op: { insert?: unknown }) => (typeof op.insert === 'string' ? op.insert : ''))
      .join('');
  }
  if (node instanceof Y.XmlElement) return node.toArray().map(blockText).join('');
  return '';
};

/**
 * The open memo dialog.
 *
 * CLIENT DEFECT (2026-12-07, client-web 60a2f211f on phoenix 78226a9): the dialog of a post's memo has NO title and
 * so no accessible name. Its header is an empty `<h2>`: the client reads the title from `Document.about.displayName`
 * (useMemoManager), and Phoenix serves `about` only for a standalone document, so a content document answers
 * `about: null`. The legacy dialog was named after the memo's own title, which is how these walks located it
 * (`getByRole('dialog', { name: <memo title>, exact: true })`). Until the title is back, the dialog is located by the
 * one control only it has; go back to the named locator when it is.
 */
export const memoDialog = (page: Page): Locator =>
  page.getByRole('dialog').filter({ has: page.getByRole('button', { name: 'Download PDF', exact: true }) });
