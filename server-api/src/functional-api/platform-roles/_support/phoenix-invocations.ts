import {
  createPost,
  deleteSpace,
  execute,
  readAuditEntries,
  readSpace,
  readViewer,
  registerTestUser,
  setPlatformRoles,
  setSetting,
  TestUser,
  TestUserManager,
  type GraphqlActor,
  type GraphqlResult,
} from '@alkemio/tests-lib';
import { expect, inject } from 'vitest';
import type { PhoenixFixtures } from './global-setup';
import { PLATFORM_ROLES } from '../capabilities.data';
import type { CapabilityGroupId, PlatformRole } from '../capabilities.data';
import { phoenixPlatformRole } from '../../platform/authorization-platform-mutation';
import { newSpace } from '../../journey/conversion/move.support';
import { cleanupAdminCreated, featureRoleOrganization, PHOENIX_ADMIN_INVOCATIONS, virtualContributorFor } from './phoenix-invocations-admin';

/**
 * The capabilities of `capabilities.data.ts` re-expressed against Phoenix.
 *
 * Phoenix's platform-role surface is small: one mutation `setPlatformRoles(actor, roles)` (the subject's exact set;
 * only a roles-admin for Platform roles, also a users-admin for Feature roles, never on oneself), the holder lists as
 * the admin actor listing `actors(filter:{ types, platformRole })`, the audit trail `auditEntries` (audit-reader
 * only) and `viewer.platformRoles/platformPrivileges`. A refusal answers FORBIDDEN or NOT_FOUND with a generic message
 * (FC-D36: a caller without the privilege is answered not-found). Since develop d455e66 there is also
 * `setPlatformRole(actor, role, held)` (one holding at a time, same gate, probed 2026-12-08); the capability table has no
 * row for it, so no cell calls it.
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

/** PHOENIX DEFECT shared by both holder-list families. */
const holderListDefect = (family: string, kind = 'user') => ({
  half: 'positive' as const,
  note:
    `PHOENIX DEFECT: the ${family} holder list (actors(filter:{types:["${kind}"], platformRole})) answers FORBIDDEN to ` +
    'this role although its viewer.platformPrivileges list PLATFORM_ROLE_HOLDERS_READ / FEATURE_ROLE_HOLDERS_READ: the ' +
    `admin listing also demands the ${kind}-listing privilege (PLATFORM_LIST_${kind === 'user' ? 'USERS' : 'ORGANIZATIONS'}), which ` +
    `${kind === 'user' ? 'only users-admin holds' : 'none of the three holder-list roles holds'}. ` +
    'First seen 2026-12-03; still so 2026-12-15 on develop f853c6f. Issue: server-go#213.',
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

/**
 * A20 / A20b organisation holders: the same listing asked for organisations. Only a Feature role can sit on an
 * organisation (`setPlatformRoles(<organisation>, …)`), so the Platform-role list is asserted EMPTY (the table's own
 * oracle) and the Feature-role list must contain the organisation `phoenix-invocations-admin.ts` granted the role to.
 */
const HOLDER_ORGANIZATIONS = `query HolderOrganizations($role: String!) {
  actors(filter: { types: ["organization"], platformRole: $role }, first: 100) { edges { node { id } } }
}`;
const organizationHoldersInvocation = (role: string, family: 'Platform' | 'Feature'): PhoenixInvocation => ({
  gate: 'actors',
  call: async caller => {
    const holder = family === 'Feature' ? await featureRoleOrganization() : undefined;
    return {
      target: holder ? { id: holder, actor: TestUser.GLOBAL_ADMIN } : undefined,
      result: await execute<{ actors: { edges: { node: { id: string } }[] } }, { role: string }>(HOLDER_ORGANIZATIONS, { role }, caller),
    };
  },
  verify: async ({ result, target }) => {
    const ids = (result.data as { actors: { edges: { node: { id: string } }[] } }).actors.edges.map(e => e.node.id);
    if (target) expect(ids).toContain(target.id);
    else expect(ids).toEqual([]);
  },
  defects: {
    PLATFORM_ROLES_ADMIN: holderListDefect(family, 'organization'),
    PLATFORM_AUDIT_READER: holderListDefect(family, 'organization'),
    ...(family === 'Feature' ? { PLATFORM_USERS_ADMIN: holderListDefect(family, 'organization') } : {}),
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
    { parent: parent(), displayName: `pr-probe ${label} ${probeTag()}`, publish: true },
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
  for (const id of createdSpaces) await deleteSpace(id, TestUser.GLOBAL_ADMIN);
  createdSpaces.clear();
  await cleanupAdminCreated();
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
 * A8 deleteSpace: `deleteSpace(id)` (served since develop 3f4861a, schema/spaces_move.graphql) on a top-level space
 * the admin persona makes on its own account for this one call — the role user neither hosts nor administers it, so
 * only a platform role can let the call through. Every cell gets a space of its own: a wrongly allowed delete must not
 * turn the next refusal into a not-found. The spaces the refusals leave behind are deleted after the file
 * (`cleanupCreated`). The oracle is the table's: the admin persona's read answers the space before the call (checked
 * in the set-up) and no entity after it (`node: null` without an error, FC-D36).
 */
const createdSpaces = new Set<string>();
const spaceRead = async (id: string) => {
  const read = await readSpace(id, TestUser.GLOBAL_ADMIN);
  return { error: read.error, id: read.data?.node?.id ?? null };
};
const deleteSpaceInvocation: PhoenixInvocation = {
  gate: 'deleteSpace',
  call: async caller => {
    const { id } = await newSpace({ account: (await TestUserManager.user(TestUser.GLOBAL_ADMIN)).accountId });
    createdSpaces.add(id);
    const before = await spaceRead(id);
    if (before.id !== id) throw new Error(`set-up: the new space ${id} does not read: ${JSON.stringify(before)}`);
    return { target: { id, actor: TestUser.GLOBAL_ADMIN }, result: await deleteSpace(id, caller) };
  },
  verify: async ({ target }) => {
    expect(await spaceRead(target!.id)).toEqual({ error: undefined, id: null });
    createdSpaces.delete(target!.id);
  },
};

/**
 * A8 updateCalloutPublishInfo: `setPostPublisher(id, publishedBy, publishedAt)` (schema/posts.graphql, privilege
 * UPDATE_CALLOUT_PUBLISHER on the post — the legacy capability under its Phoenix name; first tried 2026-12-14 on
 * develop 3f4861a). The target is a callout the admin persona published just now, so its publisher is the admin
 * persona and its date is today; the call names another user (this run's Platform Support user) and a date in 2020,
 * and both are read back by the admin persona.
 */
const SET_PUBLISHER = `mutation($id: UUID!, $by: UUID, $at: DateTime) {
  setPostPublisher(id: $id, publishedBy: $by, publishedAt: $at) { id }
}`;
const POST_PUBLISHER = 'query($id: UUID!) { post(id: $id) { id publishedAt publishedBy { id } } }';
/** 2020-01-01 — no callout created by this run can carry it by accident. */
const PUBLISH_DATE = '2020-01-01T00:00:00Z';
const newPublisher = (): string => inject('platformRoles').userIds.PLATFORM_SUPPORT;
const publishInfoInvocation: PhoenixInvocation = {
  gate: 'setPostPublisher',
  call: async (caller, fresh) => {
    const target = await postFor('publish-info', () => fixtures().spaceId, fresh);
    return { target, result: await execute(SET_PUBLISHER, { id: target.id, by: newPublisher(), at: PUBLISH_DATE }, caller) };
  },
  verify: async ({ target }) => {
    const read = await execute<{ post: { publishedAt: string; publishedBy: { id: string } | null } | null }, { id: string }>(
      POST_PUBLISHER,
      { id: target!.id },
      TestUser.GLOBAL_ADMIN
    );
    expect(read.error, JSON.stringify(read.error)).toBeUndefined();
    expect(read.data?.post?.publishedBy?.id).toBe(newPublisher());
    expect(Date.parse(read.data!.post!.publishedAt)).toBe(Date.parse(PUBLISH_DATE));
  },
};

/** The role a caller of this suite acts as (its e-mail is in the run context), and that role user's id. */
const callerId = (caller: GraphqlActor): string => {
  const ctx = inject('platformRoles');
  const email = (caller as { email?: string }).email;
  const role = PLATFORM_ROLES.find(r => ctx.emails[r] === email);
  if (!role) throw new Error(`set-up: ${JSON.stringify(email)} is not a role user of this run`);
  return ctx.userIds[role];
};

/**
 * The audit trail as the independent read of a platform-configuration write that has no read field. Read as this run's
 * Platform Audit Reader (the admin persona cannot hold that role: it excludes every other Platform role).
 */
const configurationChangesBy = async (initiator: string) => {
  const reader = { email: inject('platformRoles').emails.PLATFORM_AUDIT_READER! };
  const read = await readAuditEntries({ initiator, category: 'platform_configuration', first: 1 }, reader);
  if (read.error) throw new Error(`audit read: ${JSON.stringify(read.error)}`);
  const page = read.data.auditEntries;
  return { total: page.totalCount ?? 0, newest: page.edges[0]?.node as { action: string; outcome?: string | null; payload: Record<string, unknown> } | undefined };
};

/**
 * A10: the platform settings are one declared setting `core.platform_settings` on the platform
 * (`{ iframe_allowlist, notificationEmailBlacklist }`, write privilege PLATFORM_SETTINGS_ADMIN). Since develop d455e66
 * they are written with `setAttribute` (each key given replaces that list; a key left out keeps its value);
 * `setSettings` on the platform id still answers NOT_FOUND to a settings-admin. Seen 2026-12-08 on develop d455e66.
 *
 * - The iframe allow-list is read back from the public `config.iframeAllowlist`, which follows the write within about a
 *   second (polled). A positive adds or removes ONE run-unique entry and leaves the list as it found it.
 * - PHOENIX GAP: the notification e-mail blacklist has no read field. Its positives are verified through the audit
 *   trail (one more `platform_configuration` / `platform_settings` entry by the caller, outcome `configuration_changed`);
 *   the entry's payload is empty, so the written VALUE is not read back. A write replaces the whole list, so these two
 *   positives empty the blacklist — nothing else in the suite uses it, and on an environment with real entries they
 *   must not run (needs a ruling, reported to the lead).
 */
const SET_ATTRIBUTE = 'mutation($input: SetAttributeInput!) { setAttribute(input: $input) { id } }';
const writePlatformSettings = (value: Record<string, string[]>, actor: GraphqlActor) =>
  execute(SET_ATTRIBUTE, { input: { entity: fixtures().platformId, namespace: 'core', name: 'platform_settings', value } }, actor);
const iframeAllowlist = async (): Promise<string[]> => {
  const read = await execute<{ config: { iframeAllowlist: string[] } }, Record<string, never>>(
    'query { config { iframeAllowlist } }',
    {},
    TestUser.GLOBAL_ADMIN
  );
  if (read.error || !read.data) throw new Error(`config read: ${JSON.stringify(read.error)}`);
  return read.data.config.iframeAllowlist;
};
const PROBE_HOST = 'pr-probe-';
const probeTag = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const adminWrites = async (value: Record<string, string[]>) => {
  const written = await writePlatformSettings(value, TestUser.GLOBAL_ADMIN);
  if (written.error) throw new Error(`set-up: platform settings: ${JSON.stringify(written.error)}`);
};

type IframeTarget = { id: string; actor: GraphqlActor; base: string[] };
const iframeInvocation = (mode: 'add' | 'remove'): PhoenixInvocation => ({
  gate: 'setAttribute',
  call: async (caller, fresh) => {
    const probe = `https://${PROBE_HOST}${probeTag()}.example.org`;
    // Entries an interrupted earlier run left behind are dropped with the next write.
    const base = (await iframeAllowlist()).filter(url => !url.includes(PROBE_HOST));
    if (mode === 'remove' && fresh) {
      await adminWrites({ iframe_allowlist: [...base, probe] });
      await expect.poll(iframeAllowlist, { timeout: 15_000 }).toContain(probe);
    }
    const value = mode === 'add' ? [...base, probe] : base;
    return { target: { id: probe, actor: TestUser.GLOBAL_ADMIN, base } as IframeTarget, result: await writePlatformSettings({ iframe_allowlist: value }, caller) };
  },
  verify: async ({ target }) => {
    const { id: probe, base } = target as IframeTarget;
    if (mode === 'remove') {
      await expect.poll(iframeAllowlist, { timeout: 15_000 }).not.toContain(probe);
      return;
    }
    await expect.poll(iframeAllowlist, { timeout: 15_000 }).toContain(probe);
    await adminWrites({ iframe_allowlist: base });
    await expect.poll(iframeAllowlist, { timeout: 15_000 }).not.toContain(probe);
  },
});

type AuditedTarget = { id: string; actor: GraphqlActor; initiator: string; before: number };
const blacklistInvocation = (mode: 'add' | 'remove'): PhoenixInvocation => ({
  gate: 'setAttribute',
  call: async (caller, fresh) => {
    const probe = `${PROBE_HOST}${probeTag()}@example.org`;
    if (mode === 'remove' && fresh) await adminWrites({ notificationEmailBlacklist: [probe] });
    const initiator = fresh ? callerId(caller) : '';
    const before = fresh ? (await configurationChangesBy(initiator)).total : 0;
    return {
      target: { id: probe, actor: TestUser.GLOBAL_ADMIN, initiator, before } as AuditedTarget,
      result: await writePlatformSettings({ notificationEmailBlacklist: mode === 'add' ? [probe] : [] }, caller),
    };
  },
  verify: async ({ target }) => {
    const { initiator, before } = target as AuditedTarget;
    const after = await configurationChangesBy(initiator);
    expect(after.total).toBe(before + 1);
    expect(after.newest).toMatchObject({ action: 'platform_settings', outcome: 'configuration_changed' });
    if (mode === 'add') await adminWrites({ notificationEmailBlacklist: [] });
  },
});

/**
 * A10 well-known virtual contributor: `setPlatformWellKnownVirtualContributor` (new on develop d455e66). The cell maps
 * STEWARD_OWNERSHIP_EXPERT, never CHAT_GUIDANCE (that one is the live guidance pointer every chat test depends on).
 * Read back twice: the mutation answers the mappings after the write, and the audit trail holds the caller's
 * `well_known_virtual_contributor` entry naming the marker and the chosen virtual contributor.
 * PHOENIX GAP: the mapping has no read field and no way to clear it, so the positive cannot put the old value back; the
 * marker stays on a throwaway virtual contributor (needs a ruling, reported to the lead).
 */
const WELL_KNOWN = `mutation($mapping: SetPlatformWellKnownVirtualContributorInput!) {
  setPlatformWellKnownVirtualContributor(mappingData: $mapping) { mappings { wellKnown virtualContributorID } }
}`;
const STEWARD = 'STEWARD_OWNERSHIP_EXPERT';
const wellKnownInvocation: PhoenixInvocation = {
  gate: 'setPlatformWellKnownVirtualContributor',
  call: async (caller, fresh) => {
    const agent = await virtualContributorFor('a10-well-known', fresh);
    const initiator = fresh ? callerId(caller) : '';
    const before = fresh ? (await configurationChangesBy(initiator)).total : 0;
    return {
      target: { id: agent, actor: TestUser.GLOBAL_ADMIN, initiator, before } as AuditedTarget,
      result: await execute(WELL_KNOWN, { mapping: { wellKnown: STEWARD, virtualContributorID: agent } }, caller),
    };
  },
  verify: async ({ target, result }) => {
    const { id: agent, initiator, before } = target as AuditedTarget;
    const mappings = (result.data as { setPlatformWellKnownVirtualContributor: { mappings: unknown[] } }).setPlatformWellKnownVirtualContributor.mappings;
    expect(mappings).toContainEqual({ wellKnown: STEWARD, virtualContributorID: agent });
    const after = await configurationChangesBy(initiator);
    expect(after.total).toBe(before + 1);
    expect(after.newest).toMatchObject({ action: 'well_known_virtual_contributor', payload: { marker: STEWARD, actor: agent } });
  },
};

/**
 * A11: the operational machinery Phoenix serves through `ops(command, args)` — internal/app/ops.go `OpsService.Run`, read
 * and run 2026-12-16 on develop efbd39c. Every command below checks PLATFORM_OPERATIONS_ADMIN on the platform, and every
 * refusal is FORBIDDEN at `ops`. `Run` validates the args BEFORE the privilege check, so a refusal sends valid args (an
 * invalid one would be a VALIDATION, not the gate).
 *  - `reindex`: rebuilds the search index. Its positive is exclusive. The control for its refusals was a single probe on
 *    2026-12-08 (develop d455e66): an operations-admin is answered `{ command: "reindex", ok: false }` with an audit
 *    entry on a stack without search.
 *  - `refresh-avatars { profileId }` (adminUpdateContributorAvatars): re-imports ONE actor's avatar from the identity
 *    provider's picture (`profileId` is the actor's id). A user made for the case has no avatar file and no provider
 *    picture, so it is answered `{ profileId, fileId: null, status: "source_absent" }` and audited: the positive changes
 *    nothing beyond that user and runs here.
 *  - `refresh-geo`, no args (adminUpdateGeoLocationData): queues a geocoding fact for every profile location that needs
 *    one, platform-wide; answered `{ enabled, queued }` (nothing is queued when geocoding is off). Exclusive positive.
 *  - `prune-notifications`, no args (adminInAppNotificationsPrune): deletes, for every recipient, the in-app
 *    notifications older than the retention period or beyond the per-recipient cap; answered with the two removal
 *    counts. Destructive and platform-wide: exclusive positive (see exclusive/destructive-positives.it-spec.ts).
 */
const OPS = 'mutation($command: String!, $args: JSON) { ops(command: $command, args: $args) { command ok output auditEntryId } }';
type OpsResult = { command: string; ok: boolean; output: Record<string, unknown> | null; auditEntryId: string };
const opsOf = (call: PhoenixCall): OpsResult => (call.result.data as { ops: OpsResult }).ops;

/** The audit entry `ops` answered with, read back as this run's Platform Audit Reader. */
const opsAuditEntry = async (auditEntryId: string, initiator: string) => {
  const reader = { email: inject('platformRoles').emails.PLATFORM_AUDIT_READER! };
  const read = await readAuditEntries({ initiator, category: 'platform_operations', first: 20 }, reader);
  if (read.error) throw new Error(`audit read: ${JSON.stringify(read.error)}`);
  return read.data.auditEntries.edges.map(edge => edge.node as { id: string; action: string; outcome?: string | null; subjectId?: string | null; payload: unknown }).find(entry => entry.id === auditEntryId);
};

type OpsTarget = { id: string; actor: GraphqlActor; initiator: string };
const opsInvocation = (command: string, args?: (target: string) => Record<string, unknown>): PhoenixInvocation => ({
  gate: 'ops',
  call: async (caller, fresh) => {
    // refresh-avatars acts on one actor: a user made for the case (a positive gets its own, the refusals share one).
    const target = args ? (await targetFor(`ops:${command}`, [], fresh)).id : '';
    const initiator = fresh ? callerId(caller) : '';
    return {
      target: { id: target, actor: TestUser.GLOBAL_ADMIN, initiator } as OpsTarget,
      result: await execute(OPS, { command, args: args?.(target) }, caller),
    };
  },
});

/** A positive: the command answers its own name with ok, and the receipt is an audit entry by the caller. */
const expectOpsReceipt = async (call: PhoenixCall, command: string) => {
  const ops = opsOf(call);
  expect(ops).toMatchObject({ command, ok: true });
  const recorded = await opsAuditEntry(ops.auditEntryId, (call.target as OpsTarget).initiator);
  expect(recorded).toMatchObject({ action: command, outcome: 'completed' });
  return { ops, recorded: recorded! };
};

const refreshAvatarsInvocation: PhoenixInvocation = {
  ...opsInvocation('refresh-avatars', profileId => ({ profileId })),
  verify: async call => {
    const { ops, recorded } = await expectOpsReceipt(call, 'refresh-avatars');
    expect(ops.output).toEqual({ profileId: call.target!.id, fileId: null, status: 'source_absent' });
    expect(recorded.subjectId).toBe(call.target!.id);
  },
};

/** refresh-geo's verify is used by the exclusive project only (its positive is exclusive). */
const refreshGeoInvocation: PhoenixInvocation = {
  ...opsInvocation('refresh-geo'),
  verify: async call => {
    const { ops, recorded } = await expectOpsReceipt(call, 'refresh-geo');
    const output = ops.output as { enabled: boolean; queued: number };
    expect(output).toEqual({ enabled: expect.any(Boolean), queued: expect.any(Number) });
    if (!output.enabled) expect(output.queued).toBe(0);
    expect(recorded.payload).toEqual(output);
  },
};

/**
 * OPS-23 (admin-operations.md; retention values ruled by Product 2026-11-20): pruning deletes the rows older than the
 * retention period, then each user's rows beyond the cap, and reports both counts. What the API can observe is the
 * report: two whole, non-negative counts, recorded in the audit entry of the same transaction. The two deletion halves
 * are not asserted, for an engineering reason: a row cannot be aged through the API, and the inbox read and the 60 s
 * server sweep apply the same cap, so a count made for the case would race the sweep.
 */
const pruneNotificationsInvocation: PhoenixInvocation = {
  ...opsInvocation('prune-notifications'),
  verify: async call => {
    const { ops, recorded } = await expectOpsReceipt(call, 'prune-notifications');
    const output = ops.output as Record<string, number>;
    expect(Object.keys(output).sort()).toEqual(['removedCountExceedingUserLimit', 'removedCountOutsideRetentionPeriod']);
    for (const count of Object.values(output)) {
      expect(Number.isInteger(count)).toBe(true);
      expect(count).toBeGreaterThanOrEqual(0);
    }
    expect(recorded.payload).toEqual(output);
  },
};

/**
 * A16: reading across spaces, observed as the legacy oracle did — the CONTENT of a private space the caller is no member
 * of (`spacePosts`), not the space's face. Platform Resource Admin holds READ on the space it moves but is answered an
 * empty list (it does not see inside); that counts as refused, exactly the 027 ruling quoted in the table.
 */
const SPACE_POSTS = 'query($space: UUID!) { spacePosts(space: $space, first: 100) { edges { node { id } } } }';
const postsIn = (call: PhoenixCall): string[] =>
  (call.result.data as { spacePosts?: { edges: { node: { id: string } }[] } } | undefined)?.spacePosts?.edges.map(e => e.node.id) ?? [];

/**
 * A21: the service-profile marker is the setting `core.service_profile` on a user. It has no read field; its one visible
 * effect is that only a marked user can be granted Platform Spaces Reader.
 */
const SPACES_READER = phoenixPlatformRole('PLATFORM_SPACES_READER');
const SERVICE_PROFILE_DEFECT = {
  PLATFORM_ROLES_ADMIN: {
    half: 'positive' as const,
    note:
      'PHOENIX DEFECT: setSettings(<user>, "core", "service_profile", …) answers FORBIDDEN to a roles-admin although its ' +
      'viewer.platformPrivileges list SET_SERVICE_PROFILE — the write demands the privilege on the user node, it is ' +
      'granted on the platform (and setAttribute answers UNAVAILABLE for this setting). Every other role is refused ' +
      'too, so the refusals of this row pass without a working control. First seen 2026-12-03; still so 2026-12-08 on ' +
      'develop d455e66.',
  },
};
const serviceProfileInvocation = (marked: boolean): PhoenixInvocation => ({
  gate: 'setSettings',
  call: async (caller, fresh) => {
    const target = await targetFor(`service-profile:${marked}`, [], fresh);
    // Clearing needs a marked user; the refusals share an unmarked one (they change nothing).
    if (!marked && fresh) {
      const set = await setSetting(target.id, 'core', 'service_profile', true, TestUser.GLOBAL_ADMIN);
      if (set.error) throw new Error(`set-up: mark the target as a service profile: ${JSON.stringify(set.error)}`);
    }
    return { target, result: await setSetting(target.id, 'core', 'service_profile', marked, caller) };
  },
  verify: async ({ target }) => {
    const granted = await setPlatformRoles(target!.id, [SPACES_READER], TestUser.GLOBAL_ADMIN);
    if (marked) {
      expect(granted.error, JSON.stringify(granted.error)).toBeUndefined();
      expect(await rolesOf(target!.actor)).toEqual([SPACES_READER]);
      await setPlatformRoles(target!.id, [], TestUser.GLOBAL_ADMIN);
    } else {
      expect(granted.error?.errors.map(e => e.code)).toEqual(['VALIDATION']);
      expect(await rolesOf(target!.actor)).toEqual([]);
    }
  },
  defects: SERVICE_PROFILE_DEFECT,
});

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
  'A8.deleteSpace': deleteSpaceInvocation,
  'A8.updateCalloutPublishInfo': publishInfoInvocation,

  'A10.updatePlatformSettings': iframeInvocation('add'),
  'A10.addIframeAllowedURL': iframeInvocation('add'),
  'A10.removeIframeAllowedURL': iframeInvocation('remove'),
  'A10.addNotificationEmailToBlacklist': blacklistInvocation('add'),
  'A10.removeNotificationEmailFromBlacklist': blacklistInvocation('remove'),
  'A10.setPlatformWellKnownVirtualContributor': wellKnownInvocation,

  'A11.adminSearchIngestFromScratch': {
    gate: 'ops',
    call: async caller => ({ result: await execute(OPS, { command: 'reindex' }, caller) }),
  },
  'A11.adminUpdateContributorAvatars': refreshAvatarsInvocation,
  'A11.adminUpdateGeoLocationData': refreshGeoInvocation,
  // Refusals only: the positive is exclusive and, there, skipped (see exclusive/destructive-positives.it-spec.ts).
  'A11.adminInAppNotificationsPrune': pruneNotificationsInvocation,

  'A16.createPlatformRolesAccess': {
    gate: 'spacePosts',
    call: async caller => ({ result: await execute(SPACE_POSTS, { space: fixtures().spaceId }, caller) }),
    // The admin persona's collection callout is among what the reader is served.
    verify: async call => expect(postsIn(call)).toContain(fixtures().collectionId),
    refused: call => isDenied(call.result, 'spacePosts') || (!call.result.error && !postsIn(call).includes(fixtures().collectionId)),
  },

  'A20.organizationsInRole': organizationHoldersInvocation('support', 'Platform'),
  'A20b.organizationsInRole': organizationHoldersInvocation('feature-beta-tester', 'Feature'),

  'A21.updateUser#0': serviceProfileInvocation(true),
  'A21.updateUser#1': serviceProfileInvocation(false),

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
  // A17: the same for an actor's handle (`updateActor(handle)`, served since develop d455e66): only the actor itself
  // renames. The target is a throwaway user.
  'A17.updateActorNameID': {
    gate: 'updateActor',
    call: async (caller, fresh) => {
      const target = await targetFor('rename-actor', [], fresh);
      return {
        target,
        result: await execute(
          'mutation($id: UUID!, $handle: String) { updateActor(id: $id, handle: $handle) { id } }',
          { id: target.id, handle: `pr-renamed-${probeTag()}` },
          caller
        ),
      };
    },
    defects: {
      PLATFORM_CONTENT_FULL_ACCESS: {
        half: 'negative',
        note:
          "UNSIGNED DEVIATION: Platform Content Full Access renames another user's handle (updateActor(handle) succeeds; " +
          'an organisation likewise). 027 A17 / FR-020 lets no global role rename an entity it does not administer, and ' +
          'the change ledger has no row for it. Seen 2026-12-08 on develop d455e66.',
      },
    },
  },
  ...PHOENIX_ADMIN_INVOCATIONS,
};

/**
 * Per group: what runs, and why each capability WITHOUT a Phoenix invocation has none. Every "PHOENIX GAP" below was
 * checked against the schema (internal/adapter/graphql/schema/*.graphql) and, where a surface could be tried, by a live
 * call — seen 2026-12-08 on develop d455e66.
 */
export const GROUP_GAPS: Record<CapabilityGroupId, string> = {
  A1: 'Assign / revoke run (setPlatformRoles). PHOENIX GAP: grantCredentialToActor / revokeCredentialFromActor — there is no generic credential mutation; the nearest surface, setRoles(<platform id>, <user>, ["support"]), answers VALIDATION "invalid" to every caller, the admin persona included, so there is no gate to test. (setPlatformRole(actor, role, held), new on d455e66, is a second assignment surface with the same gate; the table has no row for it.)',
  A2: "Both user and organisation rows run (setPlatformRoles on the actor's id).",
  A3: 'PHOENIX GAP, all ten rows: no authorization-policy or licence reset mutation in the schema, and no ops command resets them either (ops serves reindex, delete-identity, refresh-avatars, refresh-geo, repair-file-references, outbox-replay and prune-notifications; any other command: VALIDATION — internal/app/ops.go, 2026-12-16 on develop efbd39c). Phoenix evaluates live grants; there are no stored policies to reset.',
  A4: 'adminUserEmailChange runs (adminChangeEmail). PHOENIX GAP: adminUserEmailChangeDriftResolve — no drift-resolve mutation or ops command.',
  A5: 'All five rows run: deleteUser (parkActor SCRUB), adminUserAccountDelete (parkActor KEPT), adminIdentityDeleteKratosIdentity (ops "delete-identity"), mcpApiKeys (User.apiKeys) and adminRevokeMcpApiKey (revokeApiKey).',
  A6: 'Both rows run (createOrganization, parkActor SCRUB); see ORG_DELETE in phoenix-invocations-admin.ts for the cells that differ.',
  A7: "Pack, hub, createTemplate, createTemplateFromSpace (createTemplate(kind SPACE, source)), updateTemplate, deleteTemplate and updateCallout (a template of kind POST) run on an organisation's library. PHOENIX GAP: createTemplateFromContentSpace — a template has no separate content space, createTemplate(source) is the one capture; updateTemplateFromSpace — updateTemplate takes no source (about, tags, settings, init only).",
  A8: 'All six rows run: deleteCallout / deleteContribution (deletePost), deleteInnovationPack / deleteInnovationHub (deleteCatalogue), deleteSpace (deleteSpace(id), served since develop 3f4861a; every cell deletes or is refused a space made for it) and updateCalloutPublishInfo (setPostPublisher(id, publishedBy, publishedAt) under UPDATE_CALLOUT_PUBLISHER). The last two were PHOENIX GAPs on 2026-12-08 (develop d455e66); written and first run 2026-12-14 on develop 3f4861a, all 28 cells with the verdict of the table.',
  A9: 'All thirteen rows run: the six space moves (moveSpace), the four transfers (transfer), convertVirtualContributorToUseKnowledgeBase (convertAgentKnowledge), moveContributionToCallout (movePost to another callout of the same space) and transferCallout (movePost to another space; answered UNAVAILABLE to everyone on 2026-12-08, served since — written and first run 2026-12-16 on develop efbd39c).',
  A10: 'All six rows run: the settings as setAttribute(platform, "core", "platform_settings") and setPlatformWellKnownVirtualContributor. PHOENIX GAP inside the group: the e-mail blacklist and the well-known mapping have no read field (their positives are verified through the audit trail, see the comments above).',
  A11: 'Four rows run through ops (internal/app/ops.go, read 2026-12-16 on develop efbd39c): adminSearchIngestFromScratch as "reindex", adminUpdateContributorAvatars as "refresh-avatars" (both halves here), adminUpdateGeoLocationData as "refresh-geo" and adminInAppNotificationsPrune as "prune-notifications" (refusals here; their platform-wide positives are exclusive). PHOENIX GAP, the other eleven rows: no ops command and no mutation for collection clean-up, assistant capabilities, memo / whiteboard migration, bodies of knowledge or Matrix housekeeping. adminRepairTemplateFiles stays a gap too: "repair-file-references" is not its replacement — it has no dry run, writes platform-wide over every file-carrying row and reports counts per carrier kind (see templates/template-file-repair/template-file-repair.it-spec.ts).',
  A12: 'Assign and revoke run on an account and on a PUBLIC space (a License Manager is answered NOT_FOUND on a space it cannot read — seen 2026-12-07, not ruled on). PHOENIX GAP: updateBaselineLicensePlanOnAccount — an account has no baseline plan; plan.graphql offers upsertPlan / deletePlan / assignPlan / revokePlan only.',
  A13: 'Create, update and delete of a plan run (upsertPlan / deletePlan). PHOENIX GAP, the three credential-rule rows: no licence-policy mutation; the nearest thing, Plan.autoAssignTo, is one more field of upsertPlan and so already behind the gate the three plan rows test.',
  A14: 'Runs as setSpaceStatus(space, demo): the legacy visibility (active / demo / archived) is the space status.',
  A15: 'Support flag and discussion moderation run. PHOENIX GAP: adminForumRemoveDiscussionCategory — forum categories are fixed seed rows; forums.graphql has no mutation at all.',
  A16: 'Runs (spacePosts of a private space). Platform Spaces Reader is the service account Phoenix seeds at boot, because the service-profile marker still cannot be written through the API (PHOENIX DEFECT, see global-setup.ts).',
  A17: 'Both rows run (updateSpace(handle), updateActor(handle)).',
  A19: 'The audit trail and the e-mail change entries of a user run (auditEntries). PHOENIX GAP: latestUserEmailChangeAuditEntry — no latest-entry field; the newest entry is the first edge of auditEntries(subject), the call userEmailChangeAuditEntries already makes.',
  A20: 'usersInRole and organizationsInRole run (actors filter). PHOENIX GAP: usersInRoles / organizationsInRoles — the filter takes one role (platformRoles: VALIDATION); actorsWithCredential / usersWithAuthorizationCredential — no credential search, the actors filter is the one holder-list surface.',
  A20b: 'usersInRole and organizationsInRole run (actors filter). PHOENIX GAP: the other four rows, as A20.',
  A21: 'Both rows run as setSettings(<user>, "core", "service_profile"). The owner cell is a PHOENIX DEFECT (the marker cannot be written by anyone, see SERVICE_PROFILE_DEFECT), so the refusals of these two rows have no working control.',
  A22: 'All five rows run (setRoles answers an error and adds nobody).',
  A23: 'All nine rows run on an organisation made for the case; see SUPPORT_ORG_PEOPLE in phoenix-invocations-admin.ts for the cells that differ.',
};

/** A refusal: an error at the call's root field with FORBIDDEN or NOT_FOUND (generic message). */
export const isDenied = (result: GraphqlResult<unknown>, gate: string): boolean =>
  !!result.error &&
  result.error.errors.some(
    e => (e.code === 'FORBIDDEN' || e.code === 'NOT_FOUND') && (!e.path || e.path[0] === gate)
  );
