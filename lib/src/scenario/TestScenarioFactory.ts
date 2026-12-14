import { unwrap } from '../client/graphql';
import type { GraphqlActor } from '../client/actor';
import { Audience } from '../generated/graphql';
import { createSpace, deleteSpaceTree, readSpace, setSpaceAudience, updateSpaceSettings } from '../domain/spaces';
import { addToSpaceByInvitation, addToSubspace, SpaceRole } from '../domain/membership';
import { createPost } from '../domain/posts';
import { PostKind } from '../domain/blueprint';
import { UniqueIDGenerator } from '../utils/uniqueId';
import { LogManager } from '../utils/LogManager';
import { TestUser } from './test.user';
import { TestUserManager } from './TestUserManager';

/**
 * Space settings are one JSON document in Phoenix (snake_case). The legacy SpaceSettings tree maps as:
 * privacy.mode → audience (setSpaceAudience); membership.policy → membership_policy (open | applications | invitations);
 * collaboration.allowMembersToCreateCallouts → allow_callouts; allowMembersToCreateSubspaces → allow_subspaces;
 * inheritMembershipRights → inherit_membership; allowEventsFromSubspaces → events_from_subspaces;
 * allowGuestContributions → allow_guests; allowMembersToVideoCall → permissions.members_video_call;
 * privacy.allowPlatformSupportAsAdmin → allow_platform_support_as_admin; allowSubspaceAdminsToInviteMembers → subspace_invites.
 */
export type ScenarioSpaceConfig = {
  /** URL handle; default `<name>-<unique id>`. */
  handle?: string;
  displayName?: string;
  tagline?: string;
  tags?: string[];
  audience?: Audience;
  /** Merged into the space's settings JSON. */
  settings?: Record<string, unknown>;
  community?: {
    /** Personas given `member` (default: the level's own member persona). */
    members?: TestUser[];
    /** Personas given `admin` (default: the level's own admin persona). */
    admins?: TestUser[];
    leads?: TestUser[];
  };
  /** Posts to create on the space's first stage, published. */
  posts?: { kind?: string; responseKind?: string; displayName?: string; description?: string }[];
  subspace?: ScenarioSpaceConfig;
};

export type ScenarioConfig = {
  name: string;
  /** Who creates (and hosts) the top-level space; default GLOBAL_ADMIN. Its account must hold the harness plan. */
  creator?: TestUser;
  /** The account that hosts the top-level space; default the creator's own. It must hold the harness plan. */
  account?: string;
  space?: ScenarioSpaceConfig;
};

export type ScenarioStage = { id: string; name: string };

export type ScenarioSpace = {
  id: string;
  handle: string;
  url: string;
  depth: number;
  displayName: string;
  stages: ScenarioStage[];
  posts: { id: string; url: string | null; kind: string }[];
  parentId?: string;
  subspace?: ScenarioSpace;
};

export type ScenarioModel = {
  name: string;
  creator: TestUser;
  /** The top-level space; `.subspace` and `.subspace.subspace` are the deeper levels when configured. */
  space?: ScenarioSpace;
};

/** Default community per level, as in the legacy base scenario. */
const LEVEL_PERSONAS: { members: TestUser[]; admins: TestUser[] }[] = [
  { members: [TestUser.SPACE_MEMBER], admins: [TestUser.SPACE_ADMIN] },
  { members: [TestUser.SUBSPACE_MEMBER], admins: [TestUser.SUBSPACE_ADMIN] },
  { members: [TestUser.SUBSUBSPACE_MEMBER], admins: [TestUser.SUBSUBSPACE_ADMIN] },
];

export const scenarioHandle = (name: string) =>
  `${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 18).replace(/^-+|-+$/g, '')}-${UniqueIDGenerator.getID()}`;

/** The scenario clean-up itself: deletes the tree under `rootId` as the platform admin, logs what stayed, never throws. */
export const deleteScenarioSpaces = async (name: string, rootId: string): Promise<void> => {
  try {
    const { deleted, failed } = await deleteSpaceTree(rootId, TestUser.GLOBAL_ADMIN);
    if (failed.length > 0) {
      LogManager.getLogger().warn(
        `[scenario] ${name}: clean-up deleted ${deleted.length} space(s), ${failed.length} stayed: ` +
          failed.map(space => `${space.id} ${space.reason}`).join('; '),
      );
    }
  } catch (e) {
    LogManager.getLogger().warn(`[scenario] ${name}: clean-up of ${rootId} failed: ${e}`);
  }
};

/**
 * Builds a space tree with communities through the API, the way a user would.
 *
 * Phoenix differences that shape it:
 * - the space is hosted on `config.account` (an organization's account, see `seedOrganizationHostedScenario`), else on
 *   the creator's own account (default the admin persona, whose account gets the harness plan);
 * - a top-level space admits members only by invitation/application/join, so personas are invited with their
 *   roles and accept; subspaces get direct role grants (members of the parent only);
 * - every persona of a deeper level is first brought into the levels above it;
 * - `cleanUpBaseScenario` deletes the scenario's own space tree (`deleteSpace(id)`, served since develop 3f4861a),
 *   and nothing else. A suite that switches on `trackCreatedSpaces` (server-api does) deletes every other space a
 *   file created when the file ends (`deleteCreatedSpaces`). Every handle is run-unique, so a space that stays
 *   does not disturb a later run.
 */
export class TestScenarioFactory {
  static async createBaseScenario(config: ScenarioConfig): Promise<ScenarioModel> {
    const creator = config.creator ?? TestUser.GLOBAL_ADMIN;
    const model: ScenarioModel = { name: config.name, creator };
    if (!config.space) return model;
    const creatorUser = await TestUserManager.user(creator);
    model.space = await this.createLevel(config.name, config.space, 0, creator, { account: config.account ?? creatorUser.accountId }, []);
    LogManager.getLogger().info(`[scenario] ${config.name}: ${model.space.url}`);
    return model;
  }

  /**
   * Deletes the scenario's top-level space with every subspace under it at that moment (the ones a case added
   * included; one a case moved out of the tree stays), as the platform admin. For a hook that runs after the
   * cases: it never throws, so it cannot fail a file or replace a case's own failure. What stays is logged.
   */
  static async cleanUpBaseScenario(model?: ScenarioModel): Promise<void> {
    if (!model?.space?.id) return;
    await deleteScenarioSpaces(model.name, model.space.id);
  }

  private static async createLevel(
    name: string,
    config: ScenarioSpaceConfig,
    depth: number,
    creator: TestUser,
    where: { account?: string; parent?: string },
    ancestors: string[],
  ): Promise<ScenarioSpace> {
    const displayName = config.displayName ?? `${name} L${depth}`;
    const created = unwrap(
      await createSpace(
        { ...where, handle: config.handle ?? scenarioHandle(name), displayName, tagline: config.tagline, tags: config.tags },
        creator,
      ),
      `create space L${depth} for ${name}`,
    ).createSpace.node;
    const id = created.id;

    if (config.settings) unwrap(await updateSpaceSettings(id, config.settings, creator), `settings of ${id}`);
    if (config.audience) unwrap(await setSpaceAudience(id, config.audience, creator), `audience of ${id}`);

    await this.addCommunity(id, depth, config, creator, ancestors);

    const space = unwrap(await readSpace(id, creator), `read space ${id}`).node;
    if (!space || !('handle' in space)) throw new Error(`space ${id} not readable after creation`);
    const stages = (space.stages ?? []).map(s => ({ id: s.id, name: s.name }));

    const posts: ScenarioSpace['posts'] = [];
    for (const [i, p] of (config.posts ?? []).entries()) {
      const post = unwrap(
        await createPost(
          {
            parent: id,
            stage: stages[0]?.id,
            publish: true,
            kind: p.kind ?? PostKind.TEXT,
            responseKind: p.responseKind,
            displayName: p.displayName ?? `${name} post ${i + 1}`,
            description: p.description,
          },
          creator,
        ),
        `post ${i + 1} on ${id}`,
      ).createPost.node;
      posts.push({ id: post.id, url: 'url' in post ? (post.url ?? null) : null, kind: p.kind ?? PostKind.TEXT });
    }

    const level: ScenarioSpace = {
      id,
      handle: space.handle,
      url: space.url ?? '',
      depth: space.depth,
      displayName,
      stages,
      posts,
      parentId: where.parent,
    };
    if (config.subspace) {
      level.subspace = await this.createLevel(name, config.subspace, depth + 1, creator, { parent: id }, [...ancestors, id]);
    }
    return level;
  }

  private static async addCommunity(
    spaceId: string,
    depth: number,
    config: ScenarioSpaceConfig,
    creator: TestUser,
    ancestors: string[],
  ): Promise<void> {
    const defaults = LEVEL_PERSONAS[Math.min(depth, LEVEL_PERSONAS.length - 1)];
    const members = config.community?.members ?? defaults.members;
    const admins = config.community?.admins ?? defaults.admins;
    const leads = config.community?.leads ?? [];

    const rolesOf = new Map<TestUser, Set<string>>();
    const add = (p: TestUser, role: string) => {
      if (p === creator) return;
      rolesOf.set(p, (rolesOf.get(p) ?? new Set([SpaceRole.MEMBER])).add(role));
    };
    members.forEach(p => add(p, SpaceRole.MEMBER));
    admins.forEach(p => add(p, SpaceRole.ADMIN));
    leads.forEach(p => add(p, SpaceRole.LEAD));

    for (const [persona, roles] of rolesOf) {
      const user = await TestUserManager.user(persona);
      const subject = { id: user.id, actor: persona as GraphqlActor };
      if (depth === 0) {
        await addToSpaceByInvitation(spaceId, subject, [...roles], creator);
      } else {
        // A deeper level needs membership of every level above it first.
        const [root, ...middle] = ancestors;
        await addToSpaceByInvitation(root, subject, [SpaceRole.MEMBER], creator);
        for (const mid of middle) await addToSubspace(mid, user.id, [], creator);
        await addToSubspace(spaceId, user.id, [...roles], creator);
      }
    }
  }
}
