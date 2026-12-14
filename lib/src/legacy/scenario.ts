import { Audience } from '../generated/graphql';
import { PostKind } from '../domain/blueprint';
import { readSpace } from '../domain/spaces';
import { unwrap } from '../client/graphql';
import { TestUser as Persona, type TestUser } from '../scenario/test.user';
import { TestUserManager } from '../scenario/TestUserManager';
import {
  TestScenarioFactory as PhoenixScenarioFactory,
  deleteScenarioSpaces,
  scenarioHandle,
  type ScenarioSpace,
  type ScenarioSpaceConfig,
} from '../scenario/TestScenarioFactory';

/**
 * `@alkemio/tests-lib/legacy/scenario` — not exported from the package root, because its TestScenarioFactory
 * shadows the Phoenix one. Import it by subpath.
 *
 * The legacy scenario contract (config in, `OrganizationWithSpaceModel` out) on top of the Phoenix lib, so the
 * client-web walks keep their preconditions while the server underneath changed.
 *
 * Phoenix differences it absorbs:
 * - a space's community and its callouts are the space itself: `community.roleSetId` and
 *   `collaboration.calloutsSetId` are the space id (roles are set on the space, posts are created under it);
 * - `nameId` is the space's `handle`;
 * - callouts are posts (`collaboration.callout*Id` are post ids);
 * - `organization` is an empty placeholder (the scenario does not create one: `seedScenarioOrganization` in
 *   client-web does). Spaces are hosted on the admin persona's account, or on `config.account` when a walk passes
 *   an organization's account (`seedOrganizationHostedScenario`); `cleanUpBaseScenario` deletes the scenario's own space tree
 *   where the suite has switched it on (`TestScenarioFactory.deleteSpacesOnCleanUp`: server-api does, in its
 *   setupTests.ts) and is a no-op elsewhere.
 */

export const SpacePrivacyMode = { Public: 'PUBLIC', Private: 'PRIVATE' } as const;
export type SpacePrivacyMode = (typeof SpacePrivacyMode)[keyof typeof SpacePrivacyMode];

export const CommunityMembershipPolicy = {
  Open: 'OPEN',
  Applications: 'APPLICATIONS',
  Invitations: 'INVITATIONS',
} as const;
export type CommunityMembershipPolicy = (typeof CommunityMembershipPolicy)[keyof typeof CommunityMembershipPolicy];

export type TestScenarioSpaceConfig = {
  about?: { profile?: { displayName?: string; tagline?: string } };
  community?: { members?: TestUser[]; admins?: TestUser[]; leads?: TestUser[] };
  collaboration?: {
    addTutorialCallouts?: boolean;
    addPostCallout?: boolean;
    addPostCollectionCallout?: boolean;
    addLinkCollectionCallout?: boolean;
    addWhiteboardCollectionCallout?: boolean;
    addWhiteboardCallout?: boolean;
  };
  subspace?: TestScenarioSpaceConfig;
  settings?: {
    privacy?: { mode?: SpacePrivacyMode | string; allowPlatformSupportAsAdmin?: boolean };
    membership?: {
      policy?: CommunityMembershipPolicy | string;
      allowSubspaceAdminsToInviteMembers?: boolean;
      trustedOrganizations?: string[];
    };
    collaboration?: {
      allowMembersToCreateCallouts?: boolean;
      allowMembersToCreateSubspaces?: boolean;
      inheritMembershipRights?: boolean;
      allowEventsFromSubspaces?: boolean;
      allowMembersToVideoCall?: boolean;
      allowGuestContributions?: boolean;
    };
  };
};

export type TestScenarioConfig = {
  name: string;
  /** Ignored: the scenario does not create an organization (see `account`). */
  organization?: unknown;
  /** The account that hosts the top-level space (an organization's, once it holds the harness plan). */
  account?: string;
  space?: TestScenarioSpaceConfig;
  /** PHOENIX GAP: ignored — packs, VCs and forum discussions are not created by the scenario yet. */
  innovationPack?: unknown;
  virtualContributors?: unknown;
  platformDiscussion?: unknown;
};
export type TestScenarioNoPreCreationConfig = { name: string };

export type SpaceModel = {
  id: string;
  /** The space's handle (legacy nameID): the space is at `/<nameId>`. */
  nameId: string;
  url: string;
  depth: number;
  about: { id: string; profile: { displayName: string; tagline: string; url: string } };
  community: { id: string; roleSetId: string; applicationId: string };
  collaboration: {
    id: string;
    calloutsSetId: string;
    calloutPostId: string;
    calloutPostDisplayName: string;
    calloutPostCommentsId: string;
    calloutPostCollectionId: string;
    calloutPostCollectionDisplayName: string;
    calloutLinkCollectionId: string;
    calloutLinkCollectionDisplayName: string;
    calloutWhiteboardCollectionId: string;
    calloutWhiteboardCollectionDisplayName: string;
    calloutWhiteboardId: string;
    calloutWhiteboardDisplayName: string;
  };
  stages: { id: string; name: string }[];
  templateSetId: string;
  contextId: string;
  communication: { id: string; messageId: string; updatesId: string };
};

export type OrganizationModel = {
  id: string;
  nameId: string;
  agentId: string;
  accountId: string;
  roleSetId: string;
  profile: { id: string; displayName: string };
  verificationId: string;
};

export type OrganizationWithSpaceModel = {
  name: string;
  organization: OrganizationModel;
  space: SpaceModel;
  subspace: SpaceModel;
  subsubspace: SpaceModel;
  scenarioSetupSucceeded: boolean;
};

const emptySpace = (): SpaceModel => ({
  id: '',
  nameId: '',
  url: '',
  depth: 0,
  about: { id: '', profile: { displayName: '', tagline: '', url: '' } },
  community: { id: '', roleSetId: '', applicationId: '' },
  collaboration: {
    id: '',
    calloutsSetId: '',
    calloutPostId: '',
    calloutPostDisplayName: '',
    calloutPostCommentsId: '',
    calloutPostCollectionId: '',
    calloutPostCollectionDisplayName: '',
    calloutLinkCollectionId: '',
    calloutLinkCollectionDisplayName: '',
    calloutWhiteboardCollectionId: '',
    calloutWhiteboardCollectionDisplayName: '',
    calloutWhiteboardId: '',
    calloutWhiteboardDisplayName: '',
  },
  stages: [],
  templateSetId: '',
  contextId: '',
  communication: { id: '', messageId: '', updatesId: '' },
});

const MEMBERSHIP_POLICY: Record<string, string> = {
  OPEN: 'open',
  APPLICATIONS: 'applications',
  INVITATIONS: 'invitations',
};

/** The legacy SpaceSettings tree as Phoenix's settings JSON (snake_case) plus the audience. */
const phoenixSettings = (settings: TestScenarioSpaceConfig['settings']) => {
  const json: Record<string, unknown> = {};
  const m = settings?.membership;
  if (m?.policy) json.membership_policy = MEMBERSHIP_POLICY[String(m.policy).toUpperCase()] ?? m.policy;
  if (m?.allowSubspaceAdminsToInviteMembers !== undefined) json.subspace_invites = m.allowSubspaceAdminsToInviteMembers;
  const c = settings?.collaboration;
  if (c?.allowMembersToCreateCallouts !== undefined) json.allow_callouts = c.allowMembersToCreateCallouts;
  if (c?.allowMembersToCreateSubspaces !== undefined) json.allow_subspaces = c.allowMembersToCreateSubspaces;
  if (c?.inheritMembershipRights !== undefined) json.inherit_membership = c.inheritMembershipRights;
  if (c?.allowEventsFromSubspaces !== undefined) json.events_from_subspaces = c.allowEventsFromSubspaces;
  if (c?.allowGuestContributions !== undefined) json.allow_guests = c.allowGuestContributions;
  if (c?.allowMembersToVideoCall !== undefined) json.permissions = { members_video_call: c.allowMembersToVideoCall };
  const p = settings?.privacy;
  if (p?.allowPlatformSupportAsAdmin !== undefined) json.allow_platform_support_as_admin = p.allowPlatformSupportAsAdmin;
  const mode = p?.mode ? String(p.mode).toUpperCase() : undefined;
  const audience = mode === 'PUBLIC' ? Audience.Public : mode === 'PRIVATE' ? Audience.Restricted : undefined;
  return { json: Object.keys(json).length ? json : undefined, audience };
};

type CalloutSlot = {
  key: keyof SpaceModel['collaboration'];
  nameKey: keyof SpaceModel['collaboration'];
  name: string;
  description?: string;
  responseKind?: string;
};

const setupDescription = (name: string) => `${name} - created as part of scenario setup for tests`;

const calloutSlots = (cfg: TestScenarioSpaceConfig['collaboration'], scenario: string): CalloutSlot[] => {
  const slots: CalloutSlot[] = [];
  if (cfg?.addPostCallout)
    slots.push({ key: 'calloutPostId', nameKey: 'calloutPostDisplayName', name: `${scenario} - post` });
  if (cfg?.addPostCollectionCallout)
    slots.push({ key: 'calloutPostCollectionId', nameKey: 'calloutPostCollectionDisplayName', name: `postCollectionCallout-${scenario}`, description: setupDescription(`postCollectionCallout-${scenario}`), responseKind: PostKind.TEXT });
  if (cfg?.addLinkCollectionCallout)
    slots.push({ key: 'calloutLinkCollectionId', nameKey: 'calloutLinkCollectionDisplayName', name: `linkCollectionCallout-${scenario}`, description: setupDescription(`linkCollectionCallout-${scenario}`), responseKind: PostKind.LINK });
  if (cfg?.addWhiteboardCollectionCallout)
    slots.push({ key: 'calloutWhiteboardCollectionId', nameKey: 'calloutWhiteboardCollectionDisplayName', name: `whiteboardCollectionCallout-${scenario}`, description: setupDescription(`whiteboardCollectionCallout-${scenario}`), responseKind: PostKind.DOCUMENT });
  if (cfg?.addWhiteboardCallout)
    // PHOENIX: a whiteboard-framed callout needs a document blueprint; created as a plain post for now.
    slots.push({ key: 'calloutWhiteboardId', nameKey: 'calloutWhiteboardDisplayName', name: `${scenario} - whiteboard callout`, description: 'Whiteboard - initial' });
  return slots;
};

const toPhoenixConfig = (cfg: TestScenarioSpaceConfig, scenario: string, depth: number): ScenarioSpaceConfig => {
  const handle = scenarioHandle(scenario);
  const settings = phoenixSettings(cfg.settings);
  return {
    handle,
    // Legacy naming: the top-level space is always `l0-<name>-<id>` (its configured display name was ignored);
    // a subspace takes its configured display name, else `l<depth>-<scenario name>`.
    displayName: depth === 0 ? `l0-${handle}` : (cfg.about?.profile?.displayName ?? `l${depth}-${scenario}`),
    tagline: cfg.about?.profile?.tagline,
    audience: settings.audience,
    settings: settings.json,
    // Legacy semantics: no community unless configured.
    community: {
      members: cfg.community?.members ?? [],
      admins: cfg.community?.admins ?? [],
      leads: cfg.community?.leads ?? [],
    },
    posts: calloutSlots(cfg.collaboration, scenario).map(s => ({ displayName: s.name, description: s.description, responseKind: s.responseKind })),
    subspace: cfg.subspace ? toPhoenixConfig(cfg.subspace, scenario, depth + 1) : undefined,
  };
};

const toSpaceModel = (space: ScenarioSpace, cfg: TestScenarioSpaceConfig, scenario: string): SpaceModel => {
  const model = emptySpace();
  model.id = space.id;
  model.nameId = space.handle;
  model.url = space.url;
  model.depth = space.depth;
  model.about = { id: space.id, profile: { displayName: space.displayName, tagline: cfg.about?.profile?.tagline ?? '', url: space.url } };
  model.community = { id: space.id, roleSetId: space.id, applicationId: '' };
  model.collaboration.id = space.id;
  model.collaboration.calloutsSetId = space.id;
  model.stages = space.stages;
  model.templateSetId = space.id;
  model.contextId = space.id;
  calloutSlots(cfg.collaboration, scenario).forEach((slot, i) => {
    const post = space.posts[i];
    (model.collaboration as Record<string, string>)[slot.key] = post?.id ?? '';
    (model.collaboration as Record<string, string>)[slot.nameKey] = slot.name;
  });
  return model;
};

export class TestScenarioFactory {
  /** Personas only (legacy `createBaseScenarioEmpty`). */
  static async createBaseScenarioEmpty<T extends { name: string }>(config: T): Promise<T> {
    await TestUserManager.ensure();
    return config;
  }

  static async createBaseScenario(config: TestScenarioConfig): Promise<OrganizationWithSpaceModel> {
    await TestUserManager.ensure();
    const model: OrganizationWithSpaceModel = {
      name: config.name,
      organization: { id: '', nameId: '', agentId: '', accountId: '', roleSetId: '', profile: { id: '', displayName: '' }, verificationId: '' },
      space: emptySpace(),
      subspace: emptySpace(),
      subsubspace: emptySpace(),
      scenarioSetupSucceeded: false,
    };
    if (config.space) {
      const built = await PhoenixScenarioFactory.createBaseScenario({
        name: config.name,
        account: config.account,
        space: toPhoenixConfig(config.space, config.name, 0),
      });
      const l0 = built.space!;
      model.space = toSpaceModel(l0, config.space, config.name);
      if (l0.subspace && config.space.subspace) {
        model.subspace = toSpaceModel(l0.subspace, config.space.subspace, config.name);
        if (l0.subspace.subspace && config.space.subspace.subspace) {
          model.subsubspace = toSpaceModel(l0.subspace.subspace, config.space.subspace.subspace, config.name);
        }
      }
    }
    model.scenarioSetupSucceeded = true;
    return model;
  }

  /** Organization-only scenario: returns the empty organization placeholder (a walk seeds a real one itself). */
  static async createBaseScenarioOrganization(config: TestScenarioConfig): Promise<OrganizationWithSpaceModel> {
    return this.createBaseScenario({ name: config.name });
  }

  /**
   * Whether `cleanUpBaseScenario` deletes. Off unless a suite switches it on: server-api does (verified there on
   * 2026-12-14, develop 3f4861a); the client-web walks have not been run with it.
   */
  static deleteSpacesOnCleanUp = false;

  /**
   * Deletes the scenario's top-level Space with every subspace under it at that moment, as the platform admin, when
   * `deleteSpacesOnCleanUp` is on. It never throws (what stays is logged), so it cannot fail a file or replace a
   * case's own failure. Nothing outside the scenario's tree is touched; a scenario without a Space is left alone.
   */
  static async cleanUpBaseScenario(model?: OrganizationWithSpaceModel): Promise<void> {
    if (!this.deleteSpacesOnCleanUp || !model?.space?.id) return;
    await deleteScenarioSpaces(model.name, model.space.id);
  }
}

/** A space's settings in the legacy SpaceSettings shape, read from Phoenix's settings JSON and audience. */
export type LegacySpaceSettings = {
  privacy: { mode: SpacePrivacyMode; allowPlatformSupportAsAdmin: boolean };
  membership: { policy: CommunityMembershipPolicy; allowSubspaceAdminsToInviteMembers: boolean };
  collaboration: {
    allowMembersToCreateCallouts: boolean;
    allowMembersToCreateSubspaces: boolean;
    inheritMembershipRights: boolean;
    allowEventsFromSubspaces: boolean;
    allowMembersToVideoCall: boolean;
    allowGuestContributions: boolean;
  };
};

export const readLegacySpaceSettings = async (spaceId: string): Promise<LegacySpaceSettings> => {
  const space = unwrap(await readSpace(spaceId, Persona.GLOBAL_ADMIN), `space ${spaceId}`).node as {
    settings: Record<string, any>;
    audience: Audience | null;
  };
  const json = space.settings ?? {};
  const policy = String(json.membership_policy ?? '').toUpperCase() as CommunityMembershipPolicy;
  return {
    privacy: {
      mode: space.audience === Audience.Public ? SpacePrivacyMode.Public : SpacePrivacyMode.Private,
      allowPlatformSupportAsAdmin: !!json.allow_platform_support_as_admin,
    },
    membership: { policy, allowSubspaceAdminsToInviteMembers: !!json.subspace_invites },
    collaboration: {
      allowMembersToCreateCallouts: !!json.allow_callouts,
      allowMembersToCreateSubspaces: !!json.allow_subspaces,
      inheritMembershipRights: !!json.inherit_membership,
      allowEventsFromSubspaces: !!json.events_from_subspaces,
      allowMembersToVideoCall: !!json.permissions?.members_video_call,
      allowGuestContributions: !!json.allow_guests,
    },
  };
};
