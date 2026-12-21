import {
  adminChangeEmail,
  ApiKeyScope,
  apply,
  assignPlan,
  deletePost,
  createAgent,
  createInnovationHub,
  createInnovationPack,
  createOrganization,
  createPost,
  convertAgentKnowledge,
  deleteCatalogue,
  deleteIdentity,
  deletePlan,
  execute,
  findIdentityByEmail,
  invite,
  leave,
  listActors,
  mintApiKey,
  movePost,
  ParkMode,
  parkActor,
  PostKind,
  PlatformRole as Role,
  readAdminNode,
  readAuditEntries,
  readHostedOnAccount,
  readMembers,
  readOwnApiKeys,
  readPlans,
  readRequests,
  readTemplates,
  registerTestUser,
  RequestEvent,
  RequestState,
  resendInvitation,
  respondToRequest,
  revokeApiKey,
  revokePlan,
  setPlatformRoles,
  setRoles,
  setSpaceStatus,
  SpaceStatusEvent,
  testConfig,
  TestUser,
  TestUserManager,
  transfer,
  updateCatalogue,
  updateTemplate,
  upsertPlan,
  type GraphqlActor,
  type GraphqlResult,
} from '@alkemio/tests-lib';
import { expect, inject } from 'vitest';
import { buildWorld, move, newSpace, placementOf, type Shape, type World } from '../../journey/conversion/move.support';
import { createGuidelinesTemplate } from '../../templates/phoenix-templates.helpers';
import type { PhoenixFixtures } from './global-setup';
import type { PhoenixCall, PhoenixInvocation } from './phoenix-invocations';

/**
 * The administrative capabilities Phoenix serves since develop 78226a9 (organisations, packs, hubs, templates, moves,
 * transfers, plans, e-mail change, removing users, API keys, organisation community), d455e66 (identity-only delete,
 * a user's keys read by a users-admin, capture of a space into a pack, callout templates, a contribution moved between
 * callouts, a virtual contributor's knowledge conversion) and efbd39c (a callout moved to another space), re-expressed
 * against Phoenix.
 *
 * Same contract as `phoenix-invocations.ts`: `call` is ONE request as the role user; everything before it is set-up as
 * the admin persona; `verify` reads the effect back as the admin persona. A negative shares one target per capability
 * (it changes nothing); a positive gets its own.
 */

const ADMIN = TestUser.GLOBAL_ADMIN;
const uid = (p: string) => `${p}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`.toLowerCase();
const ok = <T>(res: GraphqlResult<T>, what: string): T => {
  if (res.error || !res.data) throw new Error(`set-up: ${what}: ${JSON.stringify(res.error)}`);
  return res.data;
};
const fixtures = (): PhoenixFixtures => inject('platformRoles').fixtures.A8 as PhoenixFixtures;

const shared = new Map<string, Promise<unknown>>();
/** One target per key for refusals; a fresh one for every allowed call. */
const targetFor = <T>(key: string, fresh: boolean, make: () => Promise<T>): Promise<T> => {
  if (fresh) return make();
  let made = shared.get(key) as Promise<T> | undefined;
  if (!made) {
    made = make();
    shared.set(key, made);
    made.catch(() => shared.delete(key));
  }
  return made;
};

type Target = { id: string; actor: GraphqlActor };
const asTarget = (id: string): Target => ({ id, actor: ADMIN });

const newUser = async (prefix: string) => {
  const user = await registerTestUser({ prefix });
  return { ...user, actor: { session: user.session } as GraphqlActor };
};
const adminAccount = async () => (await TestUserManager.user(ADMIN)).accountId;

const newOrganization = async () => {
  const name = uid('prorg');
  const id = ok(await createOrganization({ displayName: name, handle: name }, ADMIN), 'organization').createOrganization.node.id;
  const account = (ok(await readHostedOnAccount(id, ADMIN), 'organization account').node as any).account.id as string;
  return { id, account, name };
};
const node = async (id: string) => (await readAdminNode(id, ADMIN)).data?.node as any;
const gone = async ({ target }: PhoenixCall) => expect((await node(target!.id)) ?? null).toBeNull();

// ---------------------------------------------------------------- A2: a Feature role on an organisation
const HOLDER_ORGS = 'query($role: String!) { actors(filter: { types: ["organization"], platformRole: $role }, first: 100) { edges { node { id } } } }';
const orgHolders = async (role: string) =>
  ok(await execute<any, any>(HOLDER_ORGS as any, { role }, ADMIN), 'organization holders').actors.edges.map((e: any) => e.node.id) as string[];
const FEATURE = Role.FEATURE_BETA_TESTER;

// ---------------------------------------------------------------- A4 / A19: login e-mail change
const approver = { name: 'QA automation', role: 'QA lead', organization: 'Alkemio' };
const changedAddress = (email: string) => `changed-${uid('m')}@${email.split('@')[1]}`.toLowerCase();
const idsWithEmail = async (email: string) => (await listActors({ email }, ADMIN)).data?.actors.edges.map(e => e.node.id) ?? [];

// ---------------------------------------------------------------- A7: an organisation's pack, hub and templates
type OrgLibrary = { org: string; account: string; pack: string; hub: string };
const orgLibrary = (fresh: boolean) =>
  targetFor<OrgLibrary>('org-library', fresh, async () => {
    const org = await newOrganization();
    const pack = ok(await createInnovationPack(org.account, uid('Pack '), ADMIN), 'organization pack').createCatalogue.id;
    const sub = uid('prhub');
    const hub = ok(await createInnovationHub(org.account, { displayName: sub, subdomain: sub }, ADMIN), 'organization hub').createCatalogue.id;
    return { org: org.id, account: org.account, pack, hub };
  });
const templateIn = async (pack: string) =>
  ok(await createGuidelinesTemplate(pack, uid('Template '), ADMIN), 'template').createTemplate.node.id as string;
const templateNames = async (pack: string) => ok(await readTemplates(pack, ADMIN), 'templates').templates.map(t => t.about.displayName);
const templateIds = async (pack: string) => ok(await readTemplates(pack, ADMIN), 'templates').templates.map(t => t.id);

// ---------------------------------------------------------------- A9: moves and transfers
const spaceMove = (shape: Shape): PhoenixInvocation => ({
  gate: 'moveSpace',
  call: async (caller, fresh) => {
    const world = await targetFor<World>(`move:${shape}`, fresh, () => buildWorld(shape, { community: false, content: false }));
    return { target: { id: world.moved.id, actor: ADMIN, world } as Target, result: await move(world, {}, caller) };
  },
  verify: async ({ target }) => {
    const world = (target as unknown as { world: World }).world;
    const placed = await placementOf(world.moved.id);
    if (shape === 'promote-L1') expect(placed?.depth).toBe(0);
    else expect(placed?.parent?.id).toBe(world.destination);
  },
});

/** A receiving account with room for one more of everything (beta-tester allowances). */
const receiver = async () => {
  const user = await newUser('pr-recv');
  ok(await setPlatformRoles(user.id, [Role.FEATURE_BETA_TESTER], ADMIN), 'receiver role');
  return user;
};
const transferOf = (key: string, make: () => Promise<string>): PhoenixInvocation => ({
  gate: 'transfer',
  call: async (caller, fresh) => {
    const made = await targetFor(`transfer:${key}`, fresh, async () => ({ id: await make(), to: await receiver() }));
    return { target: { id: made.id, actor: ADMIN, to: made.to } as Target, result: await transfer(made.id, made.to.accountId, caller) };
  },
  // The receiving account lists the resource among what it hosts.
  verify: async ({ target }) => {
    const to = (target as unknown as { to: { id: string } }).to;
    const hosted = (ok(await readHostedOnAccount(to.id, ADMIN), 'receiver account').node as any).account.hosted;
    const ids = Object.values(hosted).flatMap(list => (Array.isArray(list) ? list.map((r: { id: string }) => r.id) : []));
    const host = (await node(target!.id))?.host?.id;
    expect(ids.includes(target!.id) || host === to.id, JSON.stringify({ hosted, host })).toBe(true);
  },
});

// ---------------------------------------------------------------- A12 / A13: plans
/** Plans made for a file; what is left of them is deleted after it (`cleanupAdminCreated`). */
const strayPlans = new Set<string>();
/** Callouts A9.transferCallout made for one call; deleted after the file wherever the call left them. */
const strayPosts = new Set<string>();
const newPlan = async (scope: 'SPACE' | 'ACCOUNT') => {
  const plan = ok(await upsertPlan({ name: uid('prplan'), scope: scope as any, tier: 'qa', sortOrder: 99, enabled: true }, ADMIN), 'plan').upsertPlan;
  strayPlans.add(plan.id);
  return plan;
};
const planNames = async (scope: 'SPACE' | 'ACCOUNT') => ok(await readPlans(ADMIN, scope as any), 'plans').plans;

const assignTo = (scope: 'SPACE' | 'ACCOUNT', where: () => Promise<string>): PhoenixInvocation => ({
  gate: 'assignPlan',
  call: async (caller, fresh) => {
    const made = await targetFor(`assign:${scope}`, fresh, async () => ({ plan: (await newPlan(scope)).id, target: await where() }));
    const result = await assignPlan({ plan: made.plan, target: made.target }, caller);
    return { target: asTarget((result.data as any)?.assignPlan?.id ?? made.plan), result };
  },
  // The assignment exists: the admin can take it away exactly once.
  verify: async ({ target }) => expect((await revokePlan(target!.id, ADMIN)).error).toBeUndefined(),
});
const revokeFrom = (scope: 'SPACE' | 'ACCOUNT', where: () => Promise<string>): PhoenixInvocation => ({
  gate: 'revokePlan',
  call: async (caller, fresh) => {
    const assignment = await targetFor(`revoke:${scope}`, fresh, async () => {
      const plan = await newPlan(scope);
      return ok(await assignPlan({ plan: plan.id, target: await where() }, ADMIN), 'assignment').assignPlan.id;
    });
    return { target: asTarget(assignment), result: await revokePlan(assignment, caller) };
  },
  // Gone: a second revoke finds nothing.
  verify: async ({ target }) => expect((await revokePlan(target!.id, ADMIN)).error).toBeDefined(),
});
const planSpace = async () => (await newSpace({ account: await adminAccount() }, 'PUBLIC')).id;

// ---------------------------------------------------------------- shared throwaways of the new rows (d455e66)
/** An organisation holding a Feature role, for the organisation holder list (A20b). */
export const featureRoleOrganization = (): Promise<string> =>
  targetFor('feature-role-organization', false, async () => {
    const org = await newOrganization();
    ok(await setPlatformRoles(org.id, [FEATURE], ADMIN), 'grant to organization');
    return org.id;
  });

/**
 * A virtual contributor on an organisation's account — outside the admin persona's own account, so it does not use up
 * that account's allowance (a virtual contributor cannot be deleted on Phoenix) and is "from another account" for the
 * fixture space.
 */
const outsideAgent = async () => {
  const org = await newOrganization();
  const agent = ok(await createAgent(org.account, { displayName: uid('Agent ') }, ADMIN), 'agent').createAgent.node.id as string;
  return { org: org.id, agent };
};
const sharedOutsiders = () => targetFor('outsiders', false, outsideAgent);
export const virtualContributorFor = async (key: string, fresh: boolean): Promise<string> =>
  (await targetFor(`agent:${key}`, fresh, async () => (fresh ? outsideAgent() : sharedOutsiders()))).agent;

// ---------------------------------------------------------------- A5: an identity with no user behind it
/**
 * `ops(command: "delete-identity", args: { kratosId })` (PLATFORM_USERS_ADMIN) deletes a provider identity that has NO
 * platform user; one that has a user is answered CONFLICT (remove the user with parkActor SCRUB instead). A registration
 * always creates the user, so the target is made through the provider's admin API (as the lib does for look-ups).
 */
const strayIdentities = new Set<string>();
const unboundIdentity = async () => {
  const email = `${uid('pr-identity')}@${testConfig.personaEmailDomain}`;
  const response = await fetch(`${testConfig.kratosAdminUrl}/admin/identities`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ schema_id: 'default', traits: { email, name: { first: 'QA', last: 'Identity' }, accepted_terms: true } }),
  });
  const body = (await response.json()) as { id?: string };
  if (!body.id) throw new Error(`set-up: identity for ${email} (${response.status}): ${JSON.stringify(body).slice(0, 200)}`);
  strayIdentities.add(body.id);
  return { id: body.id, email };
};

/** Removes the identities and plans a file left in place (best effort: a plan still assigned stays). */
export const cleanupAdminCreated = async (): Promise<void> => {
  for (const id of strayIdentities) await deleteIdentity(id);
  strayIdentities.clear();
  for (const id of strayPlans) await deletePlan(id, ADMIN);
  strayPlans.clear();
  for (const id of strayPosts) await deletePost(id, ADMIN);
  strayPosts.clear();
};

const OPS = 'mutation($command: String!, $args: JSON) { ops(command: $command, args: $args) { command ok auditEntryId } }';
const USER_KEYS = 'query($id: UUID!) { node(id: $id) { ... on User { id apiKeys { id } } } }';

// ---------------------------------------------------------------- A7: capture into an organisation's pack
/**
 * FC-D22 (signed): saving as a template needs UPDATE on the source and CREATE on the destination. The source is the
 * fixture space with the support flag on, where Platform Support holds admin rights — so the cell tests the destination
 * (the organisation's pack) for the two roles 027 names, and both gates for everyone else. On a source Support does not
 * administer (a public space of the admin persona) Support is answered FORBIDDEN, by that signed rule (2026-12-08).
 */
const CAPTURE = `mutation($scope: UUID!, $kind: TemplateKind!, $source: UUID!, $about: UpdateAboutInput) {
  createTemplate(scope: $scope, kind: $kind, source: $source, about: $about) { node { id } }
}`;
const capture = (scope: string, kind: 'SPACE' | 'POST', source: string, displayName: string, actor: GraphqlActor) =>
  execute<{ createTemplate: { node: { id: string } } }, Record<string, unknown>>(CAPTURE, { scope, kind, source, about: { displayName } }, actor);

// ---------------------------------------------------------------- A9: a contribution between two callouts
const POST_PARENT = 'query($id: UUID!) { post(id: $id) { id parentPost { id } } }';
const newPost = async (parent: string, label: string, collection = false) =>
  ok(
    await createPost({ parent, displayName: uid(`${label} `), publish: true, ...(collection ? { responseKind: PostKind.TEXT } : {}) }, ADMIN),
    label
  ).createPost.node.id as string;
/** Two collection callouts in one PUBLIC space of the admin persona (a Resource Admin does not see inside a private one). */
const moveBoard = () =>
  targetFor('a9-move-board', false, async () => {
    const space = await planSpace();
    return { from: await newPost(space, 'Collection from', true), to: await newPost(space, 'Collection to', true) };
  });
const AGENT_KNOWLEDGE = 'query($id: UUID!) { node(id: $id) { ... on Agent { id knowledgeKind } } }';
const SPACE_POST_IDS = 'query($space: UUID!) { spacePosts(space: $space, first: 100) { edges { node { id } } } }';

// ---------------------------------------------------------------- A9: a callout moved to another space
/**
 * The legacy `transferCallout(calloutID, targetCalloutsSetID)` is `movePost(id, { parent: <the other space> })`
 * (callout/transfer/transfer.support.ts). It was answered UNAVAILABLE to everyone on 2026-12-08 (develop d455e66);
 * served since, seen 2026-12-16 on develop efbd39c. Two PUBLIC spaces of the admin persona, shared by the cells of a
 * file (a Resource Admin does not see inside a private one); every call moves a callout made for it.
 */
const transferBoard = () => targetFor('a9-transfer-board', false, async () => ({ from: await planSpace(), to: await planSpace() }));
const postsIn = async (space: string): Promise<string[]> =>
  ok(await execute<any, any>(SPACE_POST_IDS as any, { space }, ADMIN), 'space posts').spacePosts.edges.map((e: any) => e.node.id);

// ---------------------------------------------------------------- A23: an organisation's people
const ORG_ENTRY = 'associate';
type OrgPeople = { org: string };
const peopleOrg = (key: string, fresh: boolean) => targetFor<OrgPeople>(`people:${key}`, fresh, async () => ({ org: (await newOrganization()).id }));
const rolesIn = async (org: string, subject: string) =>
  ok(await readMembers(org, ADMIN), 'organization members').members.edges.find(e => e.node.actor.id === subject)?.node.roles ?? [];
/** Without `state`: the default list, which leaves out cancelled and archived requests (server-go#204). */
const requestState = async (org: string, id: string, state?: RequestState) =>
  ok(await readRequests({ resource: org, state }, ADMIN), 'organization requests').requests.edges.find(e => e.node.id === id)?.node.state;
/** A taken-back invitation: gone from the default list, and on record as CANCELLED. */
const expectCancelled = async (org: string, id: string) => {
  expect(await requestState(org, id)).toBeUndefined();
  expect(await requestState(org, id, RequestState.Cancelled)).toBe('CANCELLED');
};
const pendingInvitation = async (org: string, input: { actors?: string[]; emails?: string[] }) => {
  const sent = ok(await invite(org, input, ADMIN), 'organization invitation').invite[0] as any;
  if (!sent?.request?.id) throw new Error(`set-up: invitation not sent: ${JSON.stringify(sent)}`);
  return sent.request.id as string;
};
const pendingApplication = async (org: string) => {
  const applicant = await newUser('pr-applicant');
  const res = ok(await apply(org, applicant.id, [], applicant.actor), 'organization application') as any;
  return { id: res.apply.request.id as string, applicant };
};
/** A user who already is an associate (invited by the admin, accepted by the user). */
const associate = async (org: string) => {
  const user = await newUser('pr-associate');
  const id = await pendingInvitation(org, { actors: [user.id] });
  ok(await respondToRequest(id, RequestEvent.ACCEPT, user.actor), 'accept organization invitation');
  return user;
};

// ---------------------------------------------------------------- Cells where Phoenix differs from the 027 role table
// First seen 2026-12-07 on develop 78226a9; every cell re-run 2026-12-08 on develop d455e66
// (PLATFORM_ROLES_RUN_DEFECT_CELLS=1) and still so. No row of the change ledger
// (specs/000-domain-model/functional-changes.md) covers any of them, so each is an UNSIGNED DEVIATION until product
// rules on it.
const SUPPORT_ORG_PEOPLE = {
  PLATFORM_SUPPORT: {
    half: 'positive' as const,
    note:
      'PHOENIX DEFECT against product ruling P2 (confirmed 2026-12-14: "everything an organisation admin can do, but ' +
      'never adding someone directly and never acting on itself"): Platform Support is answered FORBIDDEN removing an ' +
      'associate through leave (seen 2026-12-15 on develop f853c6f and again 2026-12-16 on develop 4298429; setRoles to ' +
      'no roles does work for Support). The other A23 cells run: promoting and demoting since server-go#143, deciding an ' +
      'application and taking back an invitation since server-go#248 (which closes server-go#195).',
  },
};
const CFA_DEFINES_PLANS = {
  PLATFORM_CONTENT_FULL_ACCESS: {
    half: 'negative' as const,
    note:
      'PHOENIX DEFECT: Platform Content Full Access creates, renames and deletes license plans (upsertPlan / deletePlan ' +
      'succeed). Defining plans belongs to Platform Settings Admin only (027 A13). Issue: server-go#209.',
  },
};
const ORG_DELETE = {
  PLATFORM_SUPPORT: {
    half: 'positive' as const,
    note:
      'PHOENIX DEFECT against product ruling P1 (confirmed 2026-12-14: "its admin, its owner and Platform Support"): ' +
      'Platform Support is answered FORBIDDEN deleting an organisation (parkActor SCRUB); 027 A6 names Support as the owner.',
  },
  // Content Full Access: ruling P1 did not choose it, so it has no defect cell — Phoenix refuses it, as ruled.
  PLATFORM_USERS_ADMIN: {
    half: 'negative' as const,
    note:
      'PHOENIX DEFECT against product ruling P1 (confirmed 2026-12-14; the Users Admin is not named): Platform Users ' +
      'Admin deletes an organisation (parkActor SCRUB succeeds); 027 A6 gives it user records only.',
  },
};
const CFA_READS_ORG_REQUESTS = {
  PLATFORM_CONTENT_FULL_ACCESS: {
    half: 'negative' as const,
    note:
      'UNSIGNED DEVIATION: Content Full Access reads the pending applications of an organisation (requests(resource)); ' +
      '090 FR-011 keeps that list to the organisation admins and Platform Support. Product, 2026-12-15: a defect; ' +
      'issue server-go#209.',
  },
};

export const PHOENIX_ADMIN_INVOCATIONS: Record<string, PhoenixInvocation> = {
  // ===== A2 — a Feature role on an organisation: the same setPlatformRoles, on the organisation's id.
  'A2.assignPlatformRoleToOrganization': {
    gate: 'setPlatformRoles',
    call: async (caller, fresh) => {
      const org = await targetFor('a2-assign', fresh, newOrganization);
      return { target: asTarget(org.id), result: await setPlatformRoles(org.id, [FEATURE], caller) };
    },
    verify: async ({ target }) => expect(await orgHolders(FEATURE)).toContain(target!.id),
  },
  'A2.removePlatformRoleFromOrganization': {
    gate: 'setPlatformRoles',
    call: async (caller, fresh) => {
      const org = await targetFor('a2-remove', fresh, async () => {
        const made = await newOrganization();
        ok(await setPlatformRoles(made.id, [FEATURE], ADMIN), 'grant to organization');
        return made;
      });
      return { target: asTarget(org.id), result: await setPlatformRoles(org.id, [], caller) };
    },
    verify: async ({ target }) => expect(await orgHolders(FEATURE)).not.toContain(target!.id),
  },

  // ===== A4 — login e-mail change.
  'A4.adminUserEmailChange': {
    gate: 'adminChangeEmail',
    call: async (caller, fresh) => {
      const user = await targetFor('a4-email', fresh, () => newUser('pr-email'));
      const email = changedAddress(user.email);
      const result = await adminChangeEmail({ user: user.id, email, reason: 'requested by the user', approver }, caller);
      return { target: { id: user.id, actor: user.actor, email } as Target, result };
    },
    verify: async ({ target }) => expect(await idsWithEmail((target as unknown as { email: string }).email)).toContain(target!.id),
  },

  // ===== A5 — removing a user; another user's API key.
  // deleteUser is the final removal (SCRUB); adminUserAccountDelete maps to the removal that keeps the record (KEPT).
  'A5.deleteUser': {
    gate: 'parkActor',
    call: async (caller, fresh) => {
      const user = await targetFor('a5-scrub', fresh, () => newUser('pr-delete'));
      return { target: asTarget(user.id), result: await parkActor(user.id, ParkMode.Scrub, caller) };
    },
    verify: async ({ target, result }) => {
      expect((result.data as any).parkActor).toEqual({ id: target!.id, mode: ParkMode.Scrub });
      expect((await listActors({ ids: [target!.id] } as any, ADMIN)).data?.actors.edges ?? []).toHaveLength(0);
    },
  },
  'A5.adminUserAccountDelete': {
    gate: 'parkActor',
    call: async (caller, fresh) => {
      const user = await targetFor('a5-kept', fresh, () => newUser('pr-park'));
      return { target: asTarget(user.id), result: await parkActor(user.id, ParkMode.Kept, caller) };
    },
    verify: async ({ target, result }) => expect((result.data as any).parkActor).toEqual({ id: target!.id, mode: ParkMode.Kept }),
  },
  // Identity-only delete: the provider identity is gone (a look-up by its address finds nothing).
  'A5.adminIdentityDeleteKratosIdentity': {
    gate: 'ops',
    call: async (caller, fresh) => {
      const identity = await targetFor('a5-identity', fresh, unboundIdentity);
      return {
        target: { id: identity.id, actor: ADMIN, email: identity.email } as Target,
        result: await execute(OPS, { command: 'delete-identity', args: { kratosId: identity.id } }, caller),
      };
    },
    verify: async ({ target }) => {
      expect(await findIdentityByEmail((target as unknown as { email: string }).email)).toBeUndefined();
      strayIdentities.delete(target!.id);
    },
  },
  // Another user's API keys, read on the user (`User.apiKeys`).
  'A5.mcpApiKeys': {
    gate: 'node',
    call: async caller => {
      const made = await targetFor('a5-keys-read', false, async () => {
        const owner = await newUser('pr-keys');
        const key = ok(await mintApiKey({ actor: owner.id, name: 'role probe', scopes: [ApiKeyScope.Read] }, owner.actor), 'api key');
        return { owner: owner.id, key: key.mintApiKey.key.id };
      });
      return { target: asTarget(made.key), result: await execute(USER_KEYS, { id: made.owner }, caller) };
    },
    verify: async ({ target, result }) =>
      expect((result.data as { node: { apiKeys: { id: string }[] } }).node.apiKeys.map(k => k.id)).toContain(target!.id),
  },
  'A5.adminRevokeMcpApiKey': {
    gate: 'revokeApiKey',
    call: async (caller, fresh) => {
      const made = await targetFor('a5-key', fresh, async () => {
        const owner = await newUser('pr-key');
        const key = ok(await mintApiKey({ actor: owner.id, name: 'role probe', scopes: [ApiKeyScope.Read] }, owner.actor), 'api key');
        return { owner, key: key.mintApiKey.key.id };
      });
      return { target: { id: made.key, actor: made.owner.actor }, result: await revokeApiKey(made.key, caller) };
    },
    // The owner no longer holds a usable key under that id.
    verify: async ({ target }) => {
      const keys = ok(await readOwnApiKeys(target!.actor), 'own keys').viewer.apiKeys as any[];
      const key = keys.find(k => k.id === target!.id);
      expect(key === undefined || String(key.status).toUpperCase() !== 'ACTIVE', JSON.stringify(key)).toBe(true);
    },
  },

  // ===== A6 — the organisation lifecycle.
  'A6.createOrganization': {
    gate: 'createOrganization',
    call: async caller => {
      const name = uid('prnew');
      const result = await createOrganization({ displayName: name, handle: name }, caller);
      return { target: asTarget((result.data as any)?.createOrganization?.node?.id ?? ''), result };
    },
    verify: async ({ target }) => expect((await node(target!.id))?.id).toBe(target!.id),
  },
  'A6.deleteOrganization': {
    gate: 'parkActor',
    call: async (caller, fresh) => {
      const org = await targetFor('a6-delete', fresh, newOrganization);
      return { target: asTarget(org.id), result: await parkActor(org.id, ParkMode.Scrub, caller) };
    },
    verify: gone,
    defects: ORG_DELETE,
  },

  // ===== A7 — an organisation's pack, hub and the templates inside.
  'A7.updateInnovationPack': {
    gate: 'updateCatalogue',
    call: async (caller, fresh) => {
      const lib = await orgLibrary(fresh);
      const name = uid('Renamed ');
      return {
        target: { id: lib.pack, actor: ADMIN, name } as Target,
        result: await updateCatalogue({ id: lib.pack, about: { displayName: name } } as any, caller),
      };
    },
    verify: async ({ target }) => expect((await node(target!.id)).about.displayName).toBe((target as unknown as { name: string }).name),
  },
  'A7.updateInnovationHub': {
    gate: 'updateCatalogue',
    call: async (caller, fresh) => {
      const lib = await orgLibrary(fresh);
      return { target: asTarget(lib.hub), result: await updateCatalogue({ id: lib.hub, listed: false } as any, caller) };
    },
    verify: async ({ target }) => expect((await node(target!.id)).hubListed).toBe(false),
  },
  'A7.createTemplate': {
    gate: 'createTemplate',
    call: async (caller, fresh) => {
      const lib = await orgLibrary(fresh);
      const name = uid('Role template ');
      return { target: { id: lib.pack, actor: ADMIN, name } as Target, result: await createGuidelinesTemplate(lib.pack, name, caller) };
    },
    verify: async ({ target }) => expect(await templateNames(target!.id)).toContain((target as unknown as { name: string }).name),
  },
  'A7.createTemplateFromSpace': {
    gate: 'createTemplate',
    call: async (caller, fresh) => {
      const lib = await orgLibrary(fresh);
      const result = await capture(lib.pack, 'SPACE', fixtures().flaggedSpaceId, uid('Captured space '), caller);
      return { target: { id: lib.pack, actor: ADMIN, template: result.data?.createTemplate.node.id } as Target, result };
    },
    verify: async ({ target }) => expect(await templateIds(target!.id)).toContain((target as unknown as { template: string }).template),
  },
  // The legacy row edited a CALLOUT TEMPLATE inside the pack: on Phoenix a template of kind POST, captured by the admin.
  'A7.updateCallout': {
    gate: 'updateTemplate',
    call: async (caller, fresh) => {
      const made = await targetFor('a7-callout-template', fresh, async () => {
        const lib = await orgLibrary(true);
        const template = ok(await capture(lib.pack, 'POST', fixtures().collectionId, uid('Callout template '), ADMIN), 'callout template');
        return { pack: lib.pack, template: template.createTemplate.node.id };
      });
      const name = uid('Edited callout ');
      return {
        target: { id: made.pack, actor: ADMIN, name } as Target,
        result: await updateTemplate(made.template, { about: { displayName: name } } as any, caller),
      };
    },
    verify: async ({ target }) => expect(await templateNames(target!.id)).toContain((target as unknown as { name: string }).name),
  },
  'A7.updateTemplate': {
    gate: 'updateTemplate',
    call: async (caller, fresh) => {
      const made = await targetFor('a7-update-template', fresh, async () => {
        const lib = await orgLibrary(true);
        return { pack: lib.pack, template: await templateIn(lib.pack) };
      });
      const name = uid('Edited ');
      return {
        target: { id: made.pack, actor: ADMIN, name } as Target,
        result: await updateTemplate(made.template, { about: { displayName: name } } as any, caller),
      };
    },
    verify: async ({ target }) => expect(await templateNames(target!.id)).toContain((target as unknown as { name: string }).name),
  },
  'A7.deleteTemplate': {
    gate: 'deleteTemplate',
    call: async (caller, fresh) => {
      const made = await targetFor('a7-delete-template', fresh, async () => {
        const lib = await orgLibrary(true);
        return { pack: lib.pack, template: await templateIn(lib.pack) };
      });
      return {
        target: { id: made.pack, actor: ADMIN, template: made.template } as Target,
        result: await execute('mutation($id: UUID!) { deleteTemplate(id: $id) { deletedId } }' as any, { id: made.template } as any, caller),
      };
    },
    verify: async ({ target }) => expect(await templateIds(target!.id)).not.toContain((target as unknown as { template: string }).template),
  },

  // ===== A8 — deleting a pack or a hub somebody else hosts.
  'A8.deleteInnovationPack': {
    gate: 'deleteCatalogue',
    call: async caller => {
      const pack = ok(await createInnovationPack(await adminAccount(), uid('Pack '), ADMIN), 'pack').createCatalogue.id;
      return { target: asTarget(pack), result: await deleteCatalogue(pack, caller) };
    },
    verify: gone,
  },
  'A8.deleteInnovationHub': {
    gate: 'deleteCatalogue',
    call: async caller => {
      const sub = uid('prhubdel');
      const hub = ok(await createInnovationHub(await adminAccount(), { displayName: sub, subdomain: sub }, ADMIN), 'hub').createCatalogue.id;
      return { target: asTarget(hub), result: await deleteCatalogue(hub, caller) };
    },
    verify: gone,
  },

  // ===== A9 — moving resources. One moveSpace for every level; one transfer for every resource kind.
  'A9.moveSpaceL1ToSpaceL0': spaceMove('L1-to-L0'),
  'A9.moveSpaceL1ToSpaceL2': spaceMove('L1-to-L2'),
  'A9.moveSpaceL2ToSpaceL1': spaceMove('L2-to-L1'),
  'A9.convertSpaceL1ToSpaceL0': spaceMove('promote-L1'),
  'A9.convertSpaceL2ToSpaceL1': spaceMove('up-L2'),
  'A9.convertSpaceL1ToSpaceL2': spaceMove('down-L1'),
  // A virtual contributor that draws on a space of its own account gets that space's posts as its own knowledge base.
  'A9.convertVirtualContributorToUseKnowledgeBase': {
    gate: 'convertAgentKnowledge',
    call: async (caller, fresh) => {
      const made = await targetFor('a9-convert', fresh, async () => {
        const account = await adminAccount();
        const space = (await newSpace({ account })).id;
        const post = await newPost(space, 'Knowledge');
        const agent = ok(await createAgent(account, { displayName: uid('Agent '), knowledgeSource: 'space', knowledge: space }, ADMIN), 'agent')
          .createAgent.node.id as string;
        return { agent, space, post };
      });
      return { target: { id: made.agent, actor: ADMIN, space: made.space, post: made.post } as Target, result: await convertAgentKnowledge(made.agent, caller) };
    },
    verify: async ({ target }) => {
      const { space, post } = target as unknown as { space: string; post: string };
      const agent = ok(await execute<any, any>(AGENT_KNOWLEDGE as any, { id: target!.id }, ADMIN), 'agent').node;
      expect(agent.knowledgeKind).toBe('knowledge_base');
      const left = ok(await execute<any, any>(SPACE_POST_IDS as any, { space }, ADMIN), 'space posts').spacePosts.edges.map((e: any) => e.node.id);
      expect(left).not.toContain(post);
    },
  },
  'A9.moveContributionToCallout': {
    gate: 'movePost',
    call: async caller => {
      const board = await moveBoard();
      const post = await newPost(board.from, 'Contribution');
      return { target: { id: post, actor: ADMIN, to: board.to } as Target, result: await movePost(post, { parent: board.to }, caller) };
    },
    verify: async ({ target }) => {
      const read = ok(await execute<any, any>(POST_PARENT as any, { id: target!.id }, ADMIN), 'moved post');
      expect(read.post.parentPost.id).toBe((target as unknown as { to: string }).to);
    },
  },
  'A9.transferCallout': {
    gate: 'movePost',
    call: async caller => {
      const board = await transferBoard();
      const callout = await newPost(board.from, 'Callout');
      strayPosts.add(callout);
      return {
        target: { id: callout, actor: ADMIN, from: board.from, to: board.to } as Target,
        result: await movePost(callout, { parent: board.to }, caller),
      };
    },
    // 027 A9: the callout is listed in the target space and gone from the source.
    verify: async ({ target }) => {
      const { from, to } = target as unknown as { from: string; to: string };
      expect(await postsIn(to)).toContain(target!.id);
      expect(await postsIn(from)).not.toContain(target!.id);
    },
  },
  'A9.transferInnovationPackToAccount': transferOf('pack', async () =>
    ok(await createInnovationPack(await adminAccount(), uid('Pack '), ADMIN), 'pack').createCatalogue.id
  ),
  'A9.transferInnovationHubToAccount': transferOf('hub', async () => {
    const sub = uid('prhubtr');
    return ok(await createInnovationHub(await adminAccount(), { displayName: sub, subdomain: sub }, ADMIN), 'hub').createCatalogue.id;
  }),
  'A9.transferVirtualContributorToAccount': transferOf('agent', async () =>
    ok(await createAgent(await adminAccount(), { displayName: uid('Agent ') }, ADMIN), 'agent').createAgent.node.id
  ),
  'A9.transferSpaceToAccount': transferOf('space', async () => (await newSpace({ account: await adminAccount() })).id),
  // ===== A12 — using plans.
  'A12.assignLicensePlanToAccount': assignTo('ACCOUNT', async () => (await newUser('pr-plan-acct')).accountId),
  'A12.assignLicensePlanToSpace': assignTo('SPACE', planSpace),
  'A12.revokeLicensePlanFromAccount': revokeFrom('ACCOUNT', async () => (await newUser('pr-plan-acct')).accountId),
  'A12.revokeLicensePlanFromSpace': revokeFrom('SPACE', planSpace),

  // ===== A13 — defining plans.
  'A13.createLicensePlan': {
    gate: 'upsertPlan',
    call: async caller => {
      const name = uid('prplan');
      const result = await upsertPlan({ name, scope: 'SPACE' as any, tier: 'qa', sortOrder: 99, enabled: true }, caller);
      return { target: asTarget((result.data as any)?.upsertPlan?.id ?? ''), result };
    },
    verify: async ({ target }) => {
      expect((await planNames('SPACE')).map(p => p.id)).toContain(target!.id);
      await deletePlan(target!.id, ADMIN);
    },
    defects: CFA_DEFINES_PLANS,
  },
  'A13.updateLicensePlan': {
    gate: 'upsertPlan',
    call: async (caller, fresh) => {
      const plan = await targetFor('a13-update', fresh, () => newPlan('SPACE'));
      const name = uid('prplan-renamed');
      return {
        target: { id: plan.id, actor: ADMIN, name } as Target,
        result: await upsertPlan({ id: plan.id, name, scope: plan.scope } as any, caller),
      };
    },
    verify: async ({ target }) =>
      expect((await planNames('SPACE')).find(p => p.id === target!.id)?.name).toBe((target as unknown as { name: string }).name),
    defects: CFA_DEFINES_PLANS,
  },
  'A13.deleteLicensePlan': {
    gate: 'deletePlan',
    call: async (caller, fresh) => {
      const plan = await targetFor('a13-delete', fresh, () => newPlan('SPACE'));
      return { target: asTarget(plan.id), result: await deletePlan(plan.id, caller) };
    },
    verify: async ({ target }) => expect((await planNames('SPACE')).map(p => p.id)).not.toContain(target!.id),
    defects: CFA_DEFINES_PLANS,
  },

  // ===== A14 — space visibility (active / demo / archived) is the space status.
  'A14.adminUpdateSpaceVisibility': {
    gate: 'setSpaceStatus',
    call: async (caller, fresh) => {
      const space = await targetFor('a14-status', fresh, planSpace);
      return { target: asTarget(space), result: await setSpaceStatus(space, SpaceStatusEvent.Demo, caller) };
    },
    verify: async ({ target }) => expect(String((await placementOf(target!.id))?.status).toLowerCase()).toBe('demo'),
  },

  // ===== A19 — the e-mail change of a user is in the audit trail.
  'A19.userEmailChangeAuditEntries': {
    gate: 'auditEntries',
    call: async caller => {
      const user = await targetFor('a19-email', false, async () => {
        const made = await newUser('pr-audit-email');
        ok(await adminChangeEmail({ user: made.id, email: changedAddress(made.email), reason: 'audit probe', approver }, ADMIN), 'e-mail change');
        return made;
      });
      return { target: asTarget(user.id), result: await readAuditEntries({ subject: user.id }, caller) };
    },
    verify: async ({ result }) => expect((result.data as any).auditEntries.edges.length).toBeGreaterThan(0),
  },

  // ===== A22 — nobody adds a person to a space or an organisation without their consent.
  // Phoenix answers VALIDATION for the direct add; the refusal that counts is: an error, and the person is not in.
  'A22.assignRoleToUser': {
    gate: 'setRoles',
    call: async caller => {
      const user = await targetFor('a22-space-user', false, () => newUser('pr-direct'));
      return { target: asTarget(user.id), result: await setRoles(fixtures().spaceId, user.id, ['member'], caller) };
    },
    refused: call => !!call.result.error,
  },
  // A virtual contributor of another account and an organisation not in the space: refused at the gate for every role.
  'A22.assignRoleToVirtualContributor': {
    gate: 'setRoles',
    call: async caller => {
      const { agent } = await sharedOutsiders();
      return { target: asTarget(agent), result: await setRoles(fixtures().spaceId, agent, ['member'], caller) };
    },
  },
  'A22.assignRoleToOrganization': {
    gate: 'setRoles',
    call: async caller => {
      const { org } = await sharedOutsiders();
      return { target: asTarget(org), result: await setRoles(fixtures().spaceId, org, ['member'], caller) };
    },
  },
  'A22.assignRoleToUser#org-entry': {
    gate: 'setRoles',
    call: async (caller, fresh) => {
      const { org } = await peopleOrg('a22', fresh);
      const user = await targetFor('a22-org-user', false, () => newUser('pr-direct'));
      return { target: asTarget(user.id), result: await setRoles(org, user.id, [ORG_ENTRY], caller) };
    },
    refused: call => !!call.result.error,
  },
  'A22.assignRoleToUser#org-elevated': {
    gate: 'setRoles',
    call: async (caller, fresh) => {
      const { org } = await peopleOrg('a22', fresh);
      const user = await targetFor('a22-org-user', false, () => newUser('pr-direct'));
      return { target: asTarget(user.id), result: await setRoles(org, user.id, [ORG_ENTRY, 'admin'], caller) };
    },
    refused: call => !!call.result.error,
  },

  // ===== A23 — an organisation's people, by consent.
  'A23.inviteForEntryRoleOnRoleSet': {
    gate: 'invite',
    call: async (caller, fresh) => {
      const { org } = await peopleOrg('a23-invite', fresh);
      const user = await newUser('pr-invitee');
      const result = await invite(org, { actors: [user.id] }, caller);
      return { target: { id: org, actor: ADMIN, request: (result.data as any)?.invite?.[0]?.request?.id } as Target, result };
    },
    verify: async ({ target }) => expect(await requestState(target!.id, (target as unknown as { request: string }).request)).toBe('INVITED'),
  },
  'A23.resendPlatformInvitation': {
    gate: 'resendInvitation',
    call: async (caller, fresh) => {
      const made = await targetFor('a23-resend', fresh, async () => {
        const { org } = await peopleOrg('a23-resend', true);
        return { org, request: await pendingInvitation(org, { emails: [`${uid('pr-resend')}@alkem.io`] }) };
      });
      const result = await resendInvitation(made.request, caller);
      return { target: asTarget(made.request), result };
    },
    verify: async ({ target, result }) => expect((result.data as any).resendInvitation.id).toBe(target!.id),
  },
  'A23.assignRoleToUser': {
    gate: 'setRoles',
    call: async (caller, fresh) => {
      const made = await targetFor('a23-promote', fresh, async () => {
        const { org } = await peopleOrg('a23-promote', true);
        return { org, user: await associate(org) };
      });
      return {
        target: { id: made.org, actor: ADMIN, user: made.user.id } as Target,
        result: await setRoles(made.org, made.user.id, [ORG_ENTRY, 'admin'], caller),
      };
    },
    verify: async ({ target }) => expect(await rolesIn(target!.id, (target as unknown as { user: string }).user)).toContain('admin'),
  },
  'A23.removeRoleFromUser': {
    gate: 'leave',
    call: async (caller, fresh) => {
      const made = await targetFor('a23-remove', fresh, async () => {
        const { org } = await peopleOrg('a23-remove', true);
        return { org, user: await associate(org) };
      });
      return { target: { id: made.org, actor: ADMIN, user: made.user.id } as Target, result: await leave(made.org, caller, made.user.id) };
    },
    verify: async ({ target }) => expect(await rolesIn(target!.id, (target as unknown as { user: string }).user)).toEqual([]),
    defects: SUPPORT_ORG_PEOPLE,
  },
  'A23.eventOnApplication': {
    gate: 'respondToRequest',
    call: async (caller, fresh) => {
      const made = await targetFor('a23-approve', fresh, async () => {
        const { org } = await peopleOrg('a23-approve', true);
        return { org, ...(await pendingApplication(org)) };
      });
      return {
        target: { id: made.org, actor: ADMIN, user: made.applicant.id } as Target,
        result: await respondToRequest(made.id, RequestEvent.APPROVE, caller),
      };
    },
    verify: async ({ target }) => expect(await rolesIn(target!.id, (target as unknown as { user: string }).user)).toContain(ORG_ENTRY),
  },
  'A23.eventOnApplication#reject': {
    gate: 'respondToRequest',
    call: async (caller, fresh) => {
      const made = await targetFor('a23-reject', fresh, async () => {
        const { org } = await peopleOrg('a23-reject', true);
        return { org, ...(await pendingApplication(org)) };
      });
      return {
        target: { id: made.org, actor: ADMIN, request: made.id } as Target,
        result: await respondToRequest(made.id, RequestEvent.REJECT, caller),
      };
    },
    verify: async ({ target }) => expect(await requestState(target!.id, (target as unknown as { request: string }).request)).toBe('REJECTED'),
  },
  // Taking back a pending invitation of a user / of an e-mail address is the CANCEL event on the request.
  'A23.deleteInvitation': {
    gate: 'respondToRequest',
    call: async (caller, fresh) => {
      const made = await targetFor('a23-cancel-user', fresh, async () => {
        const { org } = await peopleOrg('a23-cancel-user', true);
        return { org, request: await pendingInvitation(org, { actors: [(await newUser('pr-invitee')).id] }) };
      });
      return {
        target: { id: made.org, actor: ADMIN, request: made.request } as Target,
        result: await respondToRequest(made.request, RequestEvent.CANCEL, caller),
      };
    },
    verify: async ({ target }) => expectCancelled(target!.id, (target as unknown as { request: string }).request),
  },
  'A23.deletePlatformInvitation': {
    gate: 'respondToRequest',
    call: async (caller, fresh) => {
      const made = await targetFor('a23-cancel-mail', fresh, async () => {
        const { org } = await peopleOrg('a23-cancel-mail', true);
        return { org, request: await pendingInvitation(org, { emails: [`${uid('pr-cancel')}@alkem.io`] }) };
      });
      return {
        target: { id: made.org, actor: ADMIN, request: made.request } as Target,
        result: await respondToRequest(made.request, RequestEvent.CANCEL, caller),
      };
    },
    verify: async ({ target }) => expectCancelled(target!.id, (target as unknown as { request: string }).request),
  },
  'A23.applications': {
    gate: 'requests',
    call: async caller => {
      const made = await targetFor('a23-applications', false, async () => {
        const { org } = await peopleOrg('a23-applications', true);
        return { org, ...(await pendingApplication(org)) };
      });
      return { target: { id: made.id, actor: ADMIN }, result: await readRequests({ resource: made.org }, caller) };
    },
    verify: async ({ target, result }) =>
      expect((result.data as any).requests.edges.map((e: any) => e.node.id)).toContain(target!.id),
    // A role without the right is answered an error or a list without the application.
    refused: call =>
      !!call.result.error || !((call.result.data as any)?.requests?.edges ?? []).some((e: any) => e.node.id === call.target!.id),
    defects: CFA_READS_ORG_REQUESTS,
  },
};
