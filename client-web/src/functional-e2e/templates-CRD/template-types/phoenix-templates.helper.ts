import {
  postGraphql,
  readTemplates,
  resolveActorCookie,
  type GraphqlActor,
  type GraphqlResult,
} from '@alkemio/tests-lib';

export type SpaceTemplate = {
  id: string;
  kind: string;
  tags: string[];
  about: { displayName: string; description: string | null };
};

/** A scope's templates (the lib's read no longer selects `Template.scope`, which Phoenix answers UNAVAILABLE). */
export const readSpaceTemplates = async (
  scope: string,
  actor: GraphqlActor
): Promise<GraphqlResult<{ templates: SpaceTemplate[] }>> =>
  (await readTemplates(scope, actor)) as unknown as GraphqlResult<{ templates: SpaceTemplate[] }>;

/**
 * The Space Settings → Templates page (`useTemplatesManager` / `useTemplateForms`, client-web
 * `src/main/crdPages/templates/`) is on Phoenix's native operations: `templates(scope)`,
 * `createTemplate(scope, kind, init, about)`, `updateTemplate`, `deleteTemplate`. What it can create from scratch is
 * what Phoenix can: a Post template (kind RESPONSE_DEFAULT), Community guidelines (GUIDELINES) and a Classification
 * (CLASSIFICATION), each through `init`. Checked 2026-12-07 (client-web 60a2f211f, phoenix 78226a9).
 *
 * A collaboration-tool template can be created from scratch on the Templates page again (re-checked 2026-12-13,
 * server-go 2a9ee18 + client-web c9d63ab99: 46 of the 71 callout-template cases pass). The 25 that do not fall in
 * the three groups below; each was run on its own that day and its cause has not been traced yet.
 * They are tracked together as PXC-12 in the Phoenix Issue Register; a group's skip goes when its cases pass.
 */
export const MEMO_FRAMING_TEMPLATE_GAP =
  'NOT PASSING (2026-12-13, cause not traced): a template with Memo framing does not show its memo content in the template preview. Tracked as PXC-12 in the Phoenix Issue Register (https://claude.ai/artifact/XuRMXtLxThagnuxJ8XQYnv); remove this skip when the case passes.';
export const MEMO_RESPONSE_TEMPLATE_GAP =
  'NOT PASSING (2026-12-13, cause not traced): a template with Memos as responses does not open the default memo under its edited title. Tracked as PXC-12 in the Phoenix Issue Register (https://claude.ai/artifact/XuRMXtLxThagnuxJ8XQYnv); remove this skip when the case passes.';
export const WHITEBOARD_RESPONSE_TEMPLATE_GAP =
  'NOT PASSING (2026-12-13, cause not traced): a template with Whiteboards as responses offers no "Clear default" in its defaults dialog. Tracked as PXC-12 in the Phoenix Issue Register (https://claude.ai/artifact/XuRMXtLxThagnuxJ8XQYnv); remove this skip when the case passes.';

/**
 * PHOENIX GAP + CLIENT GAP: a whiteboard template cannot be created. `createTemplate(kind: DOCUMENT)` answers
 * UNAVAILABLE (`source` captures a space or a post only), so "Start drawing" in the Create whiteboard template dialog
 * answers "This action is not available yet." (`useTemplateForms` → `WhiteboardTemplateFormConnector.onMaterialize`).
 */
export const WHITEBOARD_TEMPLATE_GAP =
  'PHOENIX GAP: createTemplate(kind: DOCUMENT) answers UNAVAILABLE, no whiteboard template can be created; CLIENT GAP: "Start drawing" in the Create whiteboard template dialog answers "This action is not available yet."';

/** A template with the Post it holds (a collaboration-tool template's body), as `actor` sees it. */
export type TemplateRow = SpaceTemplate & {
  can: { update: boolean; delete: boolean };
  body: {
    __typename: string;
    id: string;
    contentKind?: string;
    responseKind?: string | null;
    responsePolicy?: Record<string, unknown> | null;
    author?: { id: string } | null;
    content?: {
      __typename: string;
      document?: { id: string; docType: string; can: { edit: boolean; privileges: string[] } };
      question?: string;
      settings?: Record<string, unknown> | null;
      options?: { value: string; sortOrder: number }[];
      questions?: unknown;
    } | null;
  } | null;
};

// eslint-disable-next-line no-restricted-syntax -- Phoenix port: the lib's Templates read has no Template.body yet (wanted lib addition)
const TEMPLATE_ROWS = /* GraphQL */ `
  query TemplateRows($scope: UUID!) {
    templates(scope: $scope) {
      id
      kind
      tags
      about { displayName description }
      can { update delete }
      body {
        __typename
        id
        ... on Post {
          contentKind
          responseKind
          responsePolicy
          author { id }
          content {
            __typename
            ... on DocumentContent { document { id docType can { edit privileges } } }
            ... on PollContent { question settings options { value sortOrder } }
            ... on FormContent { questions }
          }
        }
      }
    }
  }
`;

/** A scope's templates with their Post bodies — the read-back of a captured collaboration-tool template. */
export const readTemplateRows = async (
  scope: string,
  actor: GraphqlActor
): Promise<GraphqlResult<{ templates: TemplateRow[] }>> =>
  postGraphql<{ templates: TemplateRow[] }>(TEMPLATE_ROWS, { scope }, await resolveActorCookie(actor));

// eslint-disable-next-line no-restricted-syntax -- Phoenix port: the lib's createTemplate has no `source` variable yet (wanted lib addition)
const CAPTURE_TEMPLATE = /* GraphQL */ `
  mutation CaptureTemplate($scope: UUID!, $kind: TemplateKind!, $source: UUID!, $about: UpdateAboutInput!) {
    createTemplate(scope: $scope, kind: $kind, source: $source, about: $about) {
      node { id }
      omissions { path code }
    }
  }
`;

export type CaptureResult = { createTemplate: { node: { id: string }; omissions: { path: string; code: string }[] } };

/**
 * Captures a live post (kind POST) or space (kind SPACE) into the scope's templates — what "Save as Template" sends
 * (`SettingsCaptureTemplate`). The lib's createTemplate has no `source` variable, hence the raw operation.
 */
export const captureTemplate = async (
  variables: { scope: string; kind: 'POST' | 'SPACE'; source: string; about: { displayName: string; description?: string } },
  actor: GraphqlActor
): Promise<GraphqlResult<CaptureResult>> =>
  postGraphql<CaptureResult>(CAPTURE_TEMPLATE, variables, await resolveActorCookie(actor));

/** Fails loudly where a legacy seed or read-back has no Phoenix equivalent (only reached by skipped cases). */
export const phoenixGap = (what: string): never => {
  throw new Error(what);
};
