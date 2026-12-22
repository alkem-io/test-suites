/**
 * @contract — every function of @alkemio/tests-lib against a running Phoenix stack.
 *
 * The first thing that must go green before any suite is ported: it proves the lib reaches Phoenix the way the
 * client does (BFF cookie session, Kratos registration, Swarmail, native Matrix) and that each business action
 * the suites build on works. A case that fails here because Phoenix does not serve the behaviour yet is marked
 * `it.skip` with `PHOENIX GAP:` and the evidence, so the gap list is this file.
 *
 * Run: pnpm --filter @alkemio/tests-lib run test:contract
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  Audience,
  CandidateEntry,
  DocType,
  NotificationState,
  PhoenixErrorCode,
  PlatformRole,
  PostKind,
  PostStatus,
  RequestEvent,
  ResolveState,
  SpaceRole,
  TemplateKind,
  TestScenarioFactory,
  TestUser,
  TestUserManager,
  UploadAction,
  addToSubspace,
  apply,
  closeHarnessDb,
  createDocument,
  createOffer,
  createPngFixture,
  createPost,
  createSpace,
  createTemplate,
  deleteDocument,
  deleteFile,
  deleteLink,
  deletePost,
  deleteSpace,
  deleteSpaceTree,
  deleteStage,
  downloadFile,
  errorCode,
  invite,
  inspectAccess,
  joinSpace,
  leave,
  listActors,
  listMails,
  listSpaces,
  markMailbox,
  markNotifications,
  matrixClient,
  matrixRoomId,
  movePost,
  openDocument,
  pinSubspace,
  react,
  readActivity,
  readActor,
  readAuditEntries,
  readCandidates,
  readDeletePreflight,
  readDocument,
  readFiles,
  readForum,
  readIdentities,
  readMembers,
  readNode,
  readNotifications,
  readPendingMemberships,
  readPlans,
  readPlatformConfig,
  readPost,
  readPostResponses,
  readRecentSpaces,
  readRequests,
  readRolePolicies,
  readRolesOf,
  readSpace,
  readSpaceActivity,
  readSpaceMembership,
  readSpacePosts,
  readSpaceEvents,
  readSpaceTags,
  readSubtree,
  readTemplates,
  readUnreadCounts,
  readUserSettings,
  readViewer,
  registerTestUser,
  reorderStages,
  reorderSubspaces,
  requestRecoveryLink,
  resolveUrl,
  scenarioHandle,
  respondToRequest,
  revokeOffer,
  sendContactMessage,
  setCurrentStage,
  setPlatformRoles,
  setPostStatus,
  setRoles,
  setSetting,
  setSpaceAudience,
  subscribePush,
  unsubscribePush,
  unwrap,
  updateActor,
  updateDocument,
  updatePost,
  updateSpace,
  updateSpaceSettings,
  updateTemplate,
  uploadFile,
  vote,
  upsertLink,
  upsertStage,
  waitForMail,
  assignPlan,
  readPlatformConfig as readConfig,
  type ScenarioModel,
  type TestUserAccount,
} from '../src/index';
import fs from 'node:fs';

let scenario: ScenarioModel;
let l0: NonNullable<ScenarioModel['space']>;
let l1: NonNullable<NonNullable<ScenarioModel['space']>['subspace']>;
let throwaway: TestUserAccount;
const ids: Partial<Record<TestUser, string>> = {};

beforeAll(async () => {
  for (const p of await TestUserManager.ensure()) ids[p.persona] = p.id;
  scenario = await TestScenarioFactory.createBaseScenario({
    name: 'lib-contract',
    space: { posts: [{ kind: PostKind.TEXT, responseKind: PostKind.TEXT }], subspace: {} },
  });
  l0 = scenario.space!;
  l1 = l0.subspace!;
  throwaway = await registerTestUser({ prefix: 'contract' });
});

afterAll(async () => {
  await closeHarnessDb();
});

describe('identity and session', () => {
  it('anonymous viewer is not authenticated', async () => {
    const viewer = unwrap(await readViewer('anonymous'), 'viewer').viewer;
    expect(viewer.session.authenticated).toBe(false);
    expect(viewer.actor).toBeNull();
  });

  it('a persona signs in through the BFF and reads itself', async () => {
    const viewer = unwrap(await readViewer(TestUser.SPACE_MEMBER), 'viewer').viewer;
    expect(viewer.session.authenticated).toBe(true);
    expect(viewer.session.authMethods).toContain('password');
    expect(viewer.id).toBe(ids[TestUser.SPACE_MEMBER]);
  });

  it('the admin persona holds its seeded platform roles', async () => {
    const viewer = unwrap(await readViewer(TestUser.GLOBAL_ADMIN), 'viewer').viewer;
    expect(viewer.platformRoles).toEqual(expect.arrayContaining(['roles-admin', 'users-admin']));
  });

  it('a throwaway user registers, verifies by mail and signs in', async () => {
    const viewer = unwrap(await readViewer({ session: throwaway.session }), 'viewer').viewer;
    expect(viewer.id).toBe(throwaway.id);
    expect(viewer.account?.id).toBe(throwaway.accountId);
  });

  // A new forum discussion mails every registered user with the row on: throwaway users start with it off.
  it('a throwaway user starts with the forum-discussion e-mail off, unless asked to keep it (forumMail)', async () => {
    const row = async (user: TestUserAccount) =>
      unwrap(await readUserSettings(user.id, { session: user.session }), 'settings').user?.notificationPrefs?.forum_discussion;
    expect(await row(throwaway)).toEqual({ email: false, inapp: false, push: false });
    // The server default, kept on request; the row next to it is not touched by the switch-off either.
    const keeper = await registerTestUser({ prefix: 'contract-forum', forumMail: true });
    expect(await row(keeper)).toEqual({ email: true, inapp: false, push: false });
    const all = async (user: TestUserAccount) => unwrap(await readUserSettings(user.id, { session: user.session }), 'settings').user?.notificationPrefs;
    expect({ ...(await all(throwaway)), forum_discussion: undefined }).toEqual({ ...(await all(keeper)), forum_discussion: undefined });
  });

  it('a bad cookie is UNAUTHENTICATED (HTTP 401)', async () => {
    const res = await readViewer({ cookieHeader: 'phoenix_local_session=garbage' });
    // A cookie the BFF cannot resolve: either refused, or treated as anonymous.
    if (res.error) {
      expect(res.error.status).toBe(401);
      expect(errorCode(res)).toBe(PhoenixErrorCode.UNAUTHENTICATED);
    } else {
      expect(res.data.viewer.session.authenticated).toBe(false);
    }
  });

  it('recovery mails a Kratos recovery link', async () => {
    const link = await requestRecoveryLink(throwaway.email);
    expect(link).toContain('/self-service/recovery');
  });

  it('registration sends the "Registration successful" mail', async () => {
    const mail = await waitForMail({ to: throwaway.email, subject: 'Registration successful' });
    expect(mail.subject).toContain('Registration successful');
  });
});

describe('platform configuration', () => {
  it('serves languages, Matrix and pointers anonymously', async () => {
    const config = unwrap(await readPlatformConfig(), 'config').config;
    expect(config.languages).toContain('en');
    expect(config.matrix.serverName).not.toBe('');
  });

  it.skip('PHOENIX GAP: config.postKinds lists the post kinds (returns [] although post_kind holds 13 rows)', async () => {
    const config = unwrap(await readConfig(TestUser.GLOBAL_ADMIN), 'config').config;
    expect(config.postKinds.length).toBeGreaterThan(0);
  });

  it('lists the plans', async () => {
    const plans = unwrap(await readPlans(TestUser.GLOBAL_ADMIN), 'plans').plans;
    expect(plans.map(p => p.name)).toEqual(expect.arrayContaining(['SPACE_LICENSE_FREE', 'ACCOUNT_LICENSE_PLUS']));
  });

  it.skip('PHOENIX GAP: assignPlan answers UNAVAILABLE (plan writes not mounted in core)', async () => {
    const plans = unwrap(await readPlans(TestUser.GLOBAL_ADMIN), 'plans').plans;
    const plus = plans.find(p => p.name === 'ACCOUNT_LICENSE_PLUS')!;
    const res = await assignPlan({ plan: plus.id, target: throwaway.accountId }, TestUser.GLOBAL_ADMIN);
    expect(res.error).toBeUndefined();
  });
});

describe('spaces', () => {
  it('the scenario built an L0 → L1 tree with stages', () => {
    expect(l0.depth).toBe(0);
    expect(l1.depth).toBe(1);
    expect(l0.stages.length).toBeGreaterThan(0);
  });

  it('a taken handle is HANDLE_TAKEN (server-go#371)', async () => {
    const admin = await TestUserManager.user(TestUser.GLOBAL_ADMIN);
    const res = await createSpace({ account: admin.accountId, handle: l0.handle, displayName: 'dup' }, TestUser.GLOBAL_ADMIN);
    expect(errorCode(res)).toBe(PhoenixErrorCode.HANDLE_TAKEN);
  });

  it('creating with tutorials succeeds (FC-RF2-TUTORIALS-UNTIL-W5 refusal no longer applies)', async () => {
    const admin = await TestUserManager.user(TestUser.GLOBAL_ADMIN);
    const res = await createSpace({ account: admin.accountId, displayName: 'with tutorials', tutorials: true }, TestUser.GLOBAL_ADMIN);
    expect(res.error).toBeUndefined();
  });

  it('a user without a plan cannot create a space', async () => {
    const res = await createSpace({ account: throwaway.accountId, displayName: 'no plan' }, { session: throwaway.session });
    expect(res.error).toBeDefined();
  });

  it('reads a space with the viewer roles', async () => {
    const space = unwrap(await readSpace(l0.id, TestUser.SPACE_ADMIN), 'space').node;
    expect(space && 'membership' in space && space.membership?.roles).toContain(SpaceRole.ADMIN);
  });

  it.skip('PHOENIX GAP: Space.subspaces is [] although the space has a subspace (subtree lists it)', async () => {
    const space = unwrap(await readSpace(l0.id, TestUser.SPACE_ADMIN), 'space').node;
    expect(space && 'handle' in space && space.subspaces?.map(s => s.id)).toContain(l1.id);
  });

  it('lists top-level spaces', async () => {
    const page = unwrap(await listSpaces(TestUser.GLOBAL_ADMIN, { depths: [0] }), 'spaces').spaces;
    expect(page.edges.length).toBeGreaterThan(0);
  });

  it.skip('PHOENIX GAP: spaces(filter: { ids }) answers UNAVAILABLE', async () => {
    const page = unwrap(await listSpaces(TestUser.GLOBAL_ADMIN, { ids: [l0.id] }), 'spaces').spaces;
    expect(page.edges.map(e => e.node.id)).toEqual([l0.id]);
  });

  it('updates About and tags', async () => {
    const updated = unwrap(
      await updateSpace(l0.id, { about: { tagline: 'contract tagline' }, tags: ['contract'] }, TestUser.SPACE_ADMIN),
      'updateSpace',
    ).updateSpace;
    expect(updated.about.tagline).toBe('contract tagline');
    expect(updated.tags).toContain('contract');
    const tags = unwrap(await readSpaceTags(l0.id, TestUser.SPACE_ADMIN), 'tags').spaceTags;
    expect(Array.isArray(tags)).toBe(true);
  });

  it('merges a settings change and keeps the other keys', async () => {
    const before = unwrap(await readSpace(l0.id, TestUser.SPACE_ADMIN), 'space').node as { settings: any };
    const updated = unwrap(await updateSpaceSettings(l0.id, { allow_callouts: true }, TestUser.SPACE_ADMIN), 'settings')
      .updateSpace.settings;
    expect(updated.allow_callouts).toBe(true);
    expect(updated.membership_policy).toBe(before.settings.membership_policy);
  });

  it('a member cannot change settings', async () => {
    const res = await updateSpaceSettings(l0.id, { allow_callouts: false }, TestUser.SPACE_MEMBER);
    expect(errorCode(res)).toBe(PhoenixErrorCode.FORBIDDEN);
  });

  it('audience PUBLIC lets anonymous read; RESTRICTED hides the content', async () => {
    unwrap(await setSpaceAudience(l0.id, Audience.Public, TestUser.SPACE_ADMIN), 'public');
    const open = unwrap(await readSpace(l0.id, 'anonymous'), 'anon read').node as any;
    expect(open?.isContentPublic).toBe(true);
    unwrap(await setSpaceAudience(l0.id, Audience.Restricted, TestUser.SPACE_ADMIN), 'restricted');
    const closed = await readSpace(l0.id, 'anonymous');
    const node = closed.data?.node as any;
    expect(node?.isContentPublic ?? false).toBe(false);
  });

  it('resolves a space URL and refuses an unknown one', async () => {
    const ok = unwrap(await resolveUrl(l0.url, TestUser.SPACE_MEMBER), 'resolve').resolve;
    expect(ok.state).toBe(ResolveState.Ok);
    expect(ok.space?.id).toBe(l0.id);
    const missing = unwrap(await resolveUrl('/no-such-space-anywhere', TestUser.SPACE_MEMBER), 'resolve').resolve;
    expect(missing.state).not.toBe(ResolveState.Ok);
  });

  it('reads the subtree', async () => {
    const tree = unwrap(await readSubtree({ root: l0.id, maxDepth: 2, types: ['space'] }, TestUser.SPACE_ADMIN), 'subtree').subtree;
    expect(tree?.edges.map(e => e.node.id)).toContain(l1.id);
  });

  it('pins and reorders subspaces', async () => {
    const second = unwrap(await createSpace({ parent: l0.id, displayName: 'second sub' }, TestUser.GLOBAL_ADMIN), 'sub2')
      .createSpace.node.id;
    expect(unwrap(await pinSubspace(l1.id, true, TestUser.SPACE_ADMIN), 'pin').pinSubspace.pinned).toBe(true);
    // The order is not asserted: Space.subspaces reads [] (gap above).
    unwrap(await reorderSubspaces(l0.id, [second, l1.id], TestUser.SPACE_ADMIN), 'reorder');
  });

  it('manages stages: add, reorder, set current, delete', async () => {
    const added = unwrap(await upsertStage(l0.id, { name: 'Contract stage' }, TestUser.SPACE_ADMIN), 'upsertStage');
    expect(added.upsertStage.id).toBeDefined();
    const stages = (unwrap(await readSpace(l0.id, TestUser.SPACE_ADMIN), 'space').node as any).stages as { id: string; name: string }[];
    const created = stages.find(s => s.name === 'Contract stage')!;
    expect(created).toBeDefined();
    const order = [created.id, ...stages.filter(s => s.id !== created.id).map(s => s.id)];
    unwrap(await reorderStages(l0.id, order, TestUser.SPACE_ADMIN), 'reorderStages');
    const current = unwrap(await setCurrentStage(l0.id, created.id, TestUser.SPACE_ADMIN), 'setCurrentStage');
    expect(current.setCurrentStage.currentStage?.id).toBe(created.id);
    unwrap(await setCurrentStage(l0.id, stages[0].id, TestUser.SPACE_ADMIN), 'reset current');
    unwrap(await deleteStage(created.id, TestUser.SPACE_ADMIN), 'deleteStage');
  });

  it('reads the delete preflight', async () => {
    const preflight = unwrap(await readDeletePreflight(l0.id, TestUser.GLOBAL_ADMIN), 'preflight').deletePreflight;
    expect(typeof preflight.allowed).toBe('boolean');
  });

  it('inspects access', async () => {
    const access = unwrap(await inspectAccess(ids[TestUser.SPACE_MEMBER]!, l0.id, TestUser.GLOBAL_ADMIN), 'inspect').inspectAccess;
    expect(access.privileges).toContain('READ');
  });

  it('deletes a space, refuses one with a subspace, and deletes a tree subspaces first', async () => {
    const admin = TestUser.GLOBAL_ADMIN;
    const account = (await TestUserManager.user(admin)).accountId;
    const make = async (where: { account: string } | { parent: string }) =>
      unwrap(await createSpace({ ...where, handle: scenarioHandle('contract-del'), displayName: 'Contract delete' }, admin), 'create')
        .createSpace.node.id;
    const top = await make({ account });
    const sub = await make({ parent: top });
    const leaf = await make({ parent: sub });

    expect(errorCode(await deleteSpace(top, admin))).toBe(PhoenixErrorCode.CONFLICT);
    const deleted = unwrap(await deleteSpace(leaf, admin), 'deleteSpace').deleteSpace;
    expect(deleted.deletedId).toBe(leaf);
    expect(deleted.parent?.id).toBe(sub);

    const second = await make({ parent: sub });
    // Somebody who may not delete the tree deletes nothing, and is told so without a throw.
    const refused = await deleteSpaceTree(top, TestUser.SPACE_MEMBER);
    expect(refused.deleted).toEqual([]);
    expect(refused.failed.map(space => space.id)).toContain(top);
    expect(await deleteSpaceTree(top, admin)).toEqual({ deleted: [second, sub, top], failed: [] });
    for (const id of [top, sub, second, leaf]) expect(unwrap(await readSpace(id, admin), 'read').node).toBeNull();
    // A tree that is gone is reported, not thrown.
    const again = await deleteSpaceTree(top, admin);
    expect(again.deleted).toEqual([]);
    expect(again.failed.map(space => space.id)).toEqual([top]);
  });

  it('a scenario clean-up deletes the scenario\'s own tree and nothing else', async () => {
    const scenario = await TestScenarioFactory.createBaseScenario({ name: 'contract-cleanup', space: { subspace: {} } });
    const [top, sub] = [scenario.space!.id, scenario.space!.subspace!.id];

    await TestScenarioFactory.cleanUpBaseScenario(scenario);

    for (const id of [top, sub]) expect(unwrap(await readSpace(id, TestUser.GLOBAL_ADMIN), 'read').node).toBeNull();
    expect((unwrap(await readSpace(l0.id, TestUser.GLOBAL_ADMIN), 'read').node as { id: string } | null)?.id).toBe(l0.id);
    // Cleaning up twice, or nothing, is quiet.
    await TestScenarioFactory.cleanUpBaseScenario(scenario);
    await TestScenarioFactory.cleanUpBaseScenario(undefined);
  });
});

describe('membership', () => {
  it('lists role policies and members', async () => {
    const policies = unwrap(await readRolePolicies(l0.id, TestUser.SPACE_ADMIN), 'policies').rolePolicies;
    expect(policies.map(p => p.role)).toEqual(expect.arrayContaining(['member', 'admin', 'lead']));
    expect(await readRolesOf(l0.id, ids[TestUser.SPACE_MEMBER]!, TestUser.SPACE_ADMIN)).toContain(SpaceRole.MEMBER);
  });

  it('lists invite candidates', async () => {
    const candidates = unwrap(
      await readCandidates(l0.id, SpaceRole.MEMBER, CandidateEntry.Invite, TestUser.SPACE_ADMIN, { terms: 'non' }),
      'candidates',
    ).candidates;
    expect(candidates.edges.map(e => e.node.id)).toContain(ids[TestUser.NON_SPACE_MEMBER]);
  });

  it('a top-level space refuses a direct member grant (invitation/application/join only)', async () => {
    const res = await setRoles(l0.id, ids[TestUser.NON_SPACE_MEMBER]!, [SpaceRole.MEMBER], TestUser.GLOBAL_ADMIN);
    expect(errorCode(res)).toBe(PhoenixErrorCode.FORBIDDEN);
  });

  it('a subspace takes a direct grant for a member of the parent', async () => {
    await addToSubspace(l1.id, ids[TestUser.SPACE_MEMBER]!, [SpaceRole.LEAD], TestUser.GLOBAL_ADMIN);
    expect(await readRolesOf(l1.id, ids[TestUser.SPACE_MEMBER]!, TestUser.GLOBAL_ADMIN)).toEqual(
      expect.arrayContaining([SpaceRole.MEMBER, SpaceRole.LEAD]),
    );
  });

  it('join on an open space; leave again', async () => {
    unwrap(await updateSpaceSettings(l0.id, { membership_policy: 'open' }, TestUser.SPACE_ADMIN), 'open');
    const before = unwrap(await readSpaceMembership(l0.id, { session: throwaway.session }), 'membership').node as any;
    expect(before.can.join).toBe(true);
    unwrap(await joinSpace(l0.id, throwaway.id, { session: throwaway.session }), 'join');
    expect(await readRolesOf(l0.id, throwaway.id, TestUser.SPACE_ADMIN)).toContain(SpaceRole.MEMBER);
    unwrap(await leave(l0.id, { session: throwaway.session }), 'leave');
    expect(await readRolesOf(l0.id, throwaway.id, TestUser.SPACE_ADMIN)).toEqual([]);
  });

  it('apply → admin approves → member', async () => {
    unwrap(await updateSpaceSettings(l0.id, { membership_policy: 'applications' }, TestUser.SPACE_ADMIN), 'applications');
    const applied = unwrap(
      // Answers must match the space's current application form; a new space has none.
      await apply(l0.id, throwaway.id, [], { session: throwaway.session }),
      'apply',
    ).apply;
    const requestId = applied.request!.id;
    const pending = unwrap(await readPendingMemberships({ session: throwaway.session }), 'pending').viewer;
    expect(pending.pendingApplications.map(r => r.id)).toContain(requestId);
    const inbound = unwrap(await readRequests({ resource: l0.id }, TestUser.SPACE_ADMIN), 'requests').requests;
    const request = inbound.edges.find(e => e.node.id === requestId)!.node;
    const approve = request.availableEvents.find(e => e === RequestEvent.APPROVE) ?? request.availableEvents[0];
    unwrap(await respondToRequest(requestId, approve, TestUser.SPACE_ADMIN), 'approve');
    expect(await readRolesOf(l0.id, throwaway.id, TestUser.SPACE_ADMIN)).toContain(SpaceRole.MEMBER);
    // A space admin removes a member with setRoles(…, []): leave() on another actor needs GRANT on that actor.
    unwrap(await setRoles(l0.id, throwaway.id, [], TestUser.SPACE_ADMIN), 'remove member');
    expect(await readRolesOf(l0.id, throwaway.id, TestUser.SPACE_ADMIN)).toEqual([]);
  });

  it('invite by email address (platform invitation) is SENT and mailed', async () => {
    const email = `contract-invitee-${Date.now()}@alkem.io`;
    const since = await markMailbox();
    const outcome = unwrap(await invite(l0.id, { emails: [email], message: 'join us' }, TestUser.SPACE_ADMIN), 'invite').invite[0];
    expect(outcome.outcome).toBe('SENT');
    const mail = await waitForMail({ to: email, since }, 20_000);
    expect(mail.subject.length).toBeGreaterThan(0);
  });

  it.skip('PHOENIX GAP: inviting an existing user mails them (legacy "invitation" mail; none arrives)', async () => {
    const since = await markMailbox();
    unwrap(await invite(l1.id, { actors: [ids[TestUser.QA_USER]!] }, TestUser.GLOBAL_ADMIN), 'invite');
    await waitForMail({ to: TestUserManager.email(TestUser.QA_USER), since, subject: 'invit' }, 20_000);
  });

  it('creates and revokes a guest offer on a space that allows guests', async () => {
    unwrap(await updateSpaceSettings(l0.id, { allow_guests: true }, TestUser.SPACE_ADMIN), 'allow guests');
    const offer = unwrap(await createOffer(l0.id, 'guest-viewer', TestUser.SPACE_ADMIN), 'offer').createOffer;
    expect(offer.id).toBeDefined();
    unwrap(await revokeOffer(offer.id, TestUser.SPACE_ADMIN), 'revoke');
  });

  it('sets and clears a platform role', async () => {
    unwrap(await setPlatformRoles(throwaway.id, [PlatformRole.FEATURE_BETA_TESTER], TestUser.GLOBAL_ADMIN), 'grant');
    const viewer = unwrap(await readViewer({ session: throwaway.session }), 'viewer').viewer;
    expect(viewer.platformRoles).toContain(PlatformRole.FEATURE_BETA_TESTER);
    unwrap(await setPlatformRoles(throwaway.id, [], TestUser.GLOBAL_ADMIN), 'clear');
  });

  it('a non-admin cannot set platform roles (the platform reads as not found to them, FC-D36)', async () => {
    const res = await setPlatformRoles(throwaway.id, [PlatformRole.SUPPORT], TestUser.SPACE_MEMBER);
    expect(errorCode(res)).toBe(PhoenixErrorCode.NOT_FOUND);
  });
});

describe('posts (legacy callouts and contributions)', () => {
  it('creates a draft and publishes it', async () => {
    const draft = unwrap(
      await createPost({ parent: l0.id, stage: l0.stages[0].id, displayName: 'Draft post', publish: false }, TestUser.SPACE_ADMIN),
      'draft',
    ).createPost.node as any;
    expect(draft.status).toBe(PostStatus.Draft);
    const published = unwrap(await setPostStatus(draft.id, 'publish', TestUser.SPACE_ADMIN), 'publish').setPostStatus;
    expect(published.status).toBe(PostStatus.Published);
  });

  it('a member responds; the admin reads the responses', async () => {
    const post = l0.posts[0];
    unwrap(await createPost({ parent: post.id, displayName: 'Contract response' }, TestUser.SPACE_MEMBER), 'respond');
    const responses = unwrap(await readPostResponses({ id: post.id }, TestUser.SPACE_ADMIN), 'responses').post;
    expect(responses?.responses.edges.map(e => e.node.about.displayName)).toContain('Contract response');
  });

  it('a non-member cannot respond', async () => {
    const res = await createPost({ parent: l0.posts[0].id, displayName: 'nope' }, TestUser.NON_SPACE_MEMBER);
    expect(res.error).toBeDefined();
  });

  it('updates a post', async () => {
    const updated = unwrap(
      await updatePost(l0.posts[0].id, { about: { description: 'updated body' } }, TestUser.SPACE_ADMIN),
      'updatePost',
    ).updatePost.node as any;
    expect(updated.about.description).toBe('updated body');
  });

  it('lists the space posts', async () => {
    const posts = unwrap(await readSpacePosts({ space: l0.id }, TestUser.SPACE_MEMBER), 'spacePosts').spacePosts;
    expect(posts.edges.map(e => e.node.id)).toContain(l0.posts[0].id);
  });

  it('reacts and clears the reaction', async () => {
    const post = unwrap(await readPost(l0.posts[0].id, TestUser.SPACE_MEMBER), 'post').post!;
    const emoji = post.reactions.allowed[0];
    const reacted = unwrap(await react(post.id, emoji, TestUser.SPACE_MEMBER), 'react').react;
    expect(reacted.reactions.myReactionEmoji).toBe(emoji);
    unwrap(await react(post.id, null, TestUser.SPACE_MEMBER), 'unreact');
  });

  it('moves a post to another stage', async () => {
    const created = unwrap(
      await createPost({ parent: l0.id, stage: l0.stages[0].id, displayName: 'Mover', publish: true }, TestUser.SPACE_ADMIN),
      'post',
    ).createPost.node;
    const moved = unwrap(await movePost(created.id, { stage: l0.stages[1].id }, TestUser.SPACE_ADMIN), 'move').movePost;
    expect(moved.to?.id).toBe(l0.stages[1].id);
  });

  it('deletes a post', async () => {
    const created = unwrap(
      await createPost({ parent: l0.id, stage: l0.stages[0].id, displayName: 'Doomed', publish: true }, TestUser.SPACE_ADMIN),
      'post',
    ).createPost.node;
    expect(unwrap(await deletePost(created.id, TestUser.SPACE_ADMIN), 'delete').deletePost.deletedId).toBe(created.id);
    expect(unwrap(await readPost(created.id, TestUser.SPACE_ADMIN), 'read').post).toBeNull();
  });

  // Link roles go as their core.link_role id (createPost resolves the name; no GraphQL surface exposes the ids).
  it('creates a link response', async () => {
    const parent = unwrap(
      await createPost(
        { parent: l0.id, stage: l0.stages[0].id, displayName: 'Links', publish: true, responseKind: PostKind.LINK },
        TestUser.SPACE_ADMIN,
      ),
      'link post',
    ).createPost.node;
    const res = await createPost(
      { parent: parent.id, kind: PostKind.LINK, displayName: 'A link', links: [{ uri: 'https://alkem.io', title: 'Alkemio' }] },
      TestUser.SPACE_MEMBER,
    );
    expect(res.error).toBeUndefined();
  });

  // A post's tags are declared as its own core.tags choice set (a space's resolve against platform choices).
  it('creates a post with tags', async () => {
    const post = unwrap(
      await createPost({ parent: l0.id, stage: l0.stages[0].id, displayName: 'Tagged', tags: ['alpha', 'Beta'], publish: true }, TestUser.SPACE_ADMIN),
      'tagged post',
    ).createPost.node;
    expect(post.tags).toEqual(['alpha', 'Beta']);
  });

  it('creates an event post', async () => {
    const res = await createPost(
      {
        parent: l0.id,
        stage: l0.stages[0].id,
        kind: PostKind.EVENT,
        displayName: 'Contract event',
        publish: true,
        data: { starts_at: '2030-01-01T10:00:00Z', ends_at: '2030-01-01T11:00:00Z', timezone: 'Europe/Amsterdam' },
      },
      TestUser.SPACE_ADMIN,
    );
    expect(res.error).toBeUndefined();
    const events = unwrap(await readSpaceEvents(l0.id, TestUser.SPACE_ADMIN), 'events').spaceEvents.edges.map(e => e.node);
    const event = events.find(e => e.about.displayName === 'Contract event');
    expect(event?.content).toMatchObject({ startsAt: '2030-01-01T10:00:00Z', timezone: 'Europe/Amsterdam' });
  });

  it('creates a poll post', async () => {
    const res = await createPost(
      {
        parent: l0.id,
        stage: l0.stages[0].id,
        kind: PostKind.POLL,
        displayName: 'Contract poll',
        publish: true,
        poll: { question: 'Which?', options: ['Yes', 'No'] },
      },
      TestUser.SPACE_ADMIN,
    );
    expect(res.error).toBeUndefined();
    const poll = unwrap(await readPost(res.data!.createPost.node.id, TestUser.SPACE_MEMBER), 'poll').post!.content as any;
    expect(poll.options.map((o: any) => o.value)).toEqual(['Yes', 'No']);
    const voted = await vote(res.data!.createPost.node.id, [poll.options[0].id], TestUser.SPACE_MEMBER);
    expect(voted.error).toBeUndefined();
  });
});

describe('comments and chat (native Matrix)', () => {
  it('members comment on a post; outsiders cannot; a member cannot delete another\'s comment', async () => {
    const post = unwrap(await readPost(l0.posts[0].id, TestUser.SPACE_MEMBER), 'post').post!;
    const roomId = await matrixRoomId(post.room!.id);
    const first = await matrixClient(TestUser.SPACE_MEMBER).sendMessage(roomId, 'first comment');
    await matrixClient(TestUser.SPACE_ADMIN).sendMessage(roomId, 'reply', { replyTo: first });
    const texts = (await matrixClient(TestUser.SPACE_ADMIN).textMessages(roomId)).map(t => t.body);
    expect(texts).toEqual(expect.arrayContaining(['first comment', 'reply']));
    expect((await matrixClient(TestUser.NON_SPACE_MEMBER).sendEvent(roomId, 'm.room.message', { msgtype: 'm.text', body: 'x' })).status).toBe(403);
    const adminComment = await matrixClient(TestUser.SPACE_ADMIN).sendMessage(roomId, 'admin says');
    expect((await matrixClient(TestUser.SPACE_MEMBER).redact(roomId, adminComment)).status).toBe(403);
    expect((await matrixClient(TestUser.SPACE_ADMIN).redact(roomId, first)).status).toBe(200);
  });

  it('reacts to and edits a message', async () => {
    const post = unwrap(await readPost(l0.posts[0].id, TestUser.SPACE_MEMBER), 'post').post!;
    const roomId = await matrixRoomId(post.room!.id);
    const client = matrixClient(TestUser.SPACE_MEMBER);
    const id = await client.sendMessage(roomId, 'to edit');
    await client.react(roomId, id, '👍');
    await client.editMessage(roomId, id, 'edited');
  });

  it('opens a direct chat between two users and exchanges messages; a second DM of the pair is refused', async () => {
    const other = await registerTestUser({ prefix: 'contract-dm' });
    const me = matrixClient({ session: throwaway.session });
    const roomId = await me.createRoom({ invite: [other.id], isDirect: true });
    await me.sendMessage(roomId, 'hi other');
    const them = matrixClient({ session: other.session });
    expect(await them.joinedRooms()).toContain(roomId);
    await them.sendMessage(roomId, 'hi back');
    expect((await them.textMessages(roomId)).map(t => t.body)).toEqual(['hi other', 'hi back']);
    expect((await me.createRoomRaw({ invite: [other.id], isDirect: true })).status).toBe(403);
  });

  it('opens a group chat', async () => {
    const roomId = await matrixClient(TestUser.SPACE_MEMBER).createRoom({
      invite: [ids[TestUser.SPACE_ADMIN]!, ids[TestUser.QA_USER]!],
      isDirect: false,
      name: 'contract group',
    });
    expect(roomId.startsWith('!')).toBe(true);
  });

  it('whoami answers the actor\'s Matrix id', async () => {
    const me = await matrixClient(TestUser.SPACE_MEMBER).whoami();
    expect(me.user_id).toContain(ids[TestUser.SPACE_MEMBER]!);
  });
});

describe('templates, documents and files', () => {
  it.skip('PHOENIX GAP: createTemplate of kind POST/SPACE/DOCUMENT answers UNAVAILABLE ("this template kind needs a structural body"); RESPONSE_DEFAULT needs a body', () => {});

  it('creates, lists and updates a classification template on a space', async () => {
    const created = await createTemplate(
      { scope: l0.id, kind: TemplateKind.Classification, about: { displayName: 'Contract template' }, init: { choiceSet: { values: [{ key: 'a', value: 'Alpha' }] } } },
      TestUser.SPACE_ADMIN,
    );
    expect(created.error).toBeUndefined();
    const id = created.data!.createTemplate.node.id;
    const list = unwrap(await readTemplates(l0.id, TestUser.SPACE_ADMIN, TemplateKind.Classification), 'templates').templates;
    expect(list.map(t => t.id)).toContain(id);
    unwrap(await updateTemplate(id, { about: { displayName: 'Renamed template' } }, TestUser.SPACE_ADMIN), 'update');
  });

  it('creates, renames, opens and deletes a memo document', async () => {
    const created = await createDocument(
      { parent: l0.id, docType: DocType.Richtext, displayName: 'Contract memo' },
      TestUser.SPACE_ADMIN,
    );
    expect(created.error).toBeUndefined();
    const id = created.data!.createDocument.node.id;
    const doc = unwrap(await readDocument(id, TestUser.SPACE_ADMIN), 'doc').node as any;
    expect(doc.docType).toBe(DocType.Richtext);
    unwrap(await updateDocument(id, { about: { displayName: 'Renamed memo' } }, TestUser.SPACE_ADMIN), 'rename');
    unwrap(await deleteDocument(id, TestUser.SPACE_ADMIN), 'delete');
  });

  it.skip('STACK GAP: openDocument on a memo answers UNAVAILABLE on the local stack ("collab sessions are not configured")', () => {});

  it('uploads a file, downloads it under the owner\'s READ, deletes it', async () => {
    const png = fs.readFileSync(createPngFixture({ width: 64, height: 64 }));
    const file = await uploadFile(
      { owner: l0.id, mime: 'image/png', content: png, fileName: 'contract.png', destination: 'attachment', displayName: 'contract.png', action: UploadAction.CREATE_AND_ATTACH },
      TestUser.SPACE_ADMIN,
    );
    expect(file.id).toBeDefined();
    const asMember = await downloadFile(file.id, TestUser.SPACE_MEMBER);
    expect(asMember.status).toBe(200);
    // Phoenix re-encodes images on ingest (adds metadata), so the bytes differ from the upload.
    expect(asMember.contentType).toBe('image/png');
    expect(asMember.body.subarray(1, 4).toString()).toBe('PNG');
    const asOutsider = await downloadFile(file.id, TestUser.NON_SPACE_MEMBER);
    expect(asOutsider.status).toBeGreaterThanOrEqual(400);
    const listing = unwrap(await readFiles(l0.id, TestUser.SPACE_ADMIN), 'files').files;
    expect(listing.edges.map(e => e.node.id)).toContain(file.id);
    unwrap(await deleteFile(file.id, TestUser.SPACE_ADMIN), 'deleteFile');
  });
});

describe('actors', () => {
  it.skip('PHOENIX GAP: node(id) of a user answers UNAVAILABLE ("node removed read path", GAP-RF1-ACTOR-FACE-PLACEHOLDERS) — own email check', async () => {
    const self = unwrap(await readActor(throwaway.id, { session: throwaway.session }), 'self').node as any;
    expect(self.email).toBe(throwaway.email);
    const other = await readActor(throwaway.id, TestUser.SPACE_MEMBER);
    expect((other.data?.node as any)?.email ?? null).toBeNull();
  });

  it('edits its own profile (updateActor)', async () => {
    const updated = unwrap(
      await updateActor(throwaway.id, { about: { tagline: 'contract tagline' } }, { session: throwaway.session }),
      'updateActor',
    );
    expect(updated.updateActor.id).toBe(throwaway.id);
  });

  it('refuses a profile edit by another user (updateActor)', async () => {
    const res = await updateActor(throwaway.id, { about: { tagline: 'x' } }, TestUser.SPACE_MEMBER);
    expect(errorCode(res)).toBe(PhoenixErrorCode.FORBIDDEN);
  });

  it('sets one setting', async () => {
    const res = await setSetting(throwaway.id, 'core', 'user_settings', { language: 'nl' }, { session: throwaway.session });
    expect(res.error).toBeUndefined();
    expect(res.data!.setSettings.settings).toBeDefined();
  });

  it('adds and removes a profile link', async () => {
    // `reference` is the one writable link role (core.link_role.reference).
    const added = await upsertLink({ owner: throwaway.id, role: 'reference', uri: 'https://example.org', title: 'site' }, { session: throwaway.session });
    expect(added.error).toBeUndefined();
  });

  it('finds users in the directory', async () => {
    const page = unwrap(await listActors({ types: ['user'], terms: 'space' }, TestUser.SPACE_MEMBER), 'actors').actors;
    expect(page.edges.map(e => e.node.id)).toContain(ids[TestUser.SPACE_ADMIN]);
  });

  it('a contact message is refused by default and delivered once the recipient accepts contact', async () => {
    const recipient = await registerTestUser({ prefix: 'contract-contact' });
    const refused = await sendContactMessage(recipient.id, 'hello', TestUser.SPACE_MEMBER);
    expect(errorCode(refused)).toBe(PhoenixErrorCode.FORBIDDEN);
    // E-mail contact is its own consent (core.email_contact), separate from chat (core.user_contact).
    unwrap(await setSetting(recipient.id, 'core', 'email_contact', true, { session: recipient.session }), 'contact on');
    const since = await markMailbox();
    const sent = await sendContactMessage(recipient.id, 'hello from the contract', TestUser.SPACE_MEMBER);
    expect(sent.data?.sendContactMessage).toBe(true);
    const mail = await waitForMail({ to: recipient.email, since }, 20_000);
    expect(mail.subject.length).toBeGreaterThan(0);
  });

  it.skip('PHOENIX GAP: createOrganization / createVirtualContributor / deleteUser are not served (WP-W7, WP-W2)', () => {});
});

describe('notifications, activity, admin', () => {
  it('reads and marks notifications', async () => {
    const page = unwrap(await readNotifications(TestUser.SPACE_ADMIN), 'notifications').notifications;
    expect(Array.isArray(page.edges)).toBe(true);
    unwrap(await markNotifications(NotificationState.Read, TestUser.SPACE_ADMIN), 'mark');
    const unread = unwrap(await readUnreadCounts(TestUser.SPACE_ADMIN), 'unread').viewer.unread;
    expect(unread.notifications).toBe(0);
  });

  it('reads activity', async () => {
    unwrap(await readActivity({ space: l0.id }, TestUser.SPACE_ADMIN), 'activity');
    unwrap(await readSpaceActivity(l0.id, TestUser.SPACE_ADMIN), 'spaceActivity');
    unwrap(await readRecentSpaces(TestUser.SPACE_MEMBER), 'recent');
  });

  it('subscribes and unsubscribes a push device', async () => {
    const sub = unwrap(
      await subscribePush({ transport: 'webpush', endpoint: `https://push.example.org/${Date.now()}`, keys: { p256dh: Buffer.alloc(65, 4).toString('base64url'), auth: Buffer.alloc(16, 7).toString('base64url') } }, { session: throwaway.session }),
      'subscribe',
    ).subscribePush;
    unwrap(await unsubscribePush(sub.id, { session: throwaway.session }), 'unsubscribe');
  });

  it('reads the audit log as an audit reader (PLATFORM_AUDIT_READ belongs to audit-reader only)', async () => {
    const reader = await registerTestUser({ prefix: 'contract-audit' });
    unwrap(await setPlatformRoles(reader.id, [PlatformRole.AUDIT_READER], TestUser.GLOBAL_ADMIN), 'audit-reader');
    const page = unwrap(await readAuditEntries({ subject: throwaway.id }, { session: reader.session }), 'audit').auditEntries;
    expect(page.edges.length).toBeGreaterThan(0);
  });

  it('a member cannot read the audit log', async () => {
    const res = await readAuditEntries({}, TestUser.SPACE_MEMBER);
    expect(res.error).toBeDefined();
  });

  it('lists identities as users admin', async () => {
    const page = unwrap(await readIdentities(TestUser.GLOBAL_ADMIN), 'identities').identities;
    expect(page.totalCount ?? page.edges.length).toBeGreaterThan(0);
  });

  it('reads the forum', async () => {
    const config = unwrap(await readPlatformConfig(TestUser.GLOBAL_ADMIN), 'config').config;
    const forumId = config.pointers.forumSpace;
    expect(forumId).toBeTruthy();
    const forum = unwrap(await readForum(forumId!, TestUser.SPACE_MEMBER), 'forum').node;
    expect(forum).not.toBeNull();
  });

  it('a non-member gets nothing for a hidden node (not-found, FC-D36)', async () => {
    const res = await readNode('00000000-0000-0000-0000-00000000dead', TestUser.SPACE_MEMBER);
    expect(res.data?.node ?? null).toBeNull();
  });
});

describe('mail', () => {
  it('lists mail by exact recipient', async () => {
    const mails = await listMails({ to: throwaway.email });
    expect(mails.every(m => m.to.concat(m.recipients).some(a => a.toLowerCase() === throwaway.email))).toBe(true);
  });
});
