import {
  createPost,
  execute,
  readViewer,
  registerTestUser,
  setPlatformRoles,
  TestUser,
  type GraphqlActor,
  type GraphqlResult,
} from '@alkemio/tests-lib';
import { expect, inject } from 'vitest';
import type { PhoenixFixtures } from './global-setup';
import type { CapabilityGroupId, PlatformRole } from '../capabilities.data';
import { phoenixPlatformRole } from '../../platform/authorization-platform-mutation';
import { PHOENIX_ADMIN_INVOCATIONS } from './phoenix-invocations-admin';

/**
 * The capabilities of `capabilities.data.ts` re-expressed against Phoenix.
 *
 * Phoenix's platform-role surface is small: one mutation `setPlatformRoles(actor, roles)` (the subject's exact set;
 * only a roles-admin for Platform roles, also a users-admin for Feature roles, never on oneself), the holder lists as
 * the admin actor listing `actors(filter:{ types, platformRole })`, the audit trail `auditEntries` (audit-reader
 * only) and `viewer.platformRoles/platformPrivileges`. A refusal answers FORBIDDEN or NOT_FOUND with a generic message
 * (FC-D36: a caller without the privilege is answered not-found).
 *
 * Each invocation: `prepare` (as the admin persona, may be shared by both halves), ONE `call` as the role user, and
 * for a positive a `verify` that reads the declared effect back. Every capability without an entry here is skipped
 * by the role files; `GROUP_GAPS` says why, per group.
 */

export type PhoenixCall = { result: GraphqlResult<unknown>; target?: { id: string; actor: GraphqlActor } };

export type PhoenixInvocation = {
  /** Field the refusal must sit on (the root field of the one call). */
  gate: string;
  /**
   * `fresh`: a positive gets its own new target (it changes it); a negative changes nothing, so the negatives of one
   * capability share one target.
   */
  call: (caller: GraphqlActor, fresh: boolean) => Promise<PhoenixCall>;
  verify?: (call: PhoenixCall) => Promise<void>;
  /**
   * A refusal other than an error at the gate (a read whose answer withholds a privilege). Default: `isDenied` at
   * `gate`.
   */
  refused?: (call: PhoenixCall) => boolean;
  /** Reproduced Phoenix defects on a cell: the case is skipped with this note. */
  defects?: Partial<Record<PlatformRole, { half: 'positive' | 'negative'; note: string }>>;
};

/** A fresh throwaway target user, optionally holding `roles` (granted by the admin persona). */
const targetUser = async (roles: string[] = []) => {
  const user = await registerTestUser({ prefix: 'pr-target' });
  if (roles.length) {
    const granted = await setPlatformRoles(user.id, roles, TestUser.GLOBAL_ADMIN);
    if (granted.error) throw new Error(`set-up: grant ${roles} to the target: ${JSON.stringify(granted.error)}`);
  }
  return { id: user.id, actor: { session: user.session } as GraphqlActor };
};

/** One shared target per key for refusals (they change nothing). */
const sharedTargets = new Map<string, ReturnType<typeof targetUser>>();
const targetFor = (key: string, roles: string[], fresh: boolean) => {
  if (fresh) return targetUser(roles);
  let target = sharedTargets.get(key);
  if (!target) {
    target = targetUser(roles);
    sharedTargets.set(key, target);
    target.catch(() => sharedTargets.delete(key));
  }
  return target;
};

const rolesOf = async (actor: GraphqlActor): Promise<string[]> => {
  const viewer = await readViewer(actor);
  if (viewer.error) throw new Error(`viewer: ${JSON.stringify(viewer.error)}`);
  return viewer.data.viewer.platformRoles;
};

const grantInvocation = (role: string): PhoenixInvocation => ({
  gate: 'setPlatformRoles',
  call: async (caller, fresh) => {
    const target = await targetFor(`grant:${role}`, [], fresh);
    return { target, result: await setPlatformRoles(target.id, [role], caller) };
  },
  verify: async ({ target }) => expect(await rolesOf(target!.actor)).toEqual([role]),
});

const revokeInvocation = (role: string): PhoenixInvocation => ({
  gate: 'setPlatformRoles',
  call: async (caller, fresh) => {
    const target = await targetFor(`revoke:${role}`, [role], fresh);
    return { target, result: await setPlatformRoles(target.id, [], caller) };
  },
  verify: async ({ target }) => expect(await rolesOf(target!.actor)).toEqual([]),
});

const HOLDERS = `query Holders($role: String!) {
  actors(filter: { types: ["user"], platformRole: $role }, first: 100) { edges { node { id } } }
}`;

/** PHOENIX DEFECT shared by both holder-list families (see `holderListDefect`). */
const holderListDefect = (family: string) => ({
  half: 'positive' as const,
  note:
    `PHOENIX DEFECT: the ${family} holder list (actors(filter:{types:["user"], platformRole})) answers FORBIDDEN to ` +
    'this role although its viewer.platformPrivileges list PLATFORM_ROLE_HOLDERS_READ / FEATURE_ROLE_HOLDERS_READ: the ' +
    'admin listing also demands the user-listing privilege (PLATFORM_LIST_USERS), which only users-admin holds. ' +
    'Reproduced 2026-12-03 with fresh single-role users.',
});

const holdersInvocation = (role: string, family: 'Platform' | 'Feature'): PhoenixInvocation => ({
  gate: 'actors',
  call: async caller => ({
    result: await execute<{ actors: { edges: { node: { id: string } }[] } }, { role: string }>(HOLDERS, { role }, caller),
  }),
  // The admin persona holds the role, so the list is never empty.
  verify: async ({ result }) => {
    const data = result.data as { actors: { edges: unknown[] } };
    expect(data.actors.edges.length).toBeGreaterThan(0);
  },
  defects: {
    PLATFORM_ROLES_ADMIN: holderListDefect(family),
    PLATFORM_AUDIT_READER: holderListDefect(family),
  },
});

const fixtures = (): PhoenixFixtures => {
  const fx = inject('platformRoles').fixtures.A8 as PhoenixFixtures | undefined;
  if (!fx) throw new Error('set-up: no Phoenix fixtures (global-setup.ts)');
  return fx;
};

/** Posts this module created as the admin persona, deleted after the file (`cleanupCreated`). */
const created = new Set<string>();
const POST_ID = 'query($id: UUID!) { post(id: $id) { id tags } }';
const DELETE_POST = 'mutation($id: UUID!) { deletePost(id: $id) { __typename } }';

const adminPost = async (parent: () => string, label: string) => {
  const post = await createPost(
    { parent: parent(), displayName: `pr-probe ${label} ${Date.now().toString(36)}`, publish: true },
    TestUser.GLOBAL_ADMIN
  );
  const id = post.data?.createPost.node.id;
  if (!id) throw new Error(`set-up: ${label} post: ${JSON.stringify(post.error)}`);
  created.add(id);
  return { id, actor: TestUser.GLOBAL_ADMIN as GraphqlActor };
};

/** Deletes what is left of this file's admin-made posts (the allowed deletes already removed theirs). */
export const cleanupCreated = async (): Promise<void> => {
  for (const id of created) await execute(DELETE_POST, { id }, TestUser.GLOBAL_ADMIN);
  created.clear();
};

const sharedPosts = new Map<string, ReturnType<typeof adminPost>>();
const postFor = (key: string, parent: () => string, fresh: boolean) => {
  if (fresh) return adminPost(parent, key);
  let post = sharedPosts.get(key);
  if (!post) {
    post = adminPost(parent, key);
    sharedPosts.set(key, post);
    post.catch(() => sharedPosts.delete(key));
  }
  return post;
};

/** The admin no longer reads the post (a delete). */
const expectGone = async ({ target }: PhoenixCall) => {
  const read = await execute<{ post: unknown }, { id: string }>(POST_ID, { id: target!.id }, TestUser.GLOBAL_ADMIN);
  expect(read.error, JSON.stringify(read.error)).toBeUndefined();
  expect(read.data?.post ?? null).toBeNull();
  created.delete(target!.id);
};

/** A8 / A15 deletes: `deletePost` on a post the caller did not create. */
const deletePostInvocation = (key: string, parent: () => string): PhoenixInvocation => ({
  gate: 'deletePost',
  call: async (caller, fresh) => {
    // Always a fresh target: a wrongly allowed delete must not turn the next refusal into a not-found.
    void fresh;
    const target = await adminPost(parent, key);
    return { target, result: await execute(DELETE_POST, { id: target.id }, caller) };
  },
  verify: expectGone,
});

/**
 * A10: the platform settings are one declared setting `core.platform_settings` on the platform
 * (`{ iframe_allowlist, notificationEmailBlacklist }`, write privilege PLATFORM_SETTINGS_ADMIN), written whole with
 * `setSettings`. The value names a run-unique probe so an unexpected success would be visible.
 */
const PLATFORM_SETTINGS =
  'mutation($id: UUID!, $v: JSON!) { setSettings(id: $id, namespace: "core", name: "platform_settings", value: $v) { id } }';
const platformSettingsDefect = {
  PLATFORM_SETTINGS_ADMIN: {
    half: 'positive' as const,
    note:
      'PHOENIX DEFECT: a settings-admin writing core.platform_settings (setSettings on the platform id) is answered ' +
      'NOT_FOUND although its viewer.platformPrivileges list PLATFORM_SETTINGS_ADMIN (it holds no READ on the platform ' +
      'node); even the admin persona, holding settings-admin plus READ, gets VALIDATION "invalid" for a real change ' +
      '({iframe_allowlist:["https://probe.example.org"]}), so the platform settings cannot be written at all. ' +
      'Reproduced 2026-12-03.',
  },
};
const platformSettingsInvocation = (value: () => Record<string, string[]>): PhoenixInvocation => ({
  gate: 'setSettings',
  call: async caller => ({
    result: await execute(PLATFORM_SETTINGS, { id: fixtures().platformId, v: value() }, caller),
  }),
  defects: platformSettingsDefect,
});
const probeUrl = () => [`https://pr-probe-${Date.now().toString(36)}.example.org`];
const probeEmail = () => [`pr-probe-${Date.now().toString(36)}@example.org`];

const SPACE_PRIVILEGES = 'query($id: UUID!) { node(id: $id) { ... on Space { can { privileges } } } }';
const privilegesIn = (call: PhoenixCall): string[] =>
  (call.result.data as { node?: { can?: { privileges?: string[] } } } | undefined)?.node?.can?.privileges ?? [];

export const PHOENIX_INVOCATIONS: Record<string, PhoenixInvocation> = {
  'A1.assignPlatformRoleToUser#0': grantInvocation('support'),
  'A1.removePlatformRoleFromUser#1': revokeInvocation('support'),
  'A2.assignPlatformRoleToUser': grantInvocation(phoenixPlatformRole('FEATURE_BETA_TESTER')),
  'A2.removePlatformRoleFromUser': revokeInvocation(phoenixPlatformRole('FEATURE_BETA_TESTER')),
  'A19.audit-log-analyze': {
    gate: 'auditEntries',
    call: async caller => ({
      result: await execute('query { auditEntries(first: 5) { edges { node { id category action } } } }', {}, caller),
    }),
    // Every run's role grants are audited, so the trail is never empty.
    verify: async ({ result }) => {
      const data = result.data as { auditEntries: { edges: unknown[] } };
      expect(data.auditEntries.edges.length).toBeGreaterThan(0);
    },
  },
  'A20.usersInRole': holdersInvocation('support', 'Platform'),
  'A20b.usersInRole': holdersInvocation('feature-beta-tester', 'Feature'),

  // A8: a callout and a contribution are both posts (a callout's parent is the space, a contribution's the
  // collection callout); the admin persona creates them, so the role user never owns its target.
  'A8.deleteCallout': deletePostInvocation('callout', () => fixtures().spaceId),
  'A8.deleteContribution': deletePostInvocation('contribution', () => fixtures().collectionId),

  'A10.updatePlatformSettings': platformSettingsInvocation(() => ({ iframe_allowlist: probeUrl() })),
  'A10.addIframeAllowedURL': platformSettingsInvocation(() => ({ iframe_allowlist: probeUrl() })),
  'A10.removeIframeAllowedURL': platformSettingsInvocation(() => ({ iframe_allowlist: [] })),
  'A10.addNotificationEmailToBlacklist': platformSettingsInvocation(() => ({
    iframe_allowlist: [],
    notificationEmailBlacklist: probeEmail(),
  })),
  'A10.removeNotificationEmailFromBlacklist': platformSettingsInvocation(() => ({
    iframe_allowlist: [],
    notificationEmailBlacklist: [],
  })),

  // A15 support flag: the legacy query answered the privileges Platform Support gets in a space; on Phoenix that is
  // the support user's own `can` on a space with `allow_platform_support_as_admin` on — admin rights (GRANT) for
  // support, none for anyone else (Content Full Access edits content there but never GRANTs).
  'A15.getAccessPrivilegesForPlatformSupport': {
    gate: 'node',
    call: async caller => ({ result: await execute(SPACE_PRIVILEGES, { id: fixtures().flaggedSpaceId }, caller) }),
    verify: async call => expect(privilegesIn(call)).toEqual(expect.arrayContaining(['GRANT', 'UPDATE', 'DELETE'])),
    refused: call => !call.result.error && !privilegesIn(call).includes('GRANT'),
  },
  // A15 forum: a discussion is a post in a forum category; moderating someone else's needs PLATFORM_FORUM_MANAGE.
  'A15.updateDiscussion': {
    gate: 'updatePost',
    call: async (caller, fresh) => {
      const target = await postFor('discussion-update', () => fixtures().forumCategoryId, fresh);
      return {
        target,
        result: await execute(
          'mutation($id: UUID!) { updatePost(id: $id, tags: ["pr-probe"]) { node { id } } }',
          { id: target.id },
          caller
        ),
      };
    },
    verify: async ({ target }) => {
      const read = await execute<{ post: { tags: string[] } | null }, { id: string }>(
        POST_ID,
        { id: target!.id },
        TestUser.GLOBAL_ADMIN
      );
      expect(read.data?.post?.tags).toContain('pr-probe');
    },
  },
  'A15.deleteDiscussion': deletePostInvocation('discussion-delete', () => fixtures().forumCategoryId),

  // A17: nobody renames an entity they do not administer — every role is refused a new handle on the admin's space.
  'A17.updateSpace.nameID': {
    gate: 'updateSpace',
    call: async caller => ({
      result: await execute(
        'mutation($id: UUID!, $h: String) { updateSpace(id: $id, handle: $h) { id handle } }',
        { id: fixtures().spaceId, h: `${fixtures().spaceHandle}-r${Date.now().toString(36)}` },
        caller
      ),
    }),
  },
  ...PHOENIX_ADMIN_INVOCATIONS,
};

/** Why a group's capabilities have no Phoenix invocation (PHOENIX GAP unless stated otherwise). */
export const GROUP_GAPS: Record<CapabilityGroupId, string> = {
  A1: 'PHOENIX GAP: grantCredentialToActor / revokeCredentialFromActor do not exist; setPlatformRoles is the one assignment surface (covered by #0/#1).',
  A2: "Both user and organisation rows run (setPlatformRoles on the actor's id).",
  A3: 'PHOENIX GAP: no authorization-policy or license reset mutations (Phoenix evaluates live grants; no stored policies).',
  A4: 'adminUserEmailChange runs (adminChangeEmail). PHOENIX GAP: no drift-resolve mutation.',
  A5: "deleteUser (parkActor SCRUB), adminUserAccountDelete (parkActor KEPT) and adminRevokeMcpApiKey (revokeApiKey) run. PHOENIX GAP: no identity-only delete and no read of another user's keys (keys are read by their owner).",
  A6: 'Both rows run (createOrganization, parkActor SCRUB); see ORG_DELETE in phoenix-invocations-admin.ts for the cells that differ.',
  A7: "Pack, hub, createTemplate, updateTemplate and deleteTemplate run on an organisation's library. PHOENIX GAP: no capture from a space (createTemplateFromSpace / FromContentSpace / updateTemplateFromSpace) and no callout template (kind POST answers UNAVAILABLE).",
  A8: 'deleteCallout / deleteContribution (deletePost) and deleteInnovationPack / deleteInnovationHub (deleteCatalogue) run. PHOENIX GAP: no deleteSpace mutation (only deletePreflight) and no callout publisher mutation.',
  A9: 'The six space moves (moveSpace) and the four transfers (transfer) run. PHOENIX GAP: movePost to another space answers UNAVAILABLE for the admin persona too (transferCallout, moveContributionToCallout; 2026-12-07); convertVirtualContributorToUseKnowledgeBase not re-expressed in this pass.',
  A10: 'The settings rows run as setSettings(platform, "core", "platform_settings") (positive: PHOENIX DEFECT, see platformSettingsDefect). PHOENIX GAP: setPlatformWellKnownVirtualContributor — config.pointers.guidanceVirtualContributor is read-only, no mutation.',
  A11: 'PHOENIX GAP: no operational machinery mutations (ingest, migrations, prune, Matrix housekeeping).',
  A12: 'Assign and revoke run on an account and on a PUBLIC space (a License Manager is answered NOT_FOUND on a space it cannot read — seen 2026-12-07, not ruled on). PHOENIX GAP: no baseline plan mutation.',
  A13: 'Create, update and delete of a plan run (upsertPlan / deletePlan). PHOENIX GAP: no credential-rule mutations.',
  A14: 'Runs as setSpaceStatus(space, demo): the legacy visibility (active / demo / archived) is the space status.',
  A15: 'Support flag and discussion moderation run. PHOENIX GAP: adminForumRemoveDiscussionCategory — forum categories are fixed seed rows, no category mutation.',
  A16: 'PHOENIX DEFECT: Platform Spaces Reader cannot be seeded — setSettings(user, "core", "service_profile", true) answers FORBIDDEN to a roles-admin holding SET_SERVICE_PROFILE (see global-setup.ts).',
  A17: 'updateSpace.nameID runs (updateSpace(handle)). PHOENIX GAP: updateActorNameID — updateActor answers UNAVAILABLE "unavailable" for every caller, the admin persona and a user on itself included (not mounted, 2026-12-03).',
  A19: 'The audit trail and the e-mail change entries of a user run (auditEntries). PHOENIX GAP: no latest-entry field.',
  A20: 'PHOENIX GAP: one holder-list surface (actors filter); usersInRoles/organizationsInRole(s)/actorsWithCredential/usersWithAuthorizationCredential do not exist (organizations cannot hold roles yet).',
  A20b: 'PHOENIX GAP: one holder-list surface (actors filter); the other legacy fields do not exist.',
  A21: 'PHOENIX DEFECT: the service-profile marker core.service_profile cannot be written (FORBIDDEN for a roles-admin, see global-setup.ts).',
  A22: 'The three user rows run (setRoles answers an error and adds nobody). PHOENIX GAP: virtual contributors and organisations as direct space members not re-expressed in this pass.',
  A23: 'All nine rows run on an organisation made for the case; see SUPPORT_ORG_PEOPLE in phoenix-invocations-admin.ts for the cells that differ.',
};

/** A refusal: an error at the call's root field with FORBIDDEN or NOT_FOUND (generic message). */
export const isDenied = (result: GraphqlResult<unknown>, gate: string): boolean =>
  !!result.error &&
  result.error.errors.some(
    e => (e.code === 'FORBIDDEN' || e.code === 'NOT_FOUND') && (!e.path || e.path[0] === gate)
  );
