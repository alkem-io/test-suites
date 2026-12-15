/**
 * The suites the move specs of this directory share. Each takes the shape of the move (see move.support.ts) and
 * states one part of what a cross-L0 move must do, from the journey knowledge:
 *
 *   basic            JRN-15, JRN-46, JRN-47, JRN-48   the space lands where asked, with its content, first in order
 *   community        JRN-45                            every role on it and below it is removed
 *   requests         JRN-45                            pending invitations and applications are dropped; new ones work
 *   autoInvite       JRN-45, JRN-52                    former members who are in the target L0 are invited back
 *   authorization    JRN-44, JRN-49, JRN-50            only the Platform Resource Admin; access follows the new parent
 *   rooms            JRN-46, JRN-53                    messages stay, former members lose the rooms
 *
 * Phoenix facts the bodies rely on (develop 78226a9): requests end CANCELLED (invitation) or REJECTED (application);
 * a space a viewer may not read is `node: null`; the comment room of a post refuses a non-member with 403
 * M_FORBIDDEN.
 */
import {
  addToSubspace,
  apply,
  createSpace,
  errorCode,
  invite,
  moveSpace,
  PhoenixErrorCode,
  PlatformRole,
  readAuditEntries,
  readPost,
  RequestEvent,
  respondToRequest,
  setSpaceAudience,
  TestUser,
} from '@alkemio/tests-lib';
import { clientFor } from '../../communications/conversations/conversation.request.params';
import { plainUser, platformUser } from '../../_support/platform-users';
import { subspacesOf } from '../subspace/subspace.request.params';
import {
  buildWorld,
  eventIdsOf,
  move,
  newSpace,
  placementOf,
  requestsOn,
  rolesOn,
  roomMessages,
  seat,
  shapeOf,
  urlState,
  type Placement,
  type Shape,
  type World,
} from './move.support';

const ADMIN = TestUser.GLOBAL_ADMIN;
const UNKNOWN_ID = '00000000-0000-7000-8000-00000000dead';
const names = (p: Placement) => p.entitlements.map(e => e.name).sort();

// ── basic ────────────────────────────────────────────────────────────────────────────────────────────────────────

export const describeMoveBasics = (title: string, shape: Shape) =>
  describe(title, () => {
    let world: World;
    let before: Placement;
    let childBefore: Placement | undefined;
    let after: Placement;
    let postUrlBefore: string;
    let oldParentListedBefore: string[];

    beforeAll(async () => {
      world = await buildWorld(shape, { content: true });
      before = (await placementOf(world.moved.id))!;
      oldParentListedBefore = (await subspacesOf(before.parent!.id)).map(s => s.id);
      childBefore = world.child && (await placementOf(world.child.id))!;
      postUrlBefore = (await readPost(world.post!.id, ADMIN)).data!.post!.url!;
      const res = await move(world);
      expect(res.error, JSON.stringify(res.error)).toBeUndefined();
      after = (await placementOf(world.moved.id))!;
    });

    test('the space sits under the new parent, at the level that parent gives it', () => {
      expect(after.parent?.id).toBe(world.destination);
      expect(after.depth).toBe(shapeOf(shape).depthAfter);
    });

    // JRN-47: "its old parent no longer lists it". Read through the list of spaces under a parent.
    test('the new parent lists the space among its subspaces and the old parent no longer does', async () => {
      // Control for the second line: before the move the old parent did list it.
      expect(oldParentListedBefore).toContain(world.moved.id);
      expect((await subspacesOf(world.destination)).map(s => s.id)).toContain(world.moved.id);
      expect((await subspacesOf(before.parent!.id)).map(s => s.id)).not.toContain(world.moved.id);
    });

    // The same through the `subspaces` field of the two parents.
    // PHOENIX DEFECT (seen 2026-12-07 and again 2026-12-08 on develop 78226a9): `Space.subspaces` reads [] for every
    // space ("expected [] to include <moved id>"), so neither list can be checked through it.
    // Issue: alkem-io/server-go#142.
    test.skip('the subspaces field of the new parent holds the space and that of the old parent does not', async () => {
      const newParent = (await placementOf(world.destination))!;
      const oldParent = (await placementOf(before.parent!.id))!;
      expect(newParent.subspaces!.map(s => s.id)).toContain(world.moved.id);
      expect(oldParent.subspaces!.map(s => s.id)).not.toContain(world.moved.id);
    });

    // JRN-47: "After a cross-L0 move the Space is first among its new parent's Subspaces".
    test('the space is first among the subspaces of its new parent', async () => {
      const sibling = (await placementOf(world.sibling!.id))!;
      expect(sibling.parent?.id).toBe(world.destination);
      expect(after.sortOrder!).toBeLessThan(sibling.sortOrder!);
    });

    // JRN-46: "keeps the Space's content: callouts, phases, … About, visibility and settings".
    test('about, visibility, status, settings and the phases are the ones it had', () => {
      expect(after.about).toEqual(before.about);
      expect(after.handle).toBe(before.handle);
      expect(after.audience).toBe(before.audience);
      expect(after.status).toBe(before.status);
      expect(after.settings).toEqual(before.settings);
      // Every phase with its name, description, order and sidebar; and the phase the space is in.
      expect(after.stages).toEqual(before.stages);
      expect(after.stages!.length).toBeGreaterThan(1);
      expect(after.currentStage).toEqual(before.currentStage);
    });

    test('the post is still in the space, under the same phase, with its name', async () => {
      const post = (await readPost(world.post!.id, ADMIN)).data!.post! as any;
      expect(post.about.displayName).toBe(world.post!.displayName);
      expect(post.url.startsWith(`${after.url}/`)).toBe(true);
    });

    test('the calendar event is still in the space', async () => {
      expect(await eventIdsOf(world.moved.id)).toContain(world.eventId);
    });

    // JRN-46 / 083 FR-018: URLs follow the new place, and the old ones stop answering.
    test('the URL of the space is rebuilt under the target top-level space and the old URL no longer resolves', async () => {
      expect(after.url).not.toBe(before.url);
      expect(after.url.startsWith(`/${world.targetL0.handle}/`)).toBe(true);
      expect(after.url.endsWith(`/${world.moved.handle}`)).toBe(true);
      expect(await urlState(after.url)).toEqual({ state: 'OK', node: world.moved.id });
      expect((await urlState(before.url)).state).toBe('NOT_FOUND');
    });

    test('the URL of the post is rebuilt and the old one no longer resolves', async () => {
      const postUrl = (await readPost(world.post!.id, ADMIN)).data!.post!.url!;
      expect(postUrl).not.toBe(postUrlBefore);
      expect(await urlState(postUrl)).toEqual({ state: 'OK', node: world.post!.id });
      expect((await urlState(postUrlBefore)).state).toBe('NOT_FOUND');
    });

    // JRN-48: "A moved Space gets the plans of a new Space".
    test('the space has the entitlements of a new subspace of its new parent', async () => {
      const fresh = await newSpace({ parent: world.destination });
      expect(names(after)).toEqual(names((await placementOf(fresh.id))!));
      expect(names(after).length).toBeGreaterThan(0);
    });

    if (shape === 'L1-to-L0') {
      // JRN-15: "The space goes with everything below it."
      test('the sub-subspace moved with its parent and keeps its level', async () => {
        const child = (await placementOf(world.child!.id))!;
        expect(child.parent?.id).toBe(world.moved.id);
        expect(child.depth).toBe(childBefore!.depth);
      });

      test('the URL of the sub-subspace is rebuilt under the target top-level space', async () => {
        const child = (await placementOf(world.child!.id))!;
        expect(child.url.startsWith(`${after.url}/`)).toBe(true);
        expect(await urlState(child.url)).toEqual({ state: 'OK', node: world.child!.id });
        expect((await urlState(childBefore!.url)).state).toBe('NOT_FOUND');
      });
    }
  });

// ── community ────────────────────────────────────────────────────────────────────────────────────────────────────

export const describeMoveCommunity = (title: string, shape: Shape) =>
  describe(title, () => {
    let world: World;
    let rolesBefore: Map<string, string[]>;
    let rolesAfter: Map<string, string[]>;
    let after: Placement;

    beforeAll(async () => {
      world = await buildWorld(shape);
      rolesBefore = await rolesOn(world.moved.id);
      const res = await move(world);
      expect(res.error, JSON.stringify(res.error)).toBeUndefined();
      rolesAfter = await rolesOn(world.moved.id);
      after = (await placementOf(world.moved.id))!;
    });

    test('precondition: the member, the lead and the admin held their roles before the move', () => {
      const { member, lead, admin, overlap } = world.people;
      expect(rolesBefore.get(member.id)).toEqual(['member']);
      expect(rolesBefore.get(lead.id)).toEqual(['lead', 'member']);
      // Where the moved space has a subspace, the admin administers that one too, which gives `inviter` on the space
      // above it (RS-32; server-go #106).
      expect(rolesBefore.get(admin.id)).toEqual(world.child ? ['admin', 'inviter', 'member'] : ['admin', 'member']);
      expect(rolesBefore.get(overlap.id)).toEqual(['member']);
    });

    // JRN-45: "A cross-L0 move removes all community roles of the moved Space".
    test('all members are removed from moved space', () => {
      expect(rolesAfter.has(world.people.member.id)).toBe(false);
      expect(after.memberCount).toBe(0);
    });

    test('all leads are removed from moved space', () => {
      expect(rolesAfter.has(world.people.lead.id)).toBe(false);
      expect(after.leads).toEqual([]);
    });

    // The key difference from a move inside one top-level space, where admins stay (JRN-41).
    test('all admins are removed from moved space', () => {
      expect(rolesAfter.has(world.people.admin.id)).toBe(false);
    });

    test('all member organizations are removed from moved space', () => {
      expect(rolesBefore.get(world.organization!.id)).toEqual(['member']);
      expect(rolesAfter.has(world.organization!.id)).toBe(false);
    });

    test('a member who is also in the target top-level space is removed like everyone else', () => {
      expect(rolesAfter.has(world.people.overlap.id)).toBe(false);
    });

    test('nobody holds a role on the moved space any more', () => {
      expect([...rolesAfter.keys()]).toEqual([]);
    });

    // 083 FR-004: "users are not transferred" — the former member is an outsider to the space now.
    test('a former member and a former admin can no longer open the space', async () => {
      expect(await placementOf(world.moved.id, world.people.member.actor)).toBeNull();
      expect(await placementOf(world.moved.id, world.people.admin.actor)).toBeNull();
    });

    test('the former members keep their roles in the top-level space they came from', async () => {
      const source = await rolesOn(world.sourceL0.id);
      expect(source.get(world.people.member.id)).toEqual(['member']);
      expect(source.get(world.people.sourceAdmin.id)).toEqual(['admin', 'member']);
    });

    if (shape === 'L1-to-L0') {
      // JRN-45: "… and of the sub-subspaces moved with it".
      test('L2 descendant members are also cleared', async () => {
        const child = await rolesOn(world.child!.id);
        expect(child.has(world.people.member.id)).toBe(false);
      });

      test('L2 descendant admins are also cleared', async () => {
        const child = await rolesOn(world.child!.id);
        expect(child.has(world.people.admin.id)).toBe(false);
        expect([...child.keys()]).toEqual([]);
      });
    }

    // JRN-45: "People can be invited and can apply again afterwards."
    test('a former member can be seated again once they are in the new parent', async () => {
      const { member } = world.people;
      await seat(member, world.chainAfter);
      await addToSubspace(world.moved.id, member.id, [], ADMIN);
      expect((await rolesOn(world.moved.id)).get(member.id)).toEqual(['member']);
      expect((await placementOf(world.moved.id, member.actor))?.membership?.roles).toEqual(['member']);
    });
  });

// ── pending invitations and applications ─────────────────────────────────────────────────────────────────────────

export const describeMoveRequests = (title: string, shape: Shape) =>
  describe(title, () => {
    let world: World;

    beforeAll(async () => {
      world = await buildWorld(shape);
      const before = await requestsOn(world.moved.id);
      expect(before.find(r => r.id === world.invitationId)?.state).toBe('INVITED');
      expect(before.find(r => r.id === world.applicationId)?.state).toBe('NEW');
      const res = await move(world);
      expect(res.error, JSON.stringify(res.error)).toBeUndefined();
    });

    // JRN-45: "… and drops their pending invitations and applications."
    test('pending invitation is invalidated after cross-L0 move', async () => {
      const after = await requestsOn(world.moved.id);
      expect(after.find(r => r.id === world.invitationId)?.state).toBe('CANCELLED');
    });

    test('pending application is invalidated after cross-L0 move', async () => {
      const after = await requestsOn(world.moved.id);
      expect(after.find(r => r.id === world.applicationId)?.state).toBe('REJECTED');
    });

    // Server #5069: "stale invitations would break on accept" — the old invitation must not seat anyone.
    test('the invitee can no longer accept the old invitation', async () => {
      const res = await respondToRequest(world.invitationId!, RequestEvent.ACCEPT, world.people.invitee.actor);
      expect(res.error).toBeDefined();
      expect((await rolesOn(world.moved.id)).has(world.people.invitee.id)).toBe(false);
    });

    test('the old application can no longer be approved', async () => {
      const res = await respondToRequest(world.applicationId!, RequestEvent.APPROVE, ADMIN);
      expect(res.error).toBeDefined();
      expect((await rolesOn(world.moved.id)).has(world.people.applicant.id)).toBe(false);
    });

    test('new invitation can be created after move', async () => {
      const newcomer = await plainUser('move-newcomer');
      await seat(newcomer, world.chainAfter);
      const sent = await invite(world.moved.id, { actors: [newcomer.id], roles: ['member'] }, world.people.targetAdmin.actor);
      expect(sent.error, JSON.stringify(sent.error)).toBeUndefined();
      const request = sent.data!.invite[0].request!.id;

      const accepted = await respondToRequest(request, RequestEvent.ACCEPT, newcomer.actor);
      expect(accepted.error, JSON.stringify(accepted.error)).toBeUndefined();
      expect((await rolesOn(world.moved.id)).get(newcomer.id)).toEqual(['member']);
    });

    test('new application can be submitted and approved after move', async () => {
      const { applicant, targetAdmin } = world.people;
      await seat(applicant, world.chainAfter);
      const applied = await apply(world.moved.id, applicant.id, [], applicant.actor);
      expect(applied.error, JSON.stringify(applied.error)).toBeUndefined();
      const request = (await requestsOn(world.moved.id)).find(r => r.actor === applicant.id && r.state === 'NEW');
      expect(request).toBeDefined();

      const approved = await respondToRequest(request!.id, RequestEvent.APPROVE, targetAdmin.actor);
      expect(approved.error, JSON.stringify(approved.error)).toBeUndefined();
      expect((await rolesOn(world.moved.id)).get(applicant.id)).toEqual(['member']);
    });

    // 030 "recomputed eligibility": a former member who is not in the new top-level space is a stranger to it.
    test('a wiped former member who is not in the target top-level space cannot apply after the move', async () => {
      const { member } = world.people;
      expect((await apply(world.moved.id, member.id, [], member.actor)).error).toBeDefined();
      expect((await requestsOn(world.moved.id)).some(r => r.actor === member.id && r.state === 'NEW')).toBe(false);
    });
  });

// ── auto-invite ──────────────────────────────────────────────────────────────────────────────────────────────────

const invitedOn = async (space: string) => (await requestsOn(space)).filter(r => r.direction === 'OUTBOUND' && r.state === 'INVITED');

export const describeMoveAutoInvite = (title: string, shape: Shape) =>
  describe(title, () => {
    describe('auto-invite disabled', () => {
      let world: World;

      beforeAll(async () => {
        world = await buildWorld(shape);
        const res = await move(world, { autoInvite: false });
        expect(res.error, JSON.stringify(res.error)).toBeUndefined();
      });

      test('no invitations created when autoInvite is false', async () => {
        expect(await invitedOn(world.moved.id)).toEqual([]);
      });

      test('the member who is in both top-level spaces is not a member and has no way in', async () => {
        const overlap = await placementOf(world.moved.id, world.people.overlap.actor);
        expect(overlap?.membership?.roles ?? []).toEqual([]);
      });
    });

    describe('auto-invite enabled', () => {
      let world: World;
      // JRN-52: boundary — a message of exactly 500 characters is the longest accepted.
      const message = `Welcome back. ${'x'.repeat(486)}`;

      beforeAll(async () => {
        world = await buildWorld(shape);
        expect(message).toHaveLength(500);
        const res = await move(world, { autoInvite: true, message });
        expect(res.error, JSON.stringify(res.error)).toBeUndefined();
      });

      // 083 FR-011: the people who lost a role and are members of the target top-level space are invited back.
      test('auto-invite creates invitations for overlapping members', async () => {
        const invited = await invitedOn(world.moved.id);
        expect(invited.map(r => r.actor)).toContain(world.people.overlap.id);
        const invitation = invited.find(r => r.actor === world.people.overlap.id)!;
        expect(invitation.roles).toEqual(['member']);
      });

      test('former members who are not in the target top-level space are not invited', async () => {
        const invited = (await invitedOn(world.moved.id)).map(r => r.actor);
        const { member, lead, admin, invitee, applicant } = world.people;
        for (const person of [member, lead, admin, invitee, applicant]) expect(invited).not.toContain(person.id);
      });

      test('everyone who is invited is a member of the target top-level space', async () => {
        const invited = (await invitedOn(world.moved.id)).map(r => r.actor!);
        const target = await rolesOn(world.targetL0.id);
        expect(invited.length).toBeGreaterThan(0);
        for (const actor of invited) expect(target.get(actor) ?? []).toContain('member');
      });

      test('the invitation carries the message of the move', async () => {
        const invitation = (await invitedOn(world.moved.id)).find(r => r.actor === world.people.overlap.id)!;
        expect(invitation.message).toBe(message);
      });

      test('being invited does not make the former member a member yet', async () => {
        // An open invitation shows in the member list as "invitee" and nothing else.
        expect((await rolesOn(world.moved.id)).get(world.people.overlap.id)).toEqual(['invitee']);
        expect((await placementOf(world.moved.id, world.people.overlap.actor))?.membership?.roles ?? []).not.toContain('member');
      });

      test('accepting the invitation makes the former member a member again', async () => {
        const { overlap } = world.people;
        // Under a subspace the invitee must first be a member of that parent.
        await seat(overlap, world.chainAfter);
        const invitation = (await invitedOn(world.moved.id)).find(r => r.actor === overlap.id)!;
        const res = await respondToRequest(invitation.id, RequestEvent.ACCEPT, overlap.actor);
        expect(res.error, JSON.stringify(res.error)).toBeUndefined();
        expect((await rolesOn(world.moved.id)).get(overlap.id)).toEqual(['member']);
      });
    });

    // JRN-52: "The invitation message may be at most 500 characters." PHOENIX DEFECT (seen 2026-12-07 and again 2026-12-08 on
    // develop 78226a9): a message of 501 characters is accepted and the space moves.
    // Issue: alkem-io/server-go#208 (filed 2026-12-15).
    test.skip('a message of 501 characters is refused and nothing moves', async () => {
      const world = await buildWorld(shape, { community: false });
      const res = await move(world, { autoInvite: true, message: 'x'.repeat(501) });
      expect(errorCode(res)).toBe(PhoenixErrorCode.VALIDATION);
      expect((await placementOf(world.moved.id))!.parent?.id).not.toBe(world.destination);
    });
  });

// ── authorization ────────────────────────────────────────────────────────────────────────────────────────────────

export const describeMoveAuthorization = (title: string, shape: Shape) =>
  describe(title, () => {
    describe('who may move', () => {
      let world: World;
      let parentBefore: string;

      beforeAll(async () => {
        world = await buildWorld(shape);
        parentBefore = (await placementOf(world.moved.id))!.parent!.id;
        // The admin of the moving space is made admin of both top-level spaces too: even that is not enough.
        await seat(world.people.admin, [world.sourceL0], ['admin']);
        await seat(world.people.admin, [world.targetL0], ['admin']);
      });

      const refused = async (actor: Parameters<typeof move>[2]) => {
        expect(errorCode(await move(world, {}, actor))).toBe(PhoenixErrorCode.FORBIDDEN);
        expect((await placementOf(world.moved.id))!.parent?.id).toBe(parentBefore);
      };

      // JRN-44: "Only a Platform Resource Admin may convert or move a Space; everyone else is refused."
      test('Space Admin cannot execute cross-L0 move', async () => refused(world.people.admin.actor));
      test('the admin of the target top-level space cannot execute the move', async () => refused(world.people.targetAdmin.actor));
      test('Space Member cannot execute cross-L0 move', async () => refused(world.people.member.actor));
      test('Non-space member cannot execute cross-L0 move', async () => refused(world.people.outsider.actor));

      test.each([
        ['Platform Support', PlatformRole.SUPPORT],
        ['Platform Content Full Access', PlatformRole.CONTENT_FULL_ACCESS],
        ['Platform License Manager', PlatformRole.LICENSE_MANAGER],
        ['Platform Users Admin', PlatformRole.USERS_ADMIN],
      ])('%s cannot execute the move', async (_label, role) => refused((await platformUser('move-role', role)).actor));

      test('an anonymous request cannot execute the move', async () => {
        expect((await move(world, {}, 'anonymous')).error).toBeDefined();
        expect((await placementOf(world.moved.id))!.parent?.id).toBe(parentBefore);
      });

      describe('the Platform Resource Admin', () => {
        let targetAdminBefore: Placement | null;
        let sourceAdminBefore: Placement | null;

        beforeAll(async () => {
          targetAdminBefore = await placementOf(world.moved.id, world.people.targetAdmin.actor);
          sourceAdminBefore = await placementOf(world.moved.id, world.people.sourceAdmin.actor);
          const res = await move(world);
          expect(res.error, JSON.stringify(res.error)).toBeUndefined();
        });

        test('Platform Resource Admin can execute move', async () => {
          expect((await placementOf(world.moved.id))!.parent?.id).toBe(world.destination);
        });

        // JRN-50: the admins of the new top-level space administer the arrival; the old ones no longer do.
        test('authorization chain is rebuilt from the target: its admin now administers the moved space', async () => {
          expect(targetAdminBefore).toBeNull();
          const seen = await placementOf(world.moved.id, world.people.targetAdmin.actor);
          expect(seen?.can).toMatchObject({ read: true, update: true, manageMembers: true });
        });

        test('the admin of the source top-level space administered it before and cannot open it after', async () => {
          expect(sourceAdminBefore?.can).toMatchObject({ read: true, update: true, manageMembers: true });
          expect(await placementOf(world.moved.id, world.people.sourceAdmin.actor)).toBeNull();
        });

        // JRN-44: "Every successful conversion or move is audited."
        test('the move is written to the audit trail, with who did it', async () => {
          const reader = await platformUser('move-audit', PlatformRole.AUDIT_READER);
          const rows = (await readAuditEntries({ subject: world.moved.id }, reader.actor)).data!.auditEntries.edges.map(e => e.node);
          expect(rows).toHaveLength(1);
          expect(rows[0]).toMatchObject({
            category: 'platform_resource',
            action: 'resource_moved',
            outcome: 'completed',
            initiator: { id: world.resourceAdmin.id },
          });
        });

        test('the refused attempts left no audit row', async () => {
          const reader = await platformUser('move-audit2', PlatformRole.AUDIT_READER);
          const rows = (await readAuditEntries({ initiator: world.people.admin.id }, reader.actor)).data!.auditEntries.edges
            .map(e => e.node)
            .filter(r => r.subjectId === world.moved.id && r.outcome === 'completed');
          expect(rows).toEqual([]);
        });
      });
    });

    describe('validation errors', () => {
      let world: World;

      beforeAll(async () => {
        world = await buildWorld(shape, { community: false });
      });

      test('cannot move to the parent it already has', async () => {
        const parent = (await placementOf(world.moved.id))!.parent!.id;
        expect(errorCode(await moveSpace(world.moved.id, parent, world.resourceAdmin.actor))).toBe(PhoenixErrorCode.VALIDATION);
      });

      test('cannot move with an unknown space id', async () => {
        expect((await moveSpace(UNKNOWN_ID, world.destination, world.resourceAdmin.actor)).error).toBeDefined();
      });

      test('cannot move with an unknown target id; the space stays', async () => {
        const parent = (await placementOf(world.moved.id))!.parent!.id;
        expect((await moveSpace(world.moved.id, UNKNOWN_ID, world.resourceAdmin.actor)).error).toBeDefined();
        expect((await placementOf(world.moved.id))!.parent?.id).toBe(parent);
      });

      test('cannot move a top-level space under another space', async () => {
        expect((await moveSpace(world.sourceL0.id, world.destination, world.resourceAdmin.actor)).error).toBeDefined();
        expect((await placementOf(world.sourceL0.id))!.parent ?? null).toBeNull();
      });

      // JRN-51: a URL name must be free among the new siblings.
      test('a URL name that is taken under the new parent is refused and nothing moves', async () => {
        const twin = await newSpace({ parent: world.destination });
        const parentOfMoved = (await placementOf(world.moved.id))!.parent!.id;
        // A second space with the twin's handle, under the source parent.
        const created = await createSpace({ parent: parentOfMoved, handle: twin.handle, displayName: `Clash ${twin.handle}` }, ADMIN);
        expect(created.error, JSON.stringify(created.error)).toBeUndefined();
        const clash = { id: created.data!.createSpace.node.id };

        expect(errorCode(await moveSpace(clash.id, world.destination, world.resourceAdmin.actor))).toBe(PhoenixErrorCode.CONFLICT);
        expect((await placementOf(clash.id))!.parent?.id).toBe(parentOfMoved);
      });
    });

    // JRN-49: who can see the space is worked out again from its new parents.
    describe('privacy recompute (anonymous access)', () => {
      describe('public source → private destination revokes anonymous read', () => {
        let world: World;

        beforeAll(async () => {
          world = await buildWorld(shape, { community: false, sourceAudience: 'PUBLIC', targetAudience: 'RESTRICTED' });
          // The whole source chain is public; the moving space keeps its own setting through the move.
          for (const space of world.chainBefore) await setSpaceAudience(space.id, 'PUBLIC' as any, ADMIN);
        });

        test('anonymous can read the space BEFORE the move', async () => {
          expect((await placementOf(world.moved.id, 'anonymous'))?.can.read).toBe(true);
        });

        test('after the move anonymous access is revoked entirely, and a registered stranger is locked out too', async () => {
          expect((await move(world)).error).toBeUndefined();
          expect(await placementOf(world.moved.id, 'anonymous')).toBeNull();
          expect(await placementOf(world.moved.id, world.people.outsider.actor)).toBeNull();
          // Its own setting did not change: the lock comes from the new parents.
          expect((await placementOf(world.moved.id))!.audience).toBe('PUBLIC');
        });
      });

      describe('private source → public destination grants anonymous read', () => {
        let world: World;

        beforeAll(async () => {
          world = await buildWorld(shape, { community: false, sourceAudience: 'RESTRICTED', targetAudience: 'PUBLIC' });
          for (const space of world.chainBefore.slice(1)) await setSpaceAudience(space.id, 'PUBLIC' as any, ADMIN);
          for (const space of world.chainAfter) await setSpaceAudience(space.id, 'PUBLIC' as any, ADMIN);
        });

        test('anonymous has no access to the public space under a private parent BEFORE the move', async () => {
          expect((await placementOf(world.moved.id))!.audience).toBe('PUBLIC');
          expect(await placementOf(world.moved.id, 'anonymous')).toBeNull();
        });

        test('after the move anonymous can read (no stale lockout)', async () => {
          expect((await move(world)).error).toBeUndefined();
          expect((await placementOf(world.moved.id, 'anonymous'))?.can.read).toBe(true);
        });
      });
    });
  });

// ── rooms ────────────────────────────────────────────────────────────────────────────────────────────────────────

export const describeMoveRooms = (title: string, shape: Shape) =>
  describe(title, () => {
    let world: World;
    let commentsBefore: { sender: string; body: string }[];
    let updatesBefore: { sender: string; body: string }[];
    let eventsBefore: string[];

    beforeAll(async () => {
      world = await buildWorld(shape, { content: true });
      commentsBefore = await roomMessages(world.post!.room);
      updatesBefore = await roomMessages(world.updatesRoom!);
      eventsBefore = await eventIdsOf(world.moved.id);
      expect(commentsBefore.map(m => m.body)).toEqual(['comment by a member before the move', 'comment by the platform admin before the move']);
      // The member could write before the move.
      const res = await move(world);
      expect(res.error, JSON.stringify(res.error)).toBeUndefined();
    });

    // JRN-46: "comments with their authors".
    test('callout discussion room messages are preserved, with their authors', async () => {
      expect(await roomMessages(world.post!.room)).toEqual(commentsBefore);
      const post = (await readPost(world.post!.id, ADMIN)).data!.post!;
      expect(post.room!.messageCount).toBe(commentsBefore.length);
    });

    // JRN-53.
    test('updates room messages are preserved after the move', async () => {
      expect(updatesBefore.map(m => m.body)).toEqual(['update posted before the move']);
      expect(await roomMessages(world.updatesRoom!)).toEqual(updatesBefore);
    });

    test('calendar events are preserved after the move', async () => {
      expect(eventsBefore).toEqual([world.eventId]);
      expect(await eventIdsOf(world.moved.id)).toEqual(eventsBefore);
    });

    // 083 FR-004 downstream: a removed member loses the rooms too.
    test('former member cannot access moved space rooms', async () => {
      const { member } = world.people;
      const sent = await clientFor(member.actor).sendEvent(world.post!.room, 'm.room.message', { msgtype: 'm.text', body: 'after the move' });
      expect(sent.status).toBe(403);
      await expect(clientFor(member.actor).messages(world.post!.room)).rejects.toThrow('403');
      // Nothing was added by the refused attempt.
      expect(await roomMessages(world.post!.room)).toEqual(commentsBefore);
    });

    // JRN-53 / 083 FR-004. PHOENIX DEFECT (seen 2026-12-07 and again 2026-12-08 on develop 78226a9): the updates room of a subspace is
    // readable by any registered user who cannot read the space itself — a former member after the move, and equally
    // a user who never was a member, before it. The comment rooms refuse both (403 M_FORBIDDEN).
    test.skip('former member cannot read the updates of the moved space', async () => {
      await expect(clientFor(world.people.member.actor).messages(world.updatesRoom!)).rejects.toThrow('403');
      await expect(clientFor(world.people.outsider.actor).messages(world.updatesRoom!)).rejects.toThrow('403');
    });

    test('a member seated again after the move reads the whole history and can comment', async () => {
      const { member } = world.people;
      await seat(member, world.chainAfter);
      await addToSubspace(world.moved.id, member.id, [], ADMIN);
      expect(await roomMessages(world.post!.room, member.actor)).toEqual(commentsBefore);
      await clientFor(member.actor).sendMessage(world.post!.room, 'comment after coming back');
      expect((await roomMessages(world.post!.room)).map(m => m.body)).toEqual([...commentsBefore.map(m => m.body), 'comment after coming back']);
    });
  });
