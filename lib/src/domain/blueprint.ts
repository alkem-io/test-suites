/**
 * Blueprints: the JSON document `createSpace`, `createPost` and `createDocument` take instead of per-kind inputs
 * (phoenix specs/023-space-creation/contracts/create-space.graphql; the post shape of
 * phoenix/cmd/core/post_controls_test.go `postControlsBlueprint`, which client-web's phoenix branch sends verbatim).
 *
 * One root node keyed "s" (space) or "post" (post); `profile` is the About; `data` carries the post's kind and
 * policies; `labels` carry tags.
 */
export type Blueprint = Record<string, unknown>;

export type AboutInit = {
  displayName: string;
  tagline?: string;
  description?: string;
};

const profile = (about: AboutInit) => ({
  display_name: about.displayName,
  ...(about.tagline !== undefined ? { tagline: about.tagline } : {}),
  ...(about.description !== undefined ? { description: about.description } : {}),
});

const tagLabels = (owner: string, tags: string[] = []) =>
  tags.map((value_text, sort_order) => ({ owner, type: 'core.tags', name: 'tags', value_text, sort_order }));

export const spaceBlueprint = (about: AboutInit, tags: string[] = []): Blueprint => ({
  v: 1,
  root: 's',
  nodes: [{ key: 's', parent: null, type: 'space', profile: profile(about) }],
  labels: tagLabels('s', tags),
});

/**
 * Post content kinds (the `post_kind` registry of a Phoenix database). `role` says where a kind may appear:
 * content (a post in a space), response (under a post), both.
 */
export const PostKind = {
  TEXT: 'text', // both
  DOCUMENT: 'document', // both — a whiteboard, memo or office document
  LINK: 'link', // response
  CTA: 'cta', // content — call to action (a link)
  GALLERY: 'gallery', // content
  POLL: 'poll', // content
  EVENT: 'event', // content
  CONTRIBUTORS: 'contributors', // content, computed
  SPACES: 'spaces', // content, computed
  FORM: 'form', // content
  FORM_RESPONSE: 'form_response', // response
  TASK: 'task', // response
  TASK_BOARD: 'task_board', // content
} as const;
export type PostKind = (typeof PostKind)[keyof typeof PostKind];

export type PostBlueprintInit = AboutInit & {
  kind?: PostKind | string;
  /** The one response kind the post accepts (null/omitted: responses are not allowed). */
  responseKind?: PostKind | string;
  settings?: Record<string, unknown>;
  responsePolicy?: Record<string, unknown>;
  /** Kind-specific data merged into the node's `data` (e.g. `{ question }` for a poll). */
  data?: Record<string, unknown>;
  tags?: string[];
  links?: { uri: string; title?: string; description?: string }[];
  /** Poll options: `choiceSets` entry of type core.poll_option owned by the post, `settings.question` the question. */
  poll?: { question: string; options: string[]; settings?: Record<string, unknown> };
};

export const postBlueprint = (init: PostBlueprintInit): Blueprint => ({
  v: 1,
  root: 'post',
  nodes: [
    {
      key: 'post',
      parent: null,
      type: 'post',
      data: {
        content_kind: init.kind ?? PostKind.TEXT,
        settings: init.settings ?? {},
        response_policy: init.responsePolicy ?? {},
        ...(init.responseKind ? { response_kind: init.responseKind } : {}),
        ...(init.data ?? {}),
      },
      profile: profile(init),
      attributes: [],
    },
  ],
  choiceSets: [
    ...(init.poll
    ? [
        {
          key: 'poll',
          owner: 'post',
          type: 'core.poll_option',
          name: 'default',
          settings: { question: init.poll.question, ...(init.poll.settings ?? {}) },
          values: init.poll.options.map((value, sort_order) => ({ key: `o${sort_order}`, value, description: null, sort_order, settings: {} })),
        },
      ]
    : []),
    // A post's tags cannot point at platform choices the way a space's do: the post copy plan resolves a label only
    // against a choice the blueprint itself declares (`value` = choice key) or an existing global choice, so the
    // tags are declared as the post's own open core.tags set.
    ...(init.tags?.length
      ? [
          {
            key: 'tags',
            owner: 'post',
            type: 'core.tags',
            name: 'tags',
            settings: {},
            values: init.tags.map((value, sort_order) => ({ key: `t${sort_order}`, value, description: null, sort_order, settings: {} })),
          },
        ]
      : []),
  ],
  labels: (init.tags ?? []).map((_, sort_order) => ({ owner: 'post', value: `t${sort_order}` })),
  references: [],
  links: (init.links ?? []).map((l, sort_order) => ({
    owner: 'post',
    // The link-role NAME; Phoenix wants the core.link_role attribute-type id, which createPost resolves
    // (resolveLinkRoles) because no GraphQL surface exposes it.
    role: 'item',
    uri: l.uri,
    title: l.title ?? null,
    description: l.description ?? null,
    asset: null,
    sort_order,
  })),
  defaults: [],
  files: [],
  assets: {},
  artifacts: {},
  bindings: { assets: {}, documents: {} },
});
