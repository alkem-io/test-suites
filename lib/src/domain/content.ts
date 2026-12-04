import { execute, unwrap } from '../client/graphql';
import type { GraphqlActor } from '../client/actor';
import { resolveActorCookie } from '../client/actor';
import { testConfig } from '../config/config';
import {
  AddClassificationDocument,
  ApplyTemplateDocument,
  AttachFileDocument,
  CreateDocumentDocument,
  CreateTemplateDocument,
  DeleteDocumentDocument,
  DeleteFileDocument,
  DetachFileDocument,
  DocumentDocument,
  FilesDocument,
  LibraryDocument,
  OpenDocumentDocument,
  RemoveClassificationDocument,
  ReplaceDocumentDocument,
  RequestUploadDocument,
  SetTemplateDefaultDocument,
  TemplateDefaultsDocument,
  TemplatesDocument,
  UpdateClassificationDocument,
  UpdateDocumentDocument,
  UpdateTemplateDocument,
  type CreateDocumentInput,
  type CreateTemplateMutationVariables,
  type LibraryFilter,
  type RequestUploadMutationVariables,
  type TemplateKind,
  type UpdateDocumentMutationVariables,
  type UpdateTemplateMutationVariables,
} from '../generated/graphql';

// ── templates ──────────────────────────────────────────────────────────────────────────────────────────────

/** Templates of a scope (a space's templates set, an innovation pack, the platform). */
export const readTemplates = (scope: string, actor: GraphqlActor, kind?: TemplateKind) =>
  execute(TemplatesDocument, { scope, kind }, actor);

export const readTemplateDefaults = (scope: string, actor: GraphqlActor) =>
  execute(TemplateDefaultsDocument, { scope }, actor);

export const readLibrary = (filter: LibraryFilter, actor: GraphqlActor, first = 100) =>
  execute(LibraryDocument, { filter, first }, actor);

export const createTemplate = (variables: CreateTemplateMutationVariables, actor: GraphqlActor) =>
  execute(CreateTemplateDocument, variables, actor);

export const updateTemplate = (
  id: string,
  changes: Omit<UpdateTemplateMutationVariables, 'id'>,
  actor: GraphqlActor,
) => execute(UpdateTemplateDocument, { id, ...changes }, actor);

export const applyTemplate = (target: string, template: string, mode: string, actor: GraphqlActor) =>
  execute(ApplyTemplateDocument, { target, template, mode }, actor);

export const setTemplateDefault = (
  scope: string,
  slot: string,
  actor: GraphqlActor,
  binding: { stage?: string; template?: string } = {},
) => execute(SetTemplateDefaultDocument, { scope, slot, ...binding }, actor);

export const addClassification = (space: string, template: string, actor: GraphqlActor, label?: string) =>
  execute(AddClassificationDocument, { space, template, label }, actor);

export const updateClassification = (
  id: string,
  changes: { label?: string; settings?: unknown; selected?: string[] },
  actor: GraphqlActor,
) => execute(UpdateClassificationDocument, { id, ...changes }, actor);

export const removeClassification = (id: string, actor: GraphqlActor) =>
  execute(RemoveClassificationDocument, { id }, actor);

// ── documents (whiteboards, memos, office documents, PDFs) ────────────────────────────────────────────────

export const createDocument = (input: CreateDocumentInput, actor: GraphqlActor) =>
  execute(CreateDocumentDocument, { input }, actor);

export const readDocument = (id: string, actor: GraphqlActor) => execute(DocumentDocument, { id }, actor);

/** An editor session: WOPI (office) or COLLAB (whiteboard / memo) with its URL and token. */
export const openDocument = (id: string, actor: GraphqlActor) => execute(OpenDocumentDocument, { id }, actor);

export const updateDocument = (
  id: string,
  changes: Omit<UpdateDocumentMutationVariables, 'id'>,
  actor: GraphqlActor,
) => execute(UpdateDocumentDocument, { id, ...changes }, actor);

export const deleteDocument = (id: string, actor: GraphqlActor) => execute(DeleteDocumentDocument, { id }, actor);

export const replaceDocument = (id: string, sourceDocument: string, actor: GraphqlActor) =>
  execute(ReplaceDocumentDocument, { id, sourceDocument }, actor);

// ── files ──────────────────────────────────────────────────────────────────────────────────────────────────

/** Upload actions of `requestUpload`. */
export const UploadAction = {
  CREATE_AND_ATTACH: 'CREATE_AND_ATTACH',
  REPLACE_CONTENT: 'REPLACE_CONTENT',
} as const;

export const requestUpload = (variables: RequestUploadMutationVariables, actor: GraphqlActor) =>
  execute(RequestUploadDocument, variables, actor);

export type UploadedFile = { id: string; mime: string; size: number; reused: boolean; url: string };

/**
 * Uploads bytes the way the client does: `requestUpload` (core's 5-minute grant) then one PUT to the file
 * container with the token as bearer (`phoenix/cmd/file/upload.go`). Returns the file id and its served URL.
 */
export const uploadFile = async (
  args: Omit<RequestUploadMutationVariables, 'size' | 'action'> & {
    content: Buffer;
    fileName: string;
    action?: string;
  },
  actor: GraphqlActor,
): Promise<UploadedFile> => {
  const grant = unwrap(
    await requestUpload(
      {
        owner: args.owner,
        mime: args.mime,
        size: args.content.length,
        action: args.action ?? UploadAction.CREATE_AND_ATTACH,
        destination: args.destination,
        displayName: args.displayName,
        sortOrder: args.sortOrder,
        alt: args.alt,
        aspectRatio: args.aspectRatio,
      },
      actor,
    ),
    'requestUpload',
  ).requestUpload;
  const cookie = await resolveActorCookie(actor);
  const response = await fetch(new URL(grant.url, testConfig.baseUrl), {
    method: 'PUT',
    headers: {
      authorization: `Bearer ${grant.token}`,
      'content-type': args.mime,
      'content-disposition': `attachment; filename="${args.fileName}"`,
      ...(cookie ? { cookie } : {}),
    },
    body: new Uint8Array(args.content),
  });
  const text = await response.text();
  if (response.status !== 200 && response.status !== 201) {
    throw new Error(`upload PUT ${grant.url} failed: ${response.status} ${text.slice(0, 300)}`);
  }
  const body = JSON.parse(text) as { id: string; mime: string; size: number; reused: boolean };
  return { ...body, url: `${testConfig.baseUrl}/api/files/${body.id}` };
};

/** Downloads a file as `actor` (status and bytes; a refused read is a status, not a throw). */
export const downloadFile = async (fileId: string, actor: GraphqlActor) => {
  const cookie = await resolveActorCookie(actor);
  const response = await fetch(`${testConfig.baseUrl}/api/files/${fileId}`, {
    headers: cookie ? { cookie } : {},
  });
  return {
    status: response.status,
    contentType: response.headers.get('content-type'),
    body: Buffer.from(await response.arrayBuffer()),
  };
};

export const attachFile = (
  args: { owner: string; file: string; destination: string; displayName: string; sortOrder?: number; alt?: string; aspectRatio?: number },
  actor: GraphqlActor,
) => execute(AttachFileDocument, args, actor);

export const detachFile = (owner: string, file: string, destination: string, actor: GraphqlActor) =>
  execute(DetachFileDocument, { owner, file, destination }, actor);

export const deleteFile = (id: string, actor: GraphqlActor) => execute(DeleteFileDocument, { id }, actor);

/** The storage listing of a resource (legacy storage aggregator). */
export const readFiles = (resource: string, actor: GraphqlActor, includeSubspaces = false) =>
  execute(FilesDocument, { resource, includeSubspaces, first: 100 }, actor);
