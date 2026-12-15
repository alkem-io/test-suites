 
import {
  createPost,
  deletePost,
  movePost,
  PostEvent,
  PostKind,
  readPost,
  readSpacePosts,
  setPostStatus,
  TestUser,
  UniqueIDGenerator,
  updatePost,
  type GraphqlActor,
  type GraphqlResult,
} from '@alkemio/tests-lib';

/**
 * Legacy callout operations re-expressed on Phoenix (kept under their legacy names because other areas import them).
 *
 * A callout is a post in a space: `calloutsSetID` is the space id (the legacy scenario maps
 * `collaboration.calloutsSetId` to it). Allowed contribution types become the post's one `responseKind`; visibility
 * becomes the post status; `transferCallout` is `movePost` to another space. Results keep the legacy field names
 * the specs read (`createCalloutOnCalloutsSet.id`, `.framing.profile.displayName`, `.comments.id` = the room id).
 */

const uniqueId = UniqueIDGenerator.getID();

// Legacy enums, valued for Phoenix where they map onto something.
export const CalloutVisibility = { Draft: 'DRAFT', Published: 'PUBLISHED' } as const;
export type CalloutVisibility = (typeof CalloutVisibility)[keyof typeof CalloutVisibility];
export const CalloutContributionType = { Post: 'POST', Link: 'LINK', Whiteboard: 'WHITEBOARD', Memo: 'MEMO' } as const;
export type CalloutContributionType = (typeof CalloutContributionType)[keyof typeof CalloutContributionType];
export const CalloutFramingType = {
  None: 'NONE',
  Whiteboard: 'WHITEBOARD',
  Memo: 'MEMO',
  Link: 'LINK',
  MediaGallery: 'MEDIA_GALLERY',
  Poll: 'POLL',
  Form: 'FORM',
} as const;
export type CalloutFramingType = (typeof CalloutFramingType)[keyof typeof CalloutFramingType];
export const CalloutAllowedActors = { Members: 'MEMBERS', Admins: 'ADMINS' } as const;
export type CalloutAllowedActors = (typeof CalloutAllowedActors)[keyof typeof CalloutAllowedActors];
export const TagsetReservedName = { FlowState: 'FLOW_STATE', Default: 'DEFAULT' } as const;
export type TagsetReservedName = (typeof TagsetReservedName)[keyof typeof TagsetReservedName];

/** Legacy contribution type → Phoenix response kind. */
export const responseKindOf = (types?: readonly string[]): string | undefined => {
  const t = types?.[0];
  if (!t) return undefined;
  if (t === CalloutContributionType.Link) return PostKind.LINK;
  if (t === CalloutContributionType.Whiteboard || t === CalloutContributionType.Memo) return PostKind.DOCUMENT;
  return PostKind.TEXT;
};

export const defaultPostTemplate = {
  postTemplate: {
    defaultDescription: 'Please describe the knowledge that is relevant.',
    type: 'knowledge',
    profile: {
      displayName: 'Post template display name',
      tagline: 'Post template tagline',
      description: 'To share relevant knowledge, building blocks etc.',
    },
  },
};

export const defaultCallout = {
  framing: {
    profile: { displayName: 'default callout display name', description: 'callout description' },
    type: CalloutFramingType.None as CalloutFramingType,
  },
  settings: {
    visibility: CalloutVisibility.Draft as CalloutVisibility,
    contribution: {
      enabled: true,
      allowedTypes: [CalloutContributionType.Post] as CalloutContributionType[],
      canAddContributions: CalloutAllowedActors.Members as CalloutAllowedActors,
      commentsEnabled: true,
    },
    framing: { commentsEnabled: true },
  },
  contributionDefaults: { postDescription: 'Please describe the knowledge that is relevant.' },
};

export const defaultWhiteboard = {
  framing: {
    profile: {
      displayName: `default Whiteboard callout display name ${uniqueId}`,
      description: 'callout Whiteboard description',
    },
  },
  settings: {
    visibility: CalloutVisibility.Draft as CalloutVisibility,
    contribution: {
      enabled: true,
      allowedTypes: [CalloutContributionType.Whiteboard] as CalloutContributionType[],
      canAddContributions: CalloutAllowedActors.Members as CalloutAllowedActors,
      commentsEnabled: true,
    },
    framing: { commentsEnabled: true },
  },
};

export type CalloutOptions = {
  framing?: { profile: { displayName: string; description?: string }; type?: CalloutFramingType };
  settings?: {
    visibility?: CalloutVisibility;
    contribution?: {
      enabled?: boolean;
      allowedTypes?: CalloutContributionType[];
      canAddContributions?: CalloutAllowedActors;
      commentsEnabled?: boolean;
    };
    framing?: { commentsEnabled: boolean };
  };
  postTemplate?: unknown;
  classification?: { tagsets: { name: TagsetReservedName | string; tags?: string[] }[] };
  /** Phoenix: a `task_board` post (columns are seeded by the server). */
  taskBoard?: { columns?: string[] };
  /** Phoenix: the stage (legacy flow state) to create the post on. */
  stage?: string;
};

/** A legacy-shaped callout view of a Phoenix post. */
export const asLegacyCallout = (post: any) =>
  post
    ? {
        id: post.id as string,
        nameID: post.handle as string,
        framing: {
          id: post.id as string,
          type: CalloutFramingType.None as string,
          profile: {
            id: post.id as string,
            displayName: post.about?.displayName as string,
            description: post.about?.description as string | null,
            url: post.url as string | null,
          },
        },
        settings: {
          visibility: post.status as string,
          contribution: { enabled: !!post.responseKind, commentsEnabled: post.commentsEnabled as boolean },
        },
        comments: post.room ? { id: post.room.id as string } : undefined,
        contributions: [] as any[],
        post,
      }
    : null;

const legacy = <T>(result: GraphqlResult<any>, field: string, map: (d: any) => T) =>
  'error' in result && result.error ? { error: result.error, data: undefined } : { data: { [field]: map((result as any).data) } as any, error: undefined };

export const createCalloutOnCalloutsSet = async (
  calloutsSetID: string,
  options?: CalloutOptions,
  userRole: GraphqlActor = TestUser.GLOBAL_ADMIN
) => {
  const merged = { ...defaultCallout, ...options } as CalloutOptions;
  // Legacy: an omitted contribution block meant the server default (members may add POST contributions).
  const contribution = merged.settings?.contribution ?? defaultCallout.settings.contribution;
  const responseKind = contribution?.enabled === false ? undefined : responseKindOf(contribution?.allowedTypes);
  const flowTags = merged.classification?.tagsets.find(t => t.name === TagsetReservedName.FlowState)?.tags;
  const result = await createPost(
    {
      parent: calloutsSetID,
      stage: merged.stage,
      displayName: merged.framing?.profile.displayName ?? 'default callout display name',
      description: merged.framing?.profile.description,
      kind: options?.taskBoard ? PostKind.TASK_BOARD : PostKind.TEXT,
      responseKind: options?.taskBoard ? PostKind.TASK : responseKind,
      // Phoenix: a document response kind needs its allowed document types (SQLSTATE AKP03).
      responsePolicy:
        responseKind === PostKind.DOCUMENT
          ? { allowed_document_types: contribution?.allowedTypes?.[0] === CalloutContributionType.Memo ? ['richtext'] : ['excalidraw'] }
          : undefined,
      publish: (merged.settings?.visibility ?? CalloutVisibility.Draft) === CalloutVisibility.Published,
    },
    userRole
  );
  void flowTags;
  return legacy(result, 'createCalloutOnCalloutsSet', d => asLegacyCallout(d.createPost.node));
};

/** The space's callouts (posts) as `role` may list them; `tags` filters by stage name (legacy flow state). */
export const getCalloutsData = async (calloutsSetId: string, tags?: string[] | undefined, role: GraphqlActor = TestUser.GLOBAL_ADMIN) => {
  const result = await readSpacePosts({ space: calloutsSetId, first: 100 }, role);
  return legacy(result, 'lookup', d => {
    const callouts = d.spacePosts.edges
      .map((e: any) => e.node)
      .filter((p: any) => !tags?.length || tags.includes(p.stage?.name))
      .map(asLegacyCallout);
    return { calloutsSet: { callouts } };
  });
};

export const getCalloutDetails = async (calloutId: string, role: GraphqlActor = TestUser.GLOBAL_ADMIN) => {
  const result = await readPost(calloutId, role);
  return legacy(result, 'lookup', d => ({ callout: asLegacyCallout(d.post) }));
};

/** A whiteboard-framed callout: a document post whose content is an (empty) Excalidraw document. */
export const createWhiteboardCalloutOnCalloutsSet = async (
  calloutsSetID: string,
  options?: { framing?: { profile?: { displayName: string; description: string } }; settings?: CalloutOptions['settings'] },
  userRole: GraphqlActor = TestUser.GLOBAL_ADMIN
) => {
  const displayName = options?.framing?.profile?.displayName || 'default callout display name';
  const blueprint: any = {
    v: 1,
    root: 'post',
    nodes: [
      {
        key: 'post',
        parent: null,
        type: 'post',
        data: {
          content_kind: PostKind.DOCUMENT,
          settings: {},
          response_policy: { allowed_document_types: ['excalidraw'] },
          response_kind: PostKind.DOCUMENT,
        },
        profile: { display_name: displayName, description: options?.framing?.profile?.description || 'callout description' },
        attributes: [],
      },
      {
        key: 'doc',
        parent: 'post',
        type: 'document',
        profile: { display_name: displayName },
        attributes: [],
        data: { has_content: false, role: 'content', doc_type: 'excalidraw', engine: 'yjs' },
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
  };
  const result = await createPost(
    {
      parent: calloutsSetID,
      displayName,
      blueprint,
      publish: options?.settings?.visibility === CalloutVisibility.Published,
    },
    userRole
  );
  return legacy(result, 'createCalloutOnCalloutsSet', d => asLegacyCallout(d.createPost.node));
};

export const updateCallout = async (ID: string, userRole: GraphqlActor = TestUser.GLOBAL_ADMIN, options?: CalloutOptions) => {
  const profile = options?.framing?.profile;
  const result = await updatePost(
    ID,
    {
      about: profile ? { displayName: profile.displayName, description: profile.description } : undefined,
      commentsEnabled: options?.settings?.framing?.commentsEnabled,
    },
    userRole
  );
  return legacy(result, 'updateCallout', d => asLegacyCallout(d.updatePost.node));
};

export const updateCalloutVisibility = async (
  calloutID: string,
  visibility: CalloutVisibility = CalloutVisibility.Draft,
  userRole: GraphqlActor = TestUser.GLOBAL_ADMIN,
  sendNotification?: boolean
) => {
  const result = await setPostStatus(
    calloutID,
    visibility === CalloutVisibility.Published ? PostEvent.PUBLISH : PostEvent.UNPUBLISH,
    userRole,
    sendNotification
  );
  return legacy(result, 'updateCalloutVisibility', d => asLegacyCallout(d.setPostStatus));
};

export const deleteCallout = async (calloutId: string, userRole: GraphqlActor = TestUser.GLOBAL_ADMIN) => {
  const result = await deletePost(calloutId, userRole);
  return legacy(result, 'deleteCallout', d => ({ id: d.deletePost.deletedId }));
};

/**
 * Legacy transferCallout → `movePost` to another space. Re-checked 2026-12-14 on develop 3f4861a: the platform admin
 * moved a callout to another top-level space of the same account and the answer named the target space (the earlier
 * note here said UNAVAILABLE across spaces).
 */
export const transferCallout = async (calloutID: string, targetCalloutsSetID: string, userRole: GraphqlActor = TestUser.GLOBAL_ADMIN) => {
  const result = await movePost(calloutID, { parent: targetCalloutsSetID }, userRole);
  return legacy(result, 'transferCallout', d => asLegacyCallout(d.movePost.post));
};
