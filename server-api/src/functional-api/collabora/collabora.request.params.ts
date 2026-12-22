 
import { createHash } from 'node:crypto';
import { readFileSync, type PathLike } from 'node:fs';
import nodePath from 'node:path';
import {
  createDocument,
  createPost,
  DocDraftPurpose,
  DocType,
  downloadFile,
  execute,
  openDocument,
  PostKind,
  queryHarnessDb,
  readPost,
  testConfig,
  TestUser,
  UniqueIDGenerator,
  uploadFile,
  UploadAction,
  type GraphqlActor,
  type GraphqlResult,
} from '@alkemio/tests-lib';

/**
 * Collabora (office) documents on Phoenix: a legacy CollaboraDocument is a `Document` with an office `docType`
 * (OFFICE_TEXT, …) and engine `wopi`. A framing document is the content document of a `document` post; a
 * contribution document is the content document of a `document` response under a post whose response policy allows
 * `office_text`. `openDocument` answers the WOPI editor session (legacy `collaboraEditorUrl`), `requestUpload` with
 * REPLACE_CONTENT replaces the bytes (legacy `replaceCollaboraDocument`, S28-UPLOAD-TICKET-GRANT), and
 * `createDocument({ file })` imports an upload (legacy `importCollaboraDocument`).
 *
 * Entitlement: office documents need the space flag `space-flag-office-documents` (legacy plan
 * SPACE_FEATURE_OFFICE_DOCUMENTS). `assignPlan` is not mounted in Phoenix core, so it is granted the way Phoenix's own
 * tests do (cmd/core/document_create_office_test.go `officeFlag`): a space-scope plan row through the harness DB.
 */

export const ODT_MIME = 'application/vnd.oasis.opendocument.text';

/** Grants a space the office-documents flag (harness SQL; loopback stack only). */
export const grantOfficeDocuments = async (spaceId: string): Promise<void> => {
  await queryHarnessDb(
    `WITH p AS (INSERT INTO license_plan(name, scope) VALUES ($1, 'space') RETURNING id),
          e AS (INSERT INTO plan_entitlement(plan_id, entitlement) SELECT id, 'space-flag-office-documents' FROM p)
     INSERT INTO plan_assignment(plan_id, target_entity_id) SELECT id, $2 FROM p`,
    [`qa-office-${UniqueIDGenerator.getID()}`, spaceId]
  );
};

/**
 * A blank office document as a post's content. PHOENIX DEFECT (worked around): a blank office node in the post
 * blueprint (`data: { has_content: false, doc_type: 'office_text', engine: 'wopi' }`) fails with INTERNAL — server log
 * "createPost transaction: ingest the blank office_text document: file ingest: status 500" — while `createDocument`
 * makes a blank one fine. So the blank is made as a draft in the space and adopted by the post blueprint (the path
 * phoenix cmd/core/post_controls_test.go exercises: `{ type: 'document', role: 'CONTENT', adopt: <draft> }`).
 */
const officeDocumentNode = async (space: string, displayName: string, actor: GraphqlActor) => {
  const draft = await createDocument({ parent: space, displayName, docType: DocType.OfficeText, draft: true, draftPurpose: DocDraftPurpose.CalloutDraft }, actor);
  const id = (draft as any).data?.createDocument?.node?.id;
  if (!id) throw new Error(`office draft ${displayName}: ${JSON.stringify((draft as any).error)}`);
  return { key: 'body', parent: 'post', type: 'document', role: 'CONTENT', adopt: id };
};

const postBlueprintWith = (displayName: string, data: Record<string, unknown>, children: unknown[]) => ({
  v: 1,
  root: 'post',
  nodes: [
    {
      key: 'post',
      parent: null,
      type: 'post',
      data: { settings: {}, response_policy: {}, ...data },
      profile: { display_name: displayName },
      attributes: [],
    },
    ...children,
  ],
  choiceSets: [],
  labels: [],
  references: [],
  links: [],
  defaults: [],
  files: [],
  assets: {},
  artifacts: {},
  bindings: { assets: {}, documents: {} },
});

const contentDocumentId = async (postId: string, actor: GraphqlActor): Promise<string> => {
  const read = await readPost(postId, actor);
  const id = (read as any).data?.post?.content?.document?.id;
  if (!id) throw new Error(`post ${postId} has no content document: ${JSON.stringify((read as any).error ?? (read as any).data)}`);
  return id;
};

const createdPostId = (result: GraphqlResult<any>, what: string): string => {
  const id = (result as any).data?.createPost?.node?.id;
  if (!id) throw new Error(`${what}: ${JSON.stringify((result as any).error ?? (result as any).data)}`);
  return id;
};

/** A `document` post framed by a blank office document (legacy Collabora-framed callout). */
export const createCollaboraFramingCallout = async (
  parent: string,
  displayName: string,
  actor: GraphqlActor = TestUser.GLOBAL_ADMIN
): Promise<{ calloutId: string; documentId: string }> => {
  const created = await createPost(
    {
      parent,
      displayName,
      publish: true,
      blueprint: postBlueprintWith(displayName, { content_kind: PostKind.DOCUMENT }, [await officeDocumentNode(parent, displayName, actor)]),
    },
    actor
  );
  const calloutId = createdPostId(created, `framing post ${displayName}`);
  return { calloutId, documentId: await contentDocumentId(calloutId, actor) };
};

/** A post collecting office-document responses, with one response (legacy Collabora contribution callout). */
export const createCollaboraContributionCallout = async (
  space: string,
  displayName: string,
  actor: GraphqlActor = TestUser.GLOBAL_ADMIN
): Promise<{ calloutId: string; responseId: string; documentId: string }> => {
  const collection = await createPost(
    {
      parent: space,
      displayName,
      publish: true,
      responseKind: PostKind.DOCUMENT,
      responsePolicy: { allowed_document_types: ['office_text'] },
    },
    actor
  );
  const calloutId = createdPostId(collection, `collection post ${displayName}`);
  const response = await createPost(
    {
      parent: calloutId,
      displayName: `${displayName} doc`,
      publish: true,
      blueprint: postBlueprintWith(`${displayName} doc`, { content_kind: PostKind.DOCUMENT }, [await officeDocumentNode(space, `${displayName} doc`, actor)]),
    },
    actor
  );
  const responseId = createdPostId(response, `office response ${displayName}`);
  return { calloutId, responseId, documentId: await contentDocumentId(responseId, actor) };
};

export type EditorUrlResult = { editorUrl: string; accessTokenTTL: number; token: string; kind: string };

export type TimedEditorUrl = {
  result?: EditorUrlResult;
  errors?: { message: string; code?: string }[];
  elapsedMs: number;
};

/** `openDocument` (legacy `collaboraEditorUrl`), timed. `accessTokenTTL` is the session's expiry in epoch ms. */
export const getCollaboraEditorUrl = async (documentId: string, actor: GraphqlActor = TestUser.GLOBAL_ADMIN): Promise<TimedEditorUrl> => {
  const started = Date.now();
  const res = await openDocument(documentId, actor);
  const elapsedMs = Date.now() - started;
  if ('error' in res && res.error) return { errors: res.error.errors, elapsedMs };
  const s = (res as any).data.openDocument;
  return { result: { editorUrl: s.editorUrl, token: s.token, kind: s.kind, accessTokenTTL: Date.parse(s.expiresAt) }, elapsedMs };
};

export const getCollaboraEditorUrlNoAuth = (documentId: string) => getCollaboraEditorUrl(documentId, 'anonymous');

/**
 * The Office editor's own calls, made with a session token the way Collabora makes them (through the gateway, token in
 * the query string). They are the only place where a session that outlived its holder's access can be seen: the
 * GraphQL side checks the caller on every request, these check only the stored session.
 */
const officeFileUrl = (documentId: string, token: string, suffix = '') =>
  `${testConfig.baseUrl}/wopi/files/${documentId}${suffix}?access_token=${encodeURIComponent(token)}`;

export type OfficeFileInfo = { status: number; userId?: string; userCanWrite?: boolean };

/** What the editor is told about the document and its user (WOPI CheckFileInfo). 401 once the session is gone. */
export const officeSessionInfo = async (documentId: string, token: string): Promise<OfficeFileInfo> => {
  const res = await fetch(officeFileUrl(documentId, token));
  if (res.status !== 200) return { status: res.status };
  const body = (await res.json()) as { UserId?: string; UserCanWrite?: boolean };
  return { status: 200, userId: body.UserId, userCanWrite: body.UserCanWrite };
};

/** HTTP status of the editor's download of the document (WOPI GetFile). */
export const officeSessionDownload = async (documentId: string, token: string): Promise<number> => (await fetch(officeFileUrl(documentId, token, '/contents'))).status;

/** HTTP status of the editor's save of `content` (WOPI PutFile). Only for sessions expected to be refused. */
export const officeSessionSave = async (documentId: string, token: string, content: Buffer): Promise<number> =>
  (await fetch(officeFileUrl(documentId, token, '/contents'), { method: 'POST', body: new Uint8Array(content) })).status;

/** `Document.saveServiceAvailable` (legacy `collaboraServiceAvailable`): read lazily, no session minted (L202). */
export const getCollaboraServiceAvailable = (documentId: string, actor: GraphqlActor = TestUser.GLOBAL_ADMIN) =>
  execute('query SaveServiceAvailable($id: UUID!) { node(id: $id) { id ... on Document { saveServiceAvailable } } }' as any, { id: documentId }, actor) as Promise<
    GraphqlResult<{ node: { id: string; saveServiceAvailable: boolean | null } | null }>
  >;

/** A document as `actor` reads it (about, docType, content file). */
export const readOfficeDocument = (documentId: string, actor: GraphqlActor = TestUser.GLOBAL_ADMIN) =>
  execute(
    'query OfficeDocument($id: UUID!) { node(id: $id) { id ... on Document { docType engine role about { displayName } contentVersion contentFile { id mime size } } } }' as any,
    { id: documentId },
    actor
  ) as Promise<GraphqlResult<{ node: any }>>;

const mimeOf = (file: string) => (file.endsWith('.odt') ? ODT_MIME : file.endsWith('.png') ? 'image/png' : 'application/octet-stream');

/** Replaces a document's bytes (requestUpload REPLACE_CONTENT + PUT) and renames it. Returns the result or the error. */
export const replaceCollaboraDocument = async (
  fixture: string,
  documentId: string,
  displayName?: string,
  actor: GraphqlActor = TestUser.GLOBAL_ADMIN
): Promise<{ data?: { replaceCollaboraDocument: any }; errors?: unknown }> => {
  try {
    await uploadFile(
      {
        owner: documentId,
        action: UploadAction.REPLACE_CONTENT,
        mime: mimeOf(fixture),
        content: readFileSync(fixture),
        fileName: nodePath.basename(fixture),
        displayName,
      },
      actor
    );
  } catch (e) {
    return { errors: [{ message: (e as Error).message }] };
  }
  const read = await readOfficeDocument(documentId, actor);
  const node = (read as any).data?.node;
  return { data: { replaceCollaboraDocument: node ? { id: node.id, profile: { displayName: node.about?.displayName }, document: node } : null } };
};

/**
 * Imports an office file as a response document under `calloutId` (legacy `importCollaboraDocument`): the file is
 * uploaded into the space's bucket (`requestUpload` CREATE_AND_ATTACH, destination `attachment`), a draft office
 * document is created from it (`createDocument({ file, draft: true })` — the type comes from the file, the name from
 * the file name without its extension when none is given), and a `document` response under the post adopts it.
 */
export const importCollaboraDocument = async (
  fixture: string,
  calloutId: string,
  displayName?: string,
  actor: GraphqlActor = TestUser.GLOBAL_ADMIN
): Promise<{ data?: { importCollaboraDocument: any }; errors?: unknown }> => {
  const space = (await readPost(calloutId, actor) as any).data?.post?.space?.id as string | undefined;
  if (!space) return { errors: [{ message: `post ${calloutId} has no readable space` }] };
  let fileId: string;
  try {
    fileId = (
      await uploadFile(
        { owner: space, mime: mimeOf(fixture), content: readFileSync(fixture), fileName: nodePath.basename(fixture), destination: 'attachment', displayName: nodePath.basename(fixture) },
        actor
      )
    ).id;
  } catch (e) {
    return { errors: [{ message: (e as Error).message }] };
  }
  const draft = await createDocument({ parent: space, docType: DocType.OfficeText, file: fileId, displayName, draft: true, draftPurpose: DocDraftPurpose.CalloutDraft }, actor);
  if ('error' in draft && draft.error) return { errors: draft.error.errors };
  const doc = (draft as any).data.createDocument.node;
  const name = doc.about?.displayName ?? displayName ?? 'imported document';
  const response = await createPost(
    {
      parent: calloutId,
      displayName: name,
      publish: true,
      blueprint: postBlueprintWith(name, { content_kind: PostKind.DOCUMENT }, [{ key: 'body', parent: 'post', type: 'document', role: 'CONTENT', adopt: doc.id }]),
    },
    actor
  );
  if ('error' in response && response.error) return { errors: response.error.errors };
  const responseId = (response as any).data.createPost.node.id as string;
  return {
    data: {
      importCollaboraDocument: {
        id: responseId,
        collaboraDocument: { id: await contentDocumentId(responseId, actor), documentType: doc.docType, profile: { displayName: doc.about?.displayName } },
      },
    },
  };
};

/** Fixture paths, resolved relative to this file. */
export const collaboraFixtures = {
  import: nodePath.join(__dirname, 'files-to-upload', 'collabora-import.odt'),
  replacement: nodePath.join(__dirname, 'files-to-upload', 'collabora-replacement.odt'),
  /** A non-OfficeDocs file, for the refused-replace ordering check. */
  invalid: nodePath.join(__dirname, '..', 'storage', 'files-to-upload', 'image.png'),
};

/** sha256 of a fixture file. */
export const fixtureHash = (absolutePath: PathLike): string => createHash('sha256').update(readFileSync(absolutePath)).digest('hex');

/** sha256 of a stored file's bytes as `actor` downloads them. */
export const fetchDocumentBytesHash = async (fileId: string, actor: GraphqlActor = TestUser.GLOBAL_ADMIN): Promise<string> => {
  const res = await downloadFile(fileId, actor);
  if (res.status !== 200) throw new Error(`download ${fileId}: ${res.status}`);
  return createHash('sha256').update(res.body).digest('hex');
};
