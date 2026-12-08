import { inflateRawSync } from 'node:zlib';
import {
  assignPlan,
  createDocument,
  DocDraftPurpose,
  DocType,
  downloadFile,
  PostKind,
  postBlueprint,
  readPlans,
  readPost,
  readSpace,
  TestUser,
  updateDocument,
  UpdatePolicy,
  type GraphqlActor,
} from '@alkemio/tests-lib';
import { must } from '../helpers/lib-actor.helper';
import { createCalloutPost } from '../callouts/callout-posts.helper';

/**
 * Office document (Collabora) primitives of the content-editing walk: the Space's plan, the seed, the document as an
 * actor reads it, and the text of its STORED file. Collabora renders its tiles on canvas, so a typed paragraph is
 * never in any DOM: the stored file is the only text oracle there is.
 */

const OFFICE_PLAN = 'SPACE_FEATURE_OFFICE_DOCUMENTS';
const OFFICE_ENTITLEMENT = 'space-flag-office-documents';

/**
 * Give the Space the office-documents plan (legacy `entitleSpaceForOfficeDocuments`): without it a post framed by an
 * office document is refused with ENTITLEMENT "entitlement unavailable". The platform admin assigns it (a Space admin
 * is answered FORBIDDEN), and the Space's own entitlements are read back, so the seed fails here and not at the create.
 */
export const entitleSpaceForOfficeDocuments = async (spaceId: string): Promise<void> => {
  const plan = must(await readPlans(TestUser.GLOBAL_ADMIN), 'readPlans').plans.find(
    candidate => candidate.name === OFFICE_PLAN
  );
  if (!plan) throw new Error(`this stack has no ${OFFICE_PLAN} plan`);
  must(await assignPlan({ plan: plan.id, target: spaceId }, TestUser.GLOBAL_ADMIN), `assignPlan(${OFFICE_PLAN})`);
  const space = must(await readSpace(spaceId, TestUser.GLOBAL_ADMIN), `readSpace(${spaceId})`).node as {
    entitlements?: { name: string }[] | null;
  } | null;
  const held = (space?.entitlements ?? []).map(entitlement => entitlement.name);
  if (!held.includes(OFFICE_ENTITLEMENT)) {
    throw new Error(`Space ${spaceId} does not hold ${OFFICE_ENTITLEMENT} after ${OFFICE_PLAN} was assigned: ${held.join(', ')}`);
  }
};

/**
 * A published post framed by a BLANK text document (stored with zero bytes until an editor saves), which the Space's
 * contributors may edit. The Space must hold the office-documents plan.
 *
 * The document is created as a draft of the Space and adopted by the post, the client's path for an imported or
 * copied document (client-web useCalloutCreation). It is NOT the client's path for "Create new › Text Document":
 * PHOENIX DEFECT (2026-12-07, phoenix 78226a9): that blueprint (`{ type: 'document', data: { doc_type: 'office_text',
 * engine: 'wopi', role: 'content', has_content: false } }`) is answered `createPost` → INTERNAL "internal error",
 * from the API and from the Create Post dialog alike, while the file service logs `POST /internal/file → 500 "failed
 * to store internal file"`. Seed through the blueprint again when it is fixed.
 *
 * The editing mode is set to CONTRIBUTORS explicitly: a new document is ADMINS-only on Phoenix today (PHOENIX DEFECT,
 * see `letContributorsEditMemo` in memo.helpers.ts), where the legacy server let every contributor write a Collabora
 * document.
 */
export const createOfficeTextPost = async (
  spaceId: string,
  title: string,
  actor: GraphqlActor
): Promise<{ calloutId: string; documentId: string }> => {
  const draft = must(
    await createDocument(
      {
        parent: spaceId,
        docType: DocType.OfficeText,
        displayName: title,
        draft: true,
        draftPurpose: DocDraftPurpose.CalloutDraft,
      },
      actor
    ),
    `office document draft "${title}"`
  ).createDocument.node as { id: string } | null;
  if (!draft?.id) throw new Error(`office document draft "${title}": no node`);
  const blueprint = postBlueprint({ displayName: title, kind: PostKind.DOCUMENT }) as { nodes: unknown[] };
  blueprint.nodes.push({ key: 'content', parent: 'post', type: 'document', adopt: draft.id, role: 'CONTENT' });
  const post = await createCalloutPost({ parent: spaceId, displayName: title, blueprint }, actor);
  const updated = must(
    await updateDocument(draft.id, { updatePolicy: UpdatePolicy.Contributors }, actor),
    `updateDocument(${draft.id}, CONTRIBUTORS)`
  ).updateDocument;
  if (updated.updatePolicy !== UpdatePolicy.Contributors) {
    throw new Error(`document ${draft.id}: editing mode is ${updated.updatePolicy} after setting CONTRIBUTORS`);
  }
  return { calloutId: post.id, documentId: draft.id };
};

export type OfficeDocument = {
  id: string;
  docType: string;
  /** The stored file the document's content pointer names NOW: re-read it on every poll, never cache it. */
  contentFileId: string | null;
  /** What `actor` may do with the document (`Document.can.privileges`). */
  privileges: string[];
};

/** The office document framing a post, as `actor` reads it (legacy `lookup.callout.framing.collaboraDocument`). */
export const readCalloutOfficeDocument = async (calloutId: string, actor: GraphqlActor): Promise<OfficeDocument> => {
  const post = must(await readPost(calloutId, actor), `post ${calloutId}`).post;
  const document = (post?.content as {
    document?: { id: string; docType: string; contentFile: { id: string } | null; can: { privileges: string[] } };
  } | null)?.document;
  if (!document) throw new Error(`post ${calloutId} frames no document this actor can read`);
  return {
    id: document.id,
    docType: document.docType,
    contentFileId: document.contentFile?.id ?? null,
    privileges: document.can.privileges,
  };
};

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;

/** One entry of a zip archive, read through the central directory (the local header may carry zero sizes). */
const unzipEntry = (zip: Buffer, name: string): Buffer | undefined => {
  let eocd = -1;
  for (
    let i = zip.length - 22;
    i >= Math.max(0, zip.length - 22 - 0xffff);
    i -= 1
  ) {
    if (zip.readUInt32LE(i) === EOCD_SIGNATURE) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return undefined;
  const entries = zip.readUInt16LE(eocd + 10);
  let cursor = zip.readUInt32LE(eocd + 16);
  for (let n = 0; n < entries; n += 1) {
    if (zip.readUInt32LE(cursor) !== CENTRAL_SIGNATURE) return undefined;
    const method = zip.readUInt16LE(cursor + 10);
    const compressedSize = zip.readUInt32LE(cursor + 20);
    const nameLength = zip.readUInt16LE(cursor + 28);
    const extraLength = zip.readUInt16LE(cursor + 30);
    const commentLength = zip.readUInt16LE(cursor + 32);
    const localOffset = zip.readUInt32LE(cursor + 42);
    const entryName = zip.toString(
      'utf8',
      cursor + 46,
      cursor + 46 + nameLength
    );
    if (entryName === name) {
      if (zip.readUInt32LE(localOffset) !== LOCAL_SIGNATURE) return undefined;
      const dataStart =
        localOffset +
        30 +
        zip.readUInt16LE(localOffset + 26) +
        zip.readUInt16LE(localOffset + 28);
      const data = zip.subarray(dataStart, dataStart + compressedSize);
      if (method === 0) return Buffer.from(data);
      if (method === 8) return inflateRawSync(data);
      throw new Error(`unsupported zip compression method ${method}`);
    }
    cursor += 46 + nameLength + extraLength + commentLength;
  }
  return undefined;
};

const XML_ENTITIES: Record<string, string> = {
  '&lt;': '<',
  '&gt;': '>',
  '&amp;': '&',
  '&quot;': '"',
  '&apos;': "'",
};

/** Named XML entities and decimal / hexadecimal character references, in one pass. */
const decodeEntities = (text: string): string =>
  text.replace(/&(?:lt|gt|amp|quot|apos|#\d+|#x[0-9a-fA-F]+);/g, (entity) =>
    entity.startsWith('&#x')
      ? String.fromCodePoint(parseInt(entity.slice(3, -1), 16))
      : entity.startsWith('&#')
      ? String.fromCodePoint(parseInt(entity.slice(2, -1), 10))
      : XML_ENTITIES[entity]
  );

/** `<text:s/>` is one space; `<text:s text:c="N"/>` is N spaces. */
const odfSpaces = (element: string): string =>
  ' '.repeat(Number(/text:c="(\d+)"/.exec(element)?.[1] ?? 1));

/** OpenDocument `content.xml`: `text:p` / `text:h` in document order. */
const odfParagraphs = (xml: string): string[] => {
  const paragraphs: string[] = [];
  const element = /<text:(p|h)(?:\s[^>]*)?(?:\/>|>([\s\S]*?)<\/text:\1>)/g;
  for (let match = element.exec(xml); match; match = element.exec(xml)) {
    paragraphs.push(
      decodeEntities(
        (match[2] ?? '')
          .replace(/<text:s(?:\s[^>]*)?\/>/g, odfSpaces)
          .replace(/<text:tab(?:\s[^>]*)?\/>/g, '\t')
          .replace(/<text:line-break(?:\s[^>]*)?\/>/g, '\n')
          .replace(/<[^>]+>/g, '')
      ).trim()
    );
  }
  return paragraphs;
};

/** WordprocessingML `word/document.xml`: `w:p` in document order, the text of its `w:t` runs. */
const wordParagraphs = (xml: string): string[] => {
  const paragraphs: string[] = [];
  const element = /<w:p(?:\s[^>]*)?(?:\/>|>([\s\S]*?)<\/w:p>)/g;
  for (let match = element.exec(xml); match; match = element.exec(xml)) {
    const inner = (match[1] ?? '')
      .replace(/<w:tab(?:\s[^>]*)?\/>/g, '<w:t>\t</w:t>')
      .replace(/<w:br(?:\s[^>]*)?\/>/g, '<w:t>\n</w:t>');
    let text = '';
    const run = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g;
    for (let t = run.exec(inner); t; t = run.exec(inner)) text += t[1];
    paragraphs.push(decodeEntities(text).trim());
  }
  return paragraphs;
};

/**
 * The paragraphs of an office document file, in document order, trimmed,
 * empty ones included. Never collapsed to one string: an order oracle needs
 * the paragraphs. COOL saves in the document's own format, and the platform
 * stores a blank WORDPROCESSING document as a DOCX (WordprocessingML), so both
 * formats are read: OpenDocument (`content.xml`) and DOCX (`word/document.xml`).
 * An empty file (a blank document no editor has saved yet is stored with zero
 * bytes) has no paragraphs. Throws `not an office document` for bytes that are
 * neither.
 */
export const officeDocumentParagraphs = (file: Buffer): string[] => {
  if (file.length === 0) return [];
  const odf = unzipEntry(file, 'content.xml');
  if (odf) return odfParagraphs(odf.toString('utf8'));
  const word = unzipEntry(file, 'word/document.xml');
  if (word) return wordParagraphs(word.toString('utf8'));
  throw new Error(
    'not an office document (neither content.xml nor word/document.xml)'
  );
};

/**
 * The text of a stored office file, as the actor reads its bytes from the file service. `bytes` is 0 for a document
 * nobody has saved yet; a refused or failed read throws, so "no paragraphs" is never the result of a failed read.
 */
export const readOfficeDocumentText = async (
  fileId: string,
  actor: GraphqlActor
): Promise<{ paragraphs: string[]; bytes: number }> => {
  const file = await downloadFile(fileId, actor);
  if (file.status !== 200) throw new Error(`office document fetch failed: ${file.status}`);
  return { paragraphs: officeDocumentParagraphs(file.body), bytes: file.body.length };
};
