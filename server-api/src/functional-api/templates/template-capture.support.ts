/**
 * Saving a live space or post as a template, and what a spec needs to look inside the template afterwards.
 *
 * Phoenix (seen 2026-12-08 on develop 78226a9; phoenix specs/000-domain-model/templates.md §4.1, §5):
 * - `createTemplate(scope, kind: SPACE, source: <space or subspace>)` and `createTemplate(scope, kind: POST,
 *   source: <post>)` copy the live source under a new template in the library of `scope` (a top-level space or an
 *   innovation pack). The legacy names were `createTemplateFromSpace` and `createTemplate` of type CALLOUT.
 * - The copy is the template's BODY (`Template.body`): an ordinary space or post that is read and edited with the
 *   ordinary operations (`readSpace`, `spacePosts`, `readPost`, `updatePost`, `upsertStage`, …). The legacy "template
 *   content space" is the body space.
 * - Without a source, `kind: SPACE | POST | DOCUMENT` answers UNAVAILABLE: only a capture makes these kinds.
 * - A new post or space from a template takes `template: <id>` and a blueprint that names only what it overrides
 *   (the display name and the kind); every other non-empty field must equal the template's or the call is VALIDATION.
 */
import { execute, readPost, readSpace, readSpacePosts, readTemplates, TestUser, type GraphqlActor, type GraphqlResult } from '@alkemio/tests-lib';

const ADMIN = TestUser.GLOBAL_ADMIN;

const CAPTURE = `mutation CaptureTemplate($scope: UUID!, $kind: TemplateKind!, $source: UUID, $recursive: Boolean, $about: UpdateAboutInput) {
  createTemplate(scope: $scope, kind: $kind, source: $source, recursive: $recursive, about: $about) {
    node {
      id
      entityType
      ... on Template {
        kind
        handle
        ready
        settings
        about { displayName description }
        body { id entityType }
        documents { id docType contentVersion contentFile { id } }
      }
    }
    omissions { path code }
  }
}`;

export type CapturedTemplate = {
  id: string;
  kind: string;
  handle: string;
  ready: boolean;
  settings: Record<string, unknown>;
  displayName: string;
  /** The template's own copy of the source: a space (kind SPACE) or a post (kind POST). */
  body: { id: string; entityType: string };
  documents: { id: string; docType: string; contentVersion: number; contentFile: { id: string } | null }[];
  omissions: { path: string; code: string }[];
};

export type CaptureArgs = { scope: string; kind: 'SPACE' | 'POST'; source: string; displayName: string; recursive?: boolean };

/** The raw answer of a capture: use it for refusals. */
export const captureTemplateRaw = (args: CaptureArgs, actor: GraphqlActor = ADMIN): Promise<GraphqlResult<any>> =>
  execute<any, any>(
    CAPTURE as any,
    { scope: args.scope, kind: args.kind, source: args.source, recursive: args.recursive, about: { displayName: args.displayName } },
    actor
  );

/** Saves a live space or post as a template; throws with the server's error when refused. */
export const captureTemplate = async (args: CaptureArgs, actor: GraphqlActor = ADMIN): Promise<CapturedTemplate> => {
  const res = await captureTemplateRaw(args, actor);
  if (res.error) throw new Error(`capture ${args.kind} template "${args.displayName}": ${JSON.stringify(res.error.errors ?? res.error)}`);
  const result = (res.data as any).createTemplate;
  const node = result.node;
  if (!node?.body?.id) throw new Error(`capture ${args.kind} template "${args.displayName}": the template has no body`);
  return {
    id: node.id,
    kind: node.kind,
    handle: node.handle,
    ready: node.ready,
    settings: node.settings ?? {},
    displayName: node.about?.displayName,
    body: node.body,
    documents: node.documents ?? [],
    omissions: result.omissions ?? [],
  };
};

/** The ids of the templates of one kind in a library, as `actor` lists them. */
export const templateIds = async (scope: string, kind: 'SPACE' | 'POST' | 'DOCUMENT', actor: GraphqlActor = ADMIN): Promise<string[]> => {
  const res = await readTemplates(scope, actor, kind as any);
  if (res.error) throw new Error(`templates of ${scope}: ${JSON.stringify(res.error)}`);
  return res.data!.templates.map(t => t.id);
};

export type PostRead = {
  id: string;
  status: string;
  contentKind: string;
  responseKind: string | null;
  responseCount: number;
  responsePolicy: Record<string, unknown>;
  responseDefaults: Record<string, any>;
  about: { displayName: string; description: string | null };
  content: any;
  room: { id: string } | null;
  reactions: { total: number; emojis: string[] };
  can: Record<string, unknown>;
};

/** A post as `actor` reads it; null when the actor may not read it. */
export const postAs = async (id: string, actor: GraphqlActor = ADMIN): Promise<PostRead | null> => {
  const res = await readPost(id, actor);
  if (res.error) throw new Error(`read post ${id}: ${JSON.stringify(res.error)}`);
  return (res.data!.post as any) ?? null;
};

/** The posts of a space (a live one or a template's body space) by display name, each read in full. */
export const postsByName = async (spaceId: string, actor: GraphqlActor = ADMIN): Promise<Record<string, PostRead>> => {
  const res = await readSpacePosts({ space: spaceId } as any, actor);
  if (res.error) throw new Error(`posts of ${spaceId}: ${JSON.stringify(res.error)}`);
  const byName: Record<string, PostRead> = {};
  for (const edge of res.data!.spacePosts.edges) {
    const post = await postAs(edge.node.id, actor);
    if (post) byName[post.about.displayName] = post;
  }
  return byName;
};

export type StageRead = { id: string; name: string; sortOrder: number; settings: { sidebar?: string[] } | null };

/** A space's stages in flow order with its own settings (a live space or a template's body space). */
export const flowOf = async (spaceId: string, actor: GraphqlActor = ADMIN): Promise<{ stages: StageRead[]; settings: Record<string, any> }> => {
  const res = await readSpace(spaceId, actor);
  if (res.error) throw new Error(`read space ${spaceId}: ${JSON.stringify(res.error)}`);
  const node = res.data!.node as any;
  if (!node) throw new Error(`space ${spaceId} is not readable`);
  return { stages: [...(node.stages ?? [])].sort((a: StageRead, b: StageRead) => a.sortOrder - b.sortOrder), settings: node.settings ?? {} };
};

/** Each stage as [name, its own sidebar list]. */
export const namedSidebars = (stages: StageRead[]) => stages.map(stage => [stage.name, stage.settings?.sidebar]);

/**
 * The blueprint of a post made from a template: the root names the new post and repeats the template's kind (a
 * different kind is VALIDATION "content_kind differs from the template"); everything else comes from the template.
 */
export const fromTemplateBlueprint = (displayName: string, kind: string) => ({
  v: 1,
  root: 'post',
  nodes: [{ key: 'post', parent: null, type: 'post', profile: { display_name: displayName }, data: { content_kind: kind } }],
});
