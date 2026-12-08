 
import { randomUUID } from 'node:crypto';
import {
  createPost,
  errorCode,
  execute,
  matrixClient,
  matrixRoomId,
  PostEvent,
  PostKind,
  postBlueprint,
  readPost,
  readPostResponses,
  readSpacePosts,
  setPostStatus,
  type Blueprint,
  type CreatePostArgs,
  type GraphqlActor,
  type GraphqlResult,
} from '@alkemio/tests-lib';

/**
 * Phoenix primitives for the callout-area API specs (callout/, templates/, storage/, collabora/, calendar/,
 * orphan-free-deletion/).
 *
 * Phoenix model: a legacy callout is a post in a space (`createPost({ parent: spaceId })`), a contribution is a
 * post under a post (a "response"; its kind is the parent's `responseKind`), callout visibility is the post's
 * status (DRAFT / PUBLISHED / ARCHIVED via `setPostStatus`), the innovation-flow state is the post's stage, and
 * comments are a Matrix room (`post.room`). Errors are Phoenix codes (`NOT_FOUND`, `FORBIDDEN`, `VALIDATION`, …);
 * something the caller may not see reads as NOT_FOUND / null (FC-D36).
 */

export { PostKind, PostEvent };

/** Unwraps a lib result or throws with the Phoenix error (code + message). */
export function must<T>(result: GraphqlResult<T>, what: string): T {
  if ('error' in result && result.error) {
    throw new Error(`${what}: ${JSON.stringify(result.error.errors ?? result.error)}`);
  }
  return (result as { data: T }).data;
}

/** The first Phoenix error code of a result (undefined on success). */
export const codeOf = (result: GraphqlResult<unknown>): string | undefined => errorCode(result);

export type CreatedPost = { id: string; handle: string; url: string | null; displayName: string; raw: any };

const nodeOf = (created: any, what: string): CreatedPost => {
  const node = created?.createPost?.node;
  if (!node?.id) throw new Error(`${what}: no node (omissions ${JSON.stringify(created?.createPost?.omissions)})`);
  return { id: node.id, handle: node.handle, url: node.url ?? null, displayName: node.about?.displayName ?? '', raw: node };
};

/** A post (legacy callout) in a space, published unless `publish: false`. Throws on failure. */
export async function createCallout(
  spaceId: string,
  args: Omit<CreatePostArgs, 'parent'> & { displayName: string },
  actor: GraphqlActor
): Promise<CreatedPost> {
  return nodeOf(must(await createPost({ publish: true, ...args, parent: spaceId }, actor), `create post "${args.displayName}"`), args.displayName);
}

/** A response (legacy contribution) under a post. Throws on failure. */
export async function createResponse(
  postId: string,
  args: Omit<CreatePostArgs, 'parent'> & { displayName: string },
  actor: GraphqlActor
): Promise<CreatedPost> {
  return nodeOf(
    must(await createPost({ kind: PostKind.TEXT, publish: true, ...args, parent: postId }, actor), `create response "${args.displayName}"`),
    args.displayName
  );
}

/** The post id of a raw `createPost` result, or undefined. */
export const createdId = (result: GraphqlResult<any>): string | undefined => (result as any)?.data?.createPost?.node?.id;

/** A post as `actor` sees it (null when hidden). */
export async function readPostAs(id: string, actor: GraphqlActor): Promise<any | null> {
  return must(await readPost(id, actor), `read post ${id}`).post ?? null;
}

/** The responses of a post `actor` may list. */
export async function responsesOf(id: string, actor: GraphqlActor, mine?: boolean): Promise<any[]> {
  const data = must(await readPostResponses({ id, mine }, actor), `responses of ${id}`);
  return (data.post?.responses.edges ?? []).map((e: any) => e.node);
}

/** The space's posts `actor` may list. */
export async function spacePostsOf(spaceId: string, actor: GraphqlActor, extra: Record<string, unknown> = {}): Promise<any[]> {
  const data = must(await readSpacePosts({ space: spaceId, ...extra } as any, actor), `posts of ${spaceId}`);
  return data.spacePosts.edges.map((e: any) => e.node);
}

/** Publish / unpublish / archive. */
export const publish = (id: string, actor: GraphqlActor) => setPostStatus(id, PostEvent.PUBLISH, actor);
export const unpublish = (id: string, actor: GraphqlActor) => setPostStatus(id, PostEvent.UNPUBLISH, actor);
export const archive = (id: string, actor: GraphqlActor) => setPostStatus(id, PostEvent.ARCHIVE, actor);

/**
 * A document-framed post (legacy whiteboard / memo framed callout, or a whiteboard contribution when `parent` is a
 * post): the post blueprint carries its content document as a child node (`has_content: false` = starts empty).
 */
export async function createDocumentPost(
  parent: string,
  displayName: string,
  docType: 'excalidraw' | 'richtext',
  actor: GraphqlActor,
  extra: Partial<CreatePostArgs> = {}
): Promise<CreatedPost & { documentId: string }> {
  const blueprint = postBlueprint({ displayName, kind: PostKind.DOCUMENT, ...(extra as any) }) as { nodes: unknown[] } & Blueprint;
  blueprint.nodes.push({
    key: 'doc',
    parent: 'post',
    type: 'document',
    profile: { display_name: displayName },
    attributes: [],
    data: { has_content: false, role: 'content', doc_type: docType, engine: 'yjs' },
  });
  const created = nodeOf(
    must(await createPost({ publish: true, ...extra, parent, displayName, blueprint }, actor), `create document post ${displayName}`),
    displayName
  );
  const read = await readPostAs(created.id, actor);
  const documentId = read?.content?.document?.id;
  if (!documentId) throw new Error(`document post ${displayName} has no content document`);
  return { ...created, documentId };
}

// ── Form callouts (workspace#080; shapes from client-web form-callout-framing.helpers.ts) ─────────────────────

export type FormQuestionInit = {
  prompt: string;
  type: 'short_text' | 'long_text' | 'single_choice' | 'multiple_choice';
  required?: boolean;
  explanation?: string;
  options?: string[];
};

export type FormSettingsInit = {
  /** Legacy CalloutFormResponseVisibility: ADMINS → read 'admins', MEMBERS → read 'all'. */
  visibility?: 'ADMINS' | 'MEMBERS';
  mode?: 'SINGLE' | 'MULTIPLE';
  state?: 'OPEN' | 'CLOSED';
  defaultCollapsed?: boolean;
  title?: string;
  description?: string;
  /** Default true; false leaves the post a DRAFT. */
  publish?: boolean;
};

export type SeededForm = CreatedPost & {
  questions: { id: string; prompt: string; type: string; options: { id: string; label: string }[] }[];
};

export const formDefinition = (questions: FormQuestionInit[]) =>
  questions.map(q => ({
    id: randomUUID(),
    prompt: q.prompt,
    type: q.type,
    ...(q.required ? { required: true } : {}),
    ...(q.explanation ? { explanation: q.explanation } : {}),
    ...(q.options ? { options: q.options.map(label => ({ id: randomUUID(), label })) } : {}),
  }));

export const formPolicy = (settings: FormSettingsInit) => ({
  read: settings.visibility === 'MEMBERS' ? 'all' : 'admins',
  who: 'members',
  accept_new: settings.state !== 'CLOSED',
  ...(settings.mode === 'SINGLE' ? { max_per_contributor: 1 } : {}),
});

/** The raw createPost result of a Form post (kind `form`, responses `form_response`). */
export function createFormPostRaw(
  parent: string,
  displayName: string,
  defined: ReturnType<typeof formDefinition>,
  settings: FormSettingsInit,
  actor: GraphqlActor,
  description = 'Form'
) {
  return createPost(
    {
      parent,
      displayName,
      description,
      kind: PostKind.FORM,
      responseKind: PostKind.FORM_RESPONSE,
      publish: settings.publish !== false,
      data: {
        response_defaults: {
          ...(settings.title !== undefined ? { title: settings.title } : {}),
          ...(settings.description !== undefined ? { description: settings.description } : {}),
          ...(settings.defaultCollapsed ? { default_collapsed: true } : {}),
          questions: defined,
        },
      },
      responsePolicy: formPolicy(settings),
    },
    actor
  );
}

export async function createFormPost(
  parent: string,
  displayName: string,
  questions: FormQuestionInit[],
  settings: FormSettingsInit,
  actor: GraphqlActor,
  description = 'Form'
): Promise<SeededForm> {
  const defined = formDefinition(questions);
  const created = nodeOf(
    must(await createFormPostRaw(parent, displayName, defined, settings, actor, description), `create form ${displayName}`),
    displayName
  );
  return {
    ...created,
    questions: defined.map(q => ({ id: q.id, prompt: q.prompt, type: q.type, options: (q as any).options ?? [] })),
  };
}

export type FormAnswer = { questionID: string; text?: string | null; selectedOptionIDs?: string[] };

/** The raw createPost result of a Form submission (a `form_response` child post with `core.form_answers`). */
export function submitFormResponseRaw(
  formId: string,
  answers: FormAnswer[],
  actor: GraphqlActor,
  acknowledgedVisibility: 'admins' | 'members' = 'admins'
) {
  return createPost(
    {
      parent: formId,
      displayName: '',
      blueprint: {
        v: 1,
        root: 'post',
        nodes: [
          {
            key: 'post',
            parent: null,
            type: 'post',
            data: { content_kind: 'form_response', settings: {}, response_policy: {}, acknowledged_visibility: acknowledgedVisibility },
            attributes: [
              {
                type: 'core.form_answers',
                value: answers.map(a => ({ questionID: a.questionID, text: a.text ?? null, selectedOptionIDs: a.selectedOptionIDs ?? [] })),
              },
            ],
          },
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
      },
    },
    actor
  );
}

export async function submitFormResponse(
  formId: string,
  answers: FormAnswer[],
  actor: GraphqlActor,
  acknowledgedVisibility: 'admins' | 'members' = 'admins'
): Promise<string> {
  const res = must(await submitFormResponseRaw(formId, answers, actor, acknowledgedVisibility), `submit form ${formId}`);
  const id = (res as any).createPost?.node?.id;
  if (!id) throw new Error(`submit form ${formId}: no node`);
  return id;
}

// ── Links (legacy references and link contributions) ─────────────────────────────────────────────────────────

/** The raw createPost result of a `link` response under `parent` (the lib resolves the link role to its id). */
export const createLinkResponseRaw = (
  parent: string,
  link: { displayName: string; uri: string; title?: string; description?: string },
  actor: GraphqlActor
) =>
  createPost(
    {
      parent,
      displayName: link.displayName,
      description: link.description,
      kind: PostKind.LINK,
      links: [{ uri: link.uri, title: link.title ?? link.displayName, description: link.description }],
      publish: true,
    },
    actor
  );

/** Adds (or, with `id`, edits) a reference link on any owner (post, space, …): Phoenix `upsertLink`. */
export const upsertReference = (owner: string, args: { uri: string; title?: string; description?: string; id?: string }, actor: GraphqlActor) =>
  execute<any, any>(
    `mutation UpsertLink($owner: UUID!, $id: UUID, $uri: String!, $title: String, $description: String) {
      upsertLink(owner: $owner, id: $id, role: "reference", uri: $uri, title: $title, description: $description) { id entityType }
    }`,
    { owner, ...args },
    actor
  );

export const deleteLink = (id: string, actor: GraphqlActor) =>
  execute<any, any>('mutation DeleteLink($id: UUID!) { deleteLink(id: $id) { id entityType } }', { id }, actor);

// ── Comments (the post's Matrix room) ────────────────────────────────────────────────────────────────────────

/** The Matrix room id of a post's comment room, read as `actor` (null when the post or its room is hidden). */
export async function commentRoomOf(postId: string, actor: GraphqlActor): Promise<string | null> {
  const post = await readPostAs(postId, actor);
  return post?.room?.id ? matrixRoomId(post.room.id) : null;
}

/** Sends a comment; returns the raw Matrix response (`status`, `body.event_id`, `errcode`). */
export async function sendCommentRaw(roomId: string, text: string, actor: GraphqlActor) {
  return matrixClient(actor).sendEvent(roomId, 'm.room.message', { msgtype: 'm.text', body: text });
}

export const redactCommentRaw = (roomId: string, eventId: string, actor: GraphqlActor) => matrixClient(actor).redact(roomId, eventId);

/** The visible (unredacted) comment texts, oldest first. */
export async function commentTexts(roomId: string, actor: GraphqlActor): Promise<string[]> {
  return (await matrixClient(actor).textMessages(roomId)).map((m: any) => m.body);
}
