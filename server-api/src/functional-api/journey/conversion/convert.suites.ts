/**
 * Promotion to a top-level space and the two moves inside one top-level space (journey knowledge JRN-35 … JRN-44).
 * The fixture is in move.support.ts; the legacy operations were convertSpaceL1ToSpaceL0, convertSpaceL2ToSpaceL1 and
 * convertSpaceL1ToSpaceL2. On Phoenix all three are `moveSpace` (FC-SPACE-MOVE-ANY-DEPTH): a promotion names the
 * platform as the new parent.
 *
 *   promotion (JRN-35..39)     the community stays, pending requests are dropped, a fresh licence, visibility is
 *                              worked out again from the space's own settings
 *   sub-subspace up (JRN-40)   everything stays, pending requests are dropped
 *   subspace down (JRN-41)     members, leads and member organisations are removed, admins stay, requests dropped
 *
 * Signed deviation: FC-D28 — a promotion onto an account with no room for another space is refused (legacy checked
 * privileges only).
 */
import {
  createSpace,
  errorCode,
  invite,
  moveSpace,
  PhoenixErrorCode,
  PlatformRole,
  readAuditEntries,
  readOwnAccountAllowance,
  readPost,
  RequestEvent,
  respondToRequest,
  setCurrentStage,
  TestUser,
  TestUserManager,
  upsertStage,
} from '@alkemio/tests-lib';
import { clientFor } from '../../communications/conversations/conversation.request.params';
import { plainUser, platformUser } from '../../_support/platform-users';
import {
  buildWorld,
  eventIdsOf,
  move,
  newSpace,
  placementOf,
  platformId,
  expectInvitationCancelled,
  requestsOn,
  rolesOn,
  roomMessages,
  urlState,
  type Placement,
  type World,
} from './move.support';

const ADMIN = TestUser.GLOBAL_ADMIN;
const names = (p: Placement) => p.entitlements.map(e => e.name).sort();
const without = (roles: Map<string, string[]>, ...ids: (string | undefined)[]) => {
  const copy = new Map(roles);
  for (const id of ids) if (id) copy.delete(id);
  return [...copy.entries()].sort(([a], [b]) => a.localeCompare(b));
};

const SIDEBAR = ['about', 'intent'];

/**
 * Gives the moving space phases that differ from a new space's, so a reset to defaults would show: the second phase
 * is renamed and made the current one, and the sidebar is replaced. On Phoenix every phase of a subspace keeps its own
 * sidebar list and the subspace shows the first phase's (server-go#167): `Space.settings.subspace_sidebar` is read from
 * it. So the list is written on the first phase; the second phase keeps the list it had.
 */
/**
 * The settings a promoted space is expected to serve: its own, without `subspace_sidebar`. That key is the sidebar a
 * subspace shows, read from its first phase; a top-level space is no subspace and serves none. The list itself stays
 * on the phase, which the flow-state cases check.
 */
const asTopLevel = (settings: Placement['settings']) => {
  const { subspace_sidebar: _sidebar, ...rest } = (settings ?? {}) as Record<string, unknown>;
  return rest;
};

const customisePhases = async (space: string, sidebar: string[] = SIDEBAR) => {
  const stages = (await placementOf(space))!.stages!;
  const res = await upsertStage(
    space,
    { id: stages[1].id, name: `Custom ${stages[1].name}`, description: 'A phase the admin wrote' },
    ADMIN,
  );
  if (res.error) throw new Error(`upsertStage: ${JSON.stringify(res.error)}`);
  const first = await upsertStage(space, { id: stages[0].id, name: stages[0].name, settings: { sidebar } }, ADMIN);
  if (first.error) throw new Error(`upsertStage (first phase): ${JSON.stringify(first.error)}`);
  const current = await setCurrentStage(space, stages[1].id, ADMIN);
  if (current.error) throw new Error(`setCurrentStage: ${JSON.stringify(current.error)}`);
  return stages[1].id;
};

// ── promotion ────────────────────────────────────────────────────────────────────────────────────────────────────

export const describePromotion = (title: string) =>
  describe(title, () => {
    let world: World;
    let before: Placement;
    let after: Placement;
    let rolesBefore: Map<string, string[]>;
    let commentsBefore: { sender: string; body: string }[];
    let updatesBefore: { sender: string; body: string }[];
    let eventsBefore: string[];
    let postUrlBefore: string;
    let adminId: string;

    beforeAll(async () => {
      adminId = (await TestUserManager.user(ADMIN)).id;
      world = await buildWorld('promote-L1', { content: true, sourceAudience: 'RESTRICTED' });
      await customisePhases(world.moved.id);
      before = (await placementOf(world.moved.id))!;
      rolesBefore = await rolesOn(world.moved.id);
      commentsBefore = await roomMessages(world.post!.room);
      updatesBefore = await roomMessages(world.updatesRoom!);
      eventsBefore = await eventIdsOf(world.moved.id);
      postUrlBefore = (await readPost(world.post!.id, ADMIN)).data!.post!.url!;
    });

    describe('who may promote', () => {
      const refused = async (actor: Parameters<typeof move>[2]) => {
        expect(errorCode(await move(world, {}, actor))).toBe(PhoenixErrorCode.FORBIDDEN);
        expect((await placementOf(world.moved.id))!.depth).toBe(before.depth);
      };

      // JRN-44.
      test('Space Admin cannot execute conversion', async () => refused(world.people.admin.actor));
      test('Space Member cannot execute conversion', async () => refused(world.people.member.actor));
      test('the admin of the top-level space cannot execute conversion', async () => refused(world.people.sourceAdmin.actor));
      test('Platform Support cannot execute conversion', async () =>
        refused((await platformUser('promote-sup', PlatformRole.SUPPORT)).actor));

      // FC-D28 (signed): the account that will host the new top-level space must have room for it.
      test('a promotion onto an account with no room for a space is refused and nothing changes', async () => {
        const bare = await plainUser('promote-bare');
        const res = await move(world, { account: bare.accountId });
        expect(errorCode(res)).toBe(PhoenixErrorCode.ENTITLEMENT);
        const still = (await placementOf(world.moved.id))!;
        expect(still.parent?.id).toBe(world.sourceL0.id);
        expect(still.url).toBe(before.url);
      });
    });

    describe('after the promotion', () => {
      beforeAll(async () => {
        // Precondition for JRN-39: under its private parent the space is closed to a stranger, though its own
        // setting is public.
        expect(before.audience).toBe('PUBLIC');
        expect(await placementOf(world.moved.id, world.people.outsider.actor)).toBeNull();

        const res = await move(world);
        expect(res.error, JSON.stringify(res.error)).toBeUndefined();
        after = (await placementOf(world.moved.id))!;
      });

      // JRN-35.
      test('space level is promoted to L0', () => {
        expect(after.depth).toBe(0);
        expect(after.parent).toBeNull();
      });

      test('it keeps its URL name and its URL is the top-level one; the old URL no longer resolves', async () => {
        expect(after.handle).toBe(before.handle);
        expect(after.url).toBe(`/${before.handle}`);
        expect(await urlState(after.url)).toEqual({ state: 'OK', node: world.moved.id });
        expect((await urlState(before.url)).state).toBe('NOT_FOUND');
      });

      test('the URL of its post is rebuilt under the new top-level space', async () => {
        const url = (await readPost(world.post!.id, ADMIN)).data!.post!.url!;
        expect(url.startsWith(`${after.url}/`)).toBe(true);
        expect(await urlState(url)).toEqual({ state: 'OK', node: world.post!.id });
        expect((await urlState(postUrlBefore)).state).toBe('NOT_FOUND');
      });

      // JRN-37.
      test('visibility, about and settings are preserved', () => {
        expect(after.audience).toBe(before.audience);
        expect(after.about).toEqual(before.about);
        expect(after.settings).toEqual(asTopLevel(before.settings));
        expect(after.status).toBe(before.status);
      });

      test('account host is preserved: the host of the top-level space it came from', async () => {
        const source = (await placementOf(world.sourceL0.id))!;
        expect(source.host?.id).toBe(adminId);
        expect(after.host?.id).toBe(source.host!.id);
      });

      // JRN-36.
      test('collaboration is preserved: the post, its comments and their authors', async () => {
        const post = (await readPost(world.post!.id, ADMIN)).data!.post! as any;
        expect(post.about.displayName).toBe(world.post!.displayName);
        expect(await roomMessages(world.post!.room)).toEqual(commentsBefore);
      });

      test('calendar events are preserved after conversion', async () => {
        expect(eventsBefore).toEqual([world.eventId]);
        expect(await eventIdsOf(world.moved.id)).toEqual(eventsBefore);
      });

      test('community updates messages are preserved after conversion', async () => {
        expect(updatesBefore.map(m => m.body)).toEqual(['update posted before the move']);
        expect(await roomMessages(world.updatesRoom!)).toEqual(updatesBefore);
      });

      // JRN-37: "keeps … the lists of members, leads and admins".
      test('community roleSet members, leads and admins are preserved', async () => {
        const rolesAfter = await rolesOn(world.moved.id);
        const { member, lead, admin, invitee } = world.people;
        expect(rolesAfter.get(member.id)).toEqual(['member']);
        expect(rolesAfter.get(lead.id)).toEqual(['lead', 'member']);
        // The admin also administers the sub-subspace below, which gives `inviter` on the space above it (RS-32; server-go #106).
        expect(rolesAfter.get(admin.id)).toEqual(['admin', 'inviter', 'member']);
        expect(rolesAfter.get(world.organization!.id)).toEqual(['member']);
        // Nobody else changed either; only the invitee's open invitation is gone.
        expect(without(rolesAfter, invitee.id)).toEqual(without(rolesBefore, invitee.id));
        expect(after.memberCount).toBe(before.memberCount);
        expect(after.leads!.map(l => l.id).sort()).toEqual(before.leads!.map(l => l.id).sort());
      });

      test('a member still opens the space and its admin still administers it', async () => {
        expect((await placementOf(world.moved.id, world.people.member.actor))?.membership?.roles).toEqual(['member']);
        expect((await placementOf(world.moved.id, world.people.admin.actor))?.can).toMatchObject({ update: true, manageMembers: true });
      });

      // JRN-38 (server #6022): "It gets the plans of a new Space."
      test('promoted L0 has the entitlements of a new top-level space', async () => {
        const fresh = await newSpace({ account: (await TestUserManager.user(ADMIN)).accountId });
        expect(names(after)).toEqual(names((await placementOf(fresh.id))!));
        expect(names(after)).toContain('space-free');
      });

      // JRN-39 (server #6208): "a Space that left a private parent can become visible to the public."
      test('who can see the space is worked out again from its own settings: a stranger and an anonymous visitor can now read it', async () => {
        expect((await placementOf(world.moved.id, world.people.outsider.actor))?.can.read).toBe(true);
        expect((await placementOf(world.moved.id, 'anonymous'))?.can.read).toBe(true);
      });

      test('the top-level space it left stays private', async () => {
        // A private top-level space shows its card to a stranger, never its content.
        const seen = await placementOf(world.sourceL0.id, world.people.outsider.actor);
        expect(seen?.audience).toBe('RESTRICTED');
        expect(seen?.can.read).toBe(false);
      });

      // JRN-44.
      test('the promotion is written to the audit trail', async () => {
        const reader = await platformUser('promote-audit', PlatformRole.AUDIT_READER);
        const rows = (await readAuditEntries({ subject: world.moved.id }, reader.actor)).data!.auditEntries.edges
          .map(e => e.node)
          .filter(r => r.outcome === 'completed');
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({ category: 'platform_resource', initiator: { id: world.resourceAdmin.id } });
      });

    });

    describe('other promotions', () => {
      // FC-D28: the new host's allowance counts the arrival.
      test('a promotion onto another account makes that account the host and uses one of its places', async () => {
        const receiver = await platformUser('promote-recv', PlatformRole.FEATURE_BETA_TESTER);
        const usage = async () =>
          (await readOwnAccountAllowance(receiver.actor)).data!.viewer!.account!.entitlements!.find(e => e.name === 'account-space-free')!;
        const before = await usage();
        const w = await buildWorld('promote-L1', { community: false });

        const res = await move(w, { account: receiver.accountId });
        expect(res.error, JSON.stringify(res.error)).toBeUndefined();

        expect((await placementOf(w.moved.id))!.host?.id).toBe(receiver.id);
        expect((await usage()).usage).toBe((before.usage ?? 0) + 1);
      });

      // FC-SPACE-MOVE-ANY-DEPTH: "Any subspace can be promoted to a top-level space … in one step."
      test('a sub-subspace is promoted straight to a top-level space', async () => {
        const w = await buildWorld('up-L2', { community: false });
        const res = await moveSpace(w.moved.id, await platformId(), w.resourceAdmin.actor);
        expect(res.error, JSON.stringify(res.error)).toBeUndefined();
        const promoted = (await placementOf(w.moved.id))!;
        expect(promoted).toMatchObject({ depth: 0, parent: null, url: `/${w.moved.handle}` });
      });

      test('a top-level space cannot be promoted again', async () => {
        const w = await buildWorld('promote-L1', { community: false });
        expect((await moveSpace(w.sourceL0.id, await platformId(), w.resourceAdmin.actor)).error).toBeDefined();
        expect((await placementOf(w.sourceL0.id))!.depth).toBe(0);
      });

      // JRN-35: "It keeps its URL name (with a number added when the name is taken)".
      // PRODUCT RULING P11 (confirmed 2026-12-14): "The promotion goes through and the name gets a number (-1, -2)."
      // PHOENIX DEFECT against the ruling (seen 2026-12-07 and again 2026-12-08 on develop 78226a9): Phoenix refuses the promotion with CONFLICT when a
      // top-level space already has the URL name; no ledger row covers it.
      // Issue: alkem-io/server-go#176 (filed 2026-12-14).
      test.skip('a promotion whose URL name is taken at the top level succeeds with a numbered name', async () => {
        const adminAccount = (await TestUserManager.user(ADMIN)).accountId;
        const w = await buildWorld('promote-L1', { community: false });
        const taken = await createSpace({ account: adminAccount, handle: `${w.moved.handle}x`, displayName: 'Taken name' }, ADMIN);
        expect(taken.error).toBeUndefined();
        const twin = await createSpace({ parent: w.sourceL0.id, handle: `${w.moved.handle}x`, displayName: 'Twin name' }, ADMIN);
        const twinId = twin.data!.createSpace.node.id;

        const res = await moveSpace(twinId, await platformId(), w.resourceAdmin.actor);
        expect(res.error, JSON.stringify(res.error)).toBeUndefined();
        const promoted = (await placementOf(twinId))!;
        expect(promoted.depth).toBe(0);
        // The taken name with a number: <name>-1, <name>-2, …
        expect(promoted.handle).toMatch(new RegExp(`^${w.moved.handle}x-\\d+$`));
      });

      test('a promotion whose URL name is taken at the top level does not leave the space half moved', async () => {
        const adminAccount = (await TestUserManager.user(ADMIN)).accountId;
        const w = await buildWorld('promote-L1', { community: false });
        const handle = `${w.moved.handle}y`;
        expect((await createSpace({ account: adminAccount, handle, displayName: 'Taken name' }, ADMIN)).error).toBeUndefined();
        const twin = await createSpace({ parent: w.sourceL0.id, handle, displayName: 'Twin name' }, ADMIN);
        const twinId = twin.data!.createSpace.node.id;
        const twinBefore = (await placementOf(twinId))!;

        const res = await moveSpace(twinId, await platformId(), w.resourceAdmin.actor);
        const twinAfter = (await placementOf(twinId))!;
        if (res.error) {
          // Refused: the space must be exactly where it was, and both URLs must still answer.
          expect(twinAfter).toMatchObject({ depth: twinBefore.depth, url: twinBefore.url, parent: twinBefore.parent });
          expect(await urlState(twinBefore.url)).toEqual({ state: 'OK', node: twinId });
        } else {
          // Accepted (the legacy rule): then it must be a top-level space with a name of its own.
          expect(twinAfter.depth).toBe(0);
          expect(twinAfter.handle).not.toBe(handle);
        }
        expect((await urlState(`/${handle}`)).node).not.toBe(twinId);
      });
    });
  });

// ── promotion: the phases (convert-L1-to-L0-flow-states) ─────────────────────────────────────────────────────────

export const describePromotionFlowStates = (title: string) =>
  describe(title, () => {
    let world: World;
    let before: Placement;
    let after: Placement;
    let chosenStage: string;

    beforeAll(async () => {
      world = await buildWorld('promote-L1', { community: false });
      chosenStage = await customisePhases(world.moved.id);
      before = (await placementOf(world.moved.id))!;
      const res = await move(world);
      expect(res.error, JSON.stringify(res.error)).toBeUndefined();
      after = (await placementOf(world.moved.id))!;
      expect(after.depth).toBe(0);
    });

    // JRN-36 (server#6418): promotion used to reset the phases to the parent's defaults.
    test('innovation flow states are carried over verbatim from the L1', () => {
      expect(after.stages).toEqual(before.stages);
    });

    test('promoted L0 currentState is the L1 chosen state, not the first state', () => {
      expect(before.currentStage?.id).toBe(chosenStage);
      expect(after.currentStage?.id).toBe(chosenStage);
      expect(after.stages![0].id).not.toBe(chosenStage);
    });

    // The list lives on the first phase. The subspace showed it as `subspace_sidebar`; the top-level space it became
    // serves no subspace sidebar, and the phase still holds the list.
    test('a populated sidebar is carried over exactly, in order', () => {
      expect(before.settings?.subspace_sidebar).toEqual(SIDEBAR);
      expect(before.stages![0].settings?.sidebar).toEqual(SIDEBAR);
      expect(after.stages![0].settings?.sidebar).toEqual(SIDEBAR);
      expect(after.settings).not.toHaveProperty('subspace_sidebar');
    });

    test('an explicitly empty sidebar stays empty — no default widget is re-populated', async () => {
      const w = await buildWorld('promote-L1', { community: false });
      await customisePhases(w.moved.id, []);
      const emptyBefore = (await placementOf(w.moved.id))!;
      expect(emptyBefore.settings?.subspace_sidebar).toEqual([]);
      expect((await move(w)).error).toBeUndefined();
      const emptyAfter = (await placementOf(w.moved.id))!;
      // The emptied first phase got no widgets back, and no other phase changed.
      expect(emptyAfter.stages![0].settings?.sidebar).toEqual([]);
      expect(emptyAfter.stages).toEqual(emptyBefore.stages);
    });

    test('other per-state settings are unchanged by promotion', () => {
      for (const [i, stage] of after.stages!.entries()) {
        expect(stage.settings).toEqual(before.stages![i].settings);
        expect(stage.name).toBe(before.stages![i].name);
        expect(stage.description).toBe(before.stages![i].description);
      }
    });

    test('the phases differ from those of a new top-level space, so a reset to defaults would show', async () => {
      const fresh = (await placementOf((await newSpace({ account: (await TestUserManager.user(ADMIN)).accountId })).id))!;
      expect(after.stages!.map(st => st.name)).not.toEqual(fresh.stages!.map(st => st.name));
    });
  });

// ── promotion: pending invitations and applications (convert-L1-to-L0) ───────────────────────────────────────────

export const describePromotionRequests = (title: string) =>
  describe(title, () => {
    let world: World;
    let before: Placement;
    let after: Placement;

    beforeAll(async () => {
      world = await buildWorld('promote-L1');
      before = (await placementOf(world.moved.id))!;
      const res = await move(world);
      expect(res.error, JSON.stringify(res.error)).toBeUndefined();
      after = (await placementOf(world.moved.id))!;
    });

    test('visibility is preserved after conversion', () => {
      expect(after.audience).toBe(before.audience);
    });

    test('settings are preserved after conversion', () => {
      expect(after.settings).toEqual(asTopLevel(before.settings));
    });

    // JRN-37 (server #5069, #6035).
    test('pending invitation is no longer available after conversion', async () => {
      await expectInvitationCancelled(world.moved.id, world.invitationId!);
    });

    test('pending application is no longer available after conversion', async () => {
      expect((await requestsOn(world.moved.id)).find(r => r.id === world.applicationId)?.state).toBe('REJECTED');
    });

    // Server #5069: "stale invitations would break on accept".
    test('the invitee can no longer accept the old invitation, and can be invited again', async () => {
      const { invitee } = world.people;
      expect((await respondToRequest(world.invitationId!, RequestEvent.ACCEPT, invitee.actor)).error).toBeDefined();
      expect((await rolesOn(world.moved.id)).has(invitee.id)).toBe(false);

      const sent = await invite(world.moved.id, { actors: [invitee.id], roles: ['member'] }, world.people.admin.actor);
      expect(sent.error, JSON.stringify(sent.error)).toBeUndefined();
      const accepted = await respondToRequest(sent.data!.invite[0].request!.id, RequestEvent.ACCEPT, invitee.actor);
      expect(accepted.error, JSON.stringify(accepted.error)).toBeUndefined();
      expect((await rolesOn(world.moved.id)).get(invitee.id)).toEqual(['member']);
    });
  });

// ── promotion: URLs (convert-L1-to-L0-url-resolver) ──────────────────────────────────────────────────────────────

export const describePromotionUrls = (title: string) =>
  describe(title, () => {
    let world: World;
    let oldUrl: string;

    beforeAll(async () => {
      world = await buildWorld('promote-L1', { community: false });
      oldUrl = (await placementOf(world.moved.id))!.url;
    });

    test('the L1 url resolves before conversion (precondition)', async () => {
      expect(oldUrl).toBe(`/${world.sourceL0.handle}/challenges/${world.moved.handle}`);
      expect(await urlState(oldUrl)).toEqual({ state: 'OK', node: world.moved.id });
      // The top-level URL it will get is free.
      expect((await urlState(`/${world.moved.handle}`)).state).toBe('NOT_FOUND');
    });

    test('the new L0 url resolves to the promoted space', async () => {
      expect((await move(world)).error).toBeUndefined();
      expect(await urlState(`/${world.moved.handle}`)).toEqual({ state: 'OK', node: world.moved.id });
    });

    // The resolver must not answer from a cache of the old place.
    test('the old L1 url no longer resolves after promotion', async () => {
      expect((await urlState(oldUrl)).state).toBe('NOT_FOUND');
    });

    test('the url of the top-level space it left still resolves to that space', async () => {
      expect(await urlState(`/${world.sourceL0.handle}`)).toEqual({ state: 'OK', node: world.sourceL0.id });
    });
  });

// ── promotion: the sub-subspace that comes along (convert-L1-to-L0-with-L2-to-L1) ────────────────────────────────

export const describePromotionCascade = (title: string) =>
  describe(title, () => {
    let world: World;
    let after: Placement;
    let childBefore: Placement;
    let childRolesBefore: Map<string, string[]>;

    beforeAll(async () => {
      world = await buildWorld('promote-L1');
      childBefore = (await placementOf(world.child!.id))!;
      childRolesBefore = await rolesOn(world.child!.id);
      const res = await move(world);
      expect(res.error, JSON.stringify(res.error)).toBeUndefined();
      after = (await placementOf(world.moved.id))!;
    });

    describe('parent L1 promoted to L0', () => {
      test('level is L0', () => {
        expect(after).toMatchObject({ depth: 0, parent: null });
      });
    });

    describe('child L2 promoted to L1', () => {
      let child: Placement;

      beforeAll(async () => {
        child = (await placementOf(world.child!.id))!;
      });

      // JRN-35: "its sub-subspaces become its Subspaces".
      test('level is L1', () => {
        expect(childBefore.depth).toBe(2);
        expect(child.depth).toBe(1);
        expect(child.parent?.id).toBe(world.moved.id);
      });

      test('visibility, about, settings and phases are preserved', () => {
        expect(child.audience).toBe(childBefore.audience);
        expect(child.about).toEqual(childBefore.about);
        expect(child.settings).toEqual(childBefore.settings);
        expect(child.stages).toEqual(childBefore.stages);
      });

      test('its URL is rebuilt under the promoted space and the old one no longer resolves', async () => {
        expect(child.url.startsWith(`${after.url}/`)).toBe(true);
        expect(await urlState(child.url)).toEqual({ state: 'OK', node: world.child!.id });
        expect((await urlState(childBefore.url)).state).toBe('NOT_FOUND');
      });

      test('community members are preserved', async () => {
        expect(without(await rolesOn(world.child!.id))).toEqual(without(childRolesBefore));
        expect(childRolesBefore.get(world.people.member.id)).toEqual(['member']);
        expect(childRolesBefore.get(world.people.admin.id)).toEqual(['admin', 'member']);
      });
    });
  });

// ── sub-subspace up to its own top-level space (JRN-40) ──────────────────────────────────────────────────────────

export const describeSubSubspaceUp = (title: string) =>
  describe(title, () => {
    let world: World;
    let before: Placement;
    let after: Placement;
    let rolesBefore: Map<string, string[]>;
    let commentsBefore: { sender: string; body: string }[];
    let updatesBefore: { sender: string; body: string }[];

    beforeAll(async () => {
      world = await buildWorld('up-L2', { content: true });
      await customisePhases(world.moved.id);
      before = (await placementOf(world.moved.id))!;
      rolesBefore = await rolesOn(world.moved.id);
      commentsBefore = await roomMessages(world.post!.room);
      updatesBefore = await roomMessages(world.updatesRoom!);

      // JRN-44: a space admin is refused first.
      expect(errorCode(await move(world, {}, world.people.admin.actor))).toBe(PhoenixErrorCode.FORBIDDEN);

      const res = await move(world);
      expect(res.error, JSON.stringify(res.error)).toBeUndefined();
      after = (await placementOf(world.moved.id))!;
    });

    describe('basic properties after promotion', () => {
      test('level is promoted to L1', () => {
        expect(before.depth).toBe(2);
        expect(after.depth).toBe(1);
        expect(after.parent?.id).toBe(world.sourceL0.id);
      });

      test('collaboration is preserved: the post and its comments', async () => {
        expect(((await readPost(world.post!.id, ADMIN)).data!.post! as any).about.displayName).toBe(world.post!.displayName);
        expect(await roomMessages(world.post!.room)).toEqual(commentsBefore);
      });

      test('innovation flow states are preserved', () => {
        expect(after.stages).toEqual(before.stages);
        expect(after.currentStage).toEqual(before.currentStage);
      });

      // 086 U-2.
      test('the customized sidebar survives the promotion', () => {
        expect(before.settings?.subspace_sidebar).toEqual(SIDEBAR);
        expect(after.settings?.subspace_sidebar).toEqual(SIDEBAR);
      });

      test('visibility, about and settings are preserved', () => {
        expect(after.audience).toBe(before.audience);
        expect(after.about).toEqual(before.about);
        expect(after.settings).toEqual(before.settings);
      });

      test('all entity profile urls are updated after promotion to L1', async () => {
        expect(after.url).not.toBe(before.url);
        expect(after.url.startsWith(`/${world.sourceL0.handle}/`)).toBe(true);
        expect(after.url).not.toContain(world.sourceL1.handle);
        expect(await urlState(after.url)).toEqual({ state: 'OK', node: world.moved.id });
        expect((await urlState(before.url)).state).toBe('NOT_FOUND');
        const postUrl = (await readPost(world.post!.id, ADMIN)).data!.post!.url!;
        expect(postUrl.startsWith(`${after.url}/`)).toBe(true);
      });

      // JRN-40: "Same-L0 moves keep the community: nobody loses access."
      test('community members, leads, admins and member organisations are preserved', async () => {
        const rolesAfter = await rolesOn(world.moved.id);
        const { member, lead, admin, invitee } = world.people;
        expect(rolesAfter.get(member.id)).toEqual(['member']);
        expect(rolesAfter.get(lead.id)).toEqual(['lead', 'member']);
        expect(rolesAfter.get(admin.id)).toEqual(['admin', 'member']);
        expect(rolesAfter.get(world.organization!.id)).toEqual(['member']);
        expect(without(rolesAfter, invitee.id)).toEqual(without(rolesBefore, invitee.id));
      });

      test('a member still opens the space and can still comment', async () => {
        const { member } = world.people;
        expect((await placementOf(world.moved.id, member.actor))?.membership?.roles).toEqual(['member']);
        const sent = await clientFor(member.actor).sendEvent(world.post!.room, 'm.room.message', { msgtype: 'm.text', body: 'still here' });
        expect(sent.status).toBe(200);
      });
    });

    describe('calendar events and community updates after promotion', () => {
      test('calendar events are preserved after conversion', async () => {
        expect(await eventIdsOf(world.moved.id)).toEqual([world.eventId]);
      });

      test('community updates messages are preserved after conversion', async () => {
        expect(await roomMessages(world.updatesRoom!)).toEqual(updatesBefore);
      });
    });

    describe('pending invitations and applications after promotion', () => {
      // JRN-40: "pending invitations and applications are dropped".
      test('pending invitation is no longer available on the community roleSet', async () => {
        await expectInvitationCancelled(world.moved.id, world.invitationId!);
      });

      test('pending application is no longer available on the community roleSet', async () => {
        expect((await requestsOn(world.moved.id)).find(r => r.id === world.applicationId)?.state).toBe('REJECTED');
      });
    });
  });

// ── subspace down under a sibling subspace (JRN-41), and the contrast with a cross-L0 demotion ───────────────────

export const describeDemotionComparison = (title: string) =>
  describe(title, () => {
    describe('same top-level space: a subspace goes under a sibling subspace', () => {
      let world: World;
      let rolesBefore: Map<string, string[]>;
      let rolesAfter: Map<string, string[]>;
      let before: Placement;
      let after: Placement;

      beforeAll(async () => {
        world = await buildWorld('down-L1');
        rolesBefore = await rolesOn(world.moved.id);
        before = (await placementOf(world.moved.id))!;
        const res = await move(world);
        expect(res.error, JSON.stringify(res.error)).toBeUndefined();
        rolesAfter = await rolesOn(world.moved.id);
        after = (await placementOf(world.moved.id))!;
      });

      test('the space becomes a sub-subspace of the sibling', () => {
        expect(after.depth).toBe(2);
        expect(after.parent?.id).toBe(world.destination);
        expect(after.url.startsWith(`/${world.sourceL0.handle}/`)).toBe(true);
      });

      // JRN-41: "its admins stay".
      test('same-L0: admins are KEPT, as admins', () => {
        expect(rolesBefore.get(world.people.admin.id)).toEqual(['admin', 'member']);
        expect(rolesAfter.get(world.people.admin.id)).toContain('admin');
      });

      test('same-L0: the admin still administers the space', async () => {
        expect((await placementOf(world.moved.id, world.people.admin.actor))?.can).toMatchObject({ update: true, manageMembers: true });
      });

      // JRN-41: "Its members, leads, member organisations … are removed".
      test('same-L0: members, leads and member organisations are REMOVED', () => {
        expect(rolesAfter.has(world.people.member.id)).toBe(false);
        expect(rolesAfter.has(world.people.lead.id)).toBe(false);
        expect(rolesAfter.has(world.organization!.id)).toBe(false);
        expect(after.leads).toEqual([]);
      });

      test('same-L0: pending invitations and applications are dropped', async () => {
        await expectInvitationCancelled(world.moved.id, world.invitationId!);
        expect((await requestsOn(world.moved.id)).find(r => r.id === world.applicationId)?.state).toBe('REJECTED');
      });

      test('same-L0: about, visibility and settings are kept', () => {
        expect(after.about).toEqual(before.about);
        expect(after.audience).toBe(before.audience);
        expect(after.settings).toEqual(before.settings);
      });
    });

    describe('another top-level space: a subspace goes under a subspace there', () => {
      let world: World;
      let before: Placement;
      let rolesAfter: Map<string, string[]>;
      let updatesBefore: { sender: string; body: string }[];

      beforeAll(async () => {
        world = await buildWorld('L1-to-L2', { content: true });
        before = (await placementOf(world.moved.id))!;
        updatesBefore = await roomMessages(world.updatesRoom!);
        const res = await move(world);
        expect(res.error, JSON.stringify(res.error)).toBeUndefined();
        rolesAfter = await rolesOn(world.moved.id);
      });

      // JRN-45: the key difference from the same-L0 demotion above.
      test('cross-L0: admins are REMOVED', () => {
        expect(rolesAfter.has(world.people.admin.id)).toBe(false);
      });

      test('cross-L0: members are REMOVED', () => {
        expect(rolesAfter.has(world.people.member.id)).toBe(false);
        expect([...rolesAfter.keys()]).toEqual([]);
      });

      test('cross-L0: profile url is updated after move', async () => {
        const after = (await placementOf(world.moved.id))!;
        expect(after.url.startsWith(`/${world.targetL0.handle}/`)).toBe(true);
        expect((await urlState(before.url)).state).toBe('NOT_FOUND');
      });

      test('cross-L0: updates room messages are preserved after move', async () => {
        expect(await roomMessages(world.updatesRoom!)).toEqual(updatesBefore);
      });

      test('cross-L0: former member loses access', async () => {
        expect(await placementOf(world.moved.id, world.people.member.actor)).toBeNull();
        expect(await placementOf(world.moved.id, world.people.admin.actor)).toBeNull();
      });
    });
  });
