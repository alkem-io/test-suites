/**
 * Where a viewer stands towards a Space, and what joining would do, by the Space's membership setting
 * (`Space.membership { status request wouldJoin }`; server-go#158, release 87).
 *
 * Defect fixed by server-go#158: on a Space that takes applications only, asking what a direct join would do
 * (`wouldJoin`) answered an error, and the error blanked the viewer's whole standing — status and open request
 * with it. The About page reads all three in one go, so the page lost the "Apply" state. The fix: where a direct
 * join is not offered the preview is an empty list, and the standing stays readable.
 *
 * Rules: roleset knowledge RS-21 (a registered user can apply on a top-level Space set to "applications"), RS-22 (one
 * open request per person), RS-40 (an invitation tells the invitee which Spaces they will join), RS-45 (while an
 * invitation is pending the person cannot join directly).
 *
 * Decision table: membership setting (applications | open | invitations) x viewer (registered non-member | applicant
 * | invitee | signed-out visitor). The open Space is the control for the join preview and for the join itself. The
 * Space is public, so every viewer may read its About. Each case uses its own user.
 *
 * Subspaces (RS-68, RS-69): a direct join of a subspace also adds the viewer to every Space above it they are not
 * yet in, when those are public and let their subspace admins invite. The preview must name exactly those Spaces,
 * the top one first, because it is what the viewer agrees to.
 *
 * The offer itself (`Space.can { join apply }`). PRODUCT RULING (Quality Lead, 2026-12-16): "if a user is member or
 * has pending membership (application or invitation) to a space/subspace, he should not get apply/join." Decision
 * table: membership setting x standing (none | member | applicant | invitee).
 */
import {
  ANONYMOUS,
  apply,
  errorCode,
  execute,
  invite,
  joinSpace,
  PhoenixErrorCode,
  TestUser,
  TestUserManager,
  updateSpaceSettings,
  type GraphqlActor,
} from '@alkemio/tests-lib';
import { plainUser } from '../../_support/platform-users';
import { newSpace, seat, uid, type SpaceRef } from '../../journey/conversion/move.support';

const ADMIN = TestUser.GLOBAL_ADMIN;

const STANDING = `query Standing($id: UUID!) { node(id: $id) { ... on Space {
  membership { roles status request { id state wouldJoin { displayName url } } wouldJoin { displayName url } }
} } }`;

type Joining = { displayName: string; url: string };
type Standing = {
  roles: string[];
  status: string;
  request: { id: string; state: string; wouldJoin: Joining[] | null } | null;
  wouldJoin: Joining[];
};

/** The viewer's standing; fails the test when the read carries any error, which is the defect this file is about. */
const standingOf = async (space: SpaceRef, viewer: GraphqlActor): Promise<Standing> => {
  const res = await execute<any, any>(STANDING as any, { id: space.id }, viewer);
  expect(res.error, 'reading the standing').toBeUndefined();
  return res.data.node.membership;
};

type Policy = 'applications' | 'open' | 'invitations';
const spaceWith = async (membership_policy: Policy): Promise<SpaceRef> => {
  const space = await newSpace({ account: (await TestUserManager.user(ADMIN)).accountId }, 'PUBLIC');
  expect((await updateSpaceSettings(space.id, { membership_policy }, ADMIN)).error).toBeUndefined();
  return space;
};
const itself = (space: SpaceRef): Joining[] => [{ displayName: space.displayName, url: `/${space.handle}` }];
const NOBODY: Standing = { roles: [], status: 'NONE', request: null, wouldJoin: [] };

describe('a Space that takes applications only', () => {
  let space: SpaceRef;
  beforeAll(async () => {
    space = await spaceWith('applications');
  });

  test('a registered non-member reads their standing: not a member, no request, and a direct join adds them nowhere', async () => {
    const viewer = await plainUser(`preview-${uid()}`);
    expect(await standingOf(space, viewer.actor)).toEqual(NOBODY);
  });

  test('a signed-out visitor reads the same standing', async () => {
    expect(await standingOf(space, ANONYMOUS)).toEqual(NOBODY);
  });

  test('a direct join is refused and the standing is unchanged', async () => {
    const viewer = await plainUser(`preview-${uid()}`);
    expect(errorCode(await joinSpace(space.id, viewer.id, viewer.actor))).toBe(PhoenixErrorCode.NOT_FOUND);
    expect(await standingOf(space, viewer.actor)).toEqual(NOBODY);
  });

  test('after applying, the applicant reads "applied" with their own open application', async () => {
    const applicant = await plainUser(`preview-${uid()}`);
    const applied = await apply(space.id, applicant.id, [], applicant.actor);
    expect(applied.error).toBeUndefined();

    const standing = await standingOf(space, applicant.actor);
    expect(standing.roles).toEqual([]);
    expect(standing.status).toBe('APPLIED');
    expect(standing.request).toMatchObject({ id: applied.data!.apply.request!.id, state: 'NEW' });
  });

  test('an invited user reads "invited", and the invitation names the Space they would join', async () => {
    const invitee = await plainUser(`preview-${uid()}`);
    const sent = await invite(space.id, { actors: [invitee.id] }, ADMIN);
    expect(sent.error).toBeUndefined();

    const standing = await standingOf(space, invitee.actor);
    expect(standing.status).toBe('INVITED');
    expect(standing.request).toMatchObject({ id: sent.data!.invite[0].request!.id, state: 'INVITED' });
    expect(standing.request!.wouldJoin).toEqual(itself(space));
  });
});

describe('control: a Space anyone may join', () => {
  let space: SpaceRef;
  beforeAll(async () => {
    space = await spaceWith('open');
  });

  test('a registered non-member reads that a direct join adds them to this Space', async () => {
    const viewer = await plainUser(`preview-${uid()}`);
    expect(await standingOf(space, viewer.actor)).toEqual({ ...NOBODY, wouldJoin: itself(space) });
  });

  test('joining makes them a member, and no further join is previewed', async () => {
    const viewer = await plainUser(`preview-${uid()}`);
    expect((await joinSpace(space.id, viewer.id, viewer.actor)).error).toBeUndefined();
    expect(await standingOf(space, viewer.actor)).toEqual({ roles: ['member'], status: 'MEMBER', request: null, wouldJoin: [] });
  });
});

describe('a Space that takes invitations only', () => {
  test('a registered non-member reads their standing, and a direct join adds them nowhere', async () => {
    const space = await spaceWith('invitations');
    const viewer = await plainUser(`preview-${uid()}`);
    expect(await standingOf(space, viewer.actor)).toEqual(NOBODY);
  });
});

describe('subspaces: the preview names every Space a direct join would add the viewer to', () => {
  const OFFER = 'query Offer($id: UUID!) { node(id: $id) { ... on Space { can { join apply } } } }';
  const offerOf = async (space: SpaceRef, viewer: GraphqlActor) =>
    (await execute<any, any>(OFFER as any, { id: space.id }, viewer)).data.node.can as { join: boolean; apply: boolean };
  const names = (list: Joining[]) => list.map(s => s.displayName);

  /** A public top-level Space with an open subspace and an open sub-subspace under it. */
  const tree = async (root: { audience: 'PUBLIC' | 'RESTRICTED'; subspaceInvites: boolean }, policy: Policy = 'open') => {
    const l0 = await newSpace({ account: (await TestUserManager.user(ADMIN)).accountId }, root.audience);
    expect((await updateSpaceSettings(l0.id, { membership_policy: 'open', subspace_invites: root.subspaceInvites }, ADMIN)).error).toBeUndefined();
    const l1 = await newSpace({ parent: l0.id }, 'PUBLIC');
    expect((await updateSpaceSettings(l1.id, { membership_policy: policy, subspace_invites: true }, ADMIN)).error).toBeUndefined();
    const l2 = await newSpace({ parent: l1.id }, 'PUBLIC');
    expect((await updateSpaceSettings(l2.id, { membership_policy: policy }, ADMIN)).error).toBeUndefined();
    const parentMember = await plainUser(`preview-${uid()}`);
    await seat(parentMember, [l0]);
    return { l0, l1, l2, parentMember, outsider: await plainUser(`preview-${uid()}`) };
  };

  describe('every Space above is public and lets its subspace admins invite', () => {
    let world: Awaited<ReturnType<typeof tree>>;
    beforeAll(async () => {
      world = await tree({ audience: 'PUBLIC', subspaceInvites: true });
    });

    test('a member of the parent would join the subspace only', async () => {
      expect(names((await standingOf(world.l1, world.parentMember.actor)).wouldJoin)).toEqual([world.l1.displayName]);
    });

    test('somebody outside would join the top-level Space and the subspace, the top one first', async () => {
      const standing = await standingOf(world.l1, world.outsider.actor);
      expect(standing.wouldJoin).toEqual([...itself(world.l0), { displayName: world.l1.displayName, url: expect.stringContaining(world.l1.handle) }]);
    });

    test('on a sub-subspace the preview names all three for an outsider, and the two missing ones for a member of the top', async () => {
      expect(names((await standingOf(world.l2, world.outsider.actor)).wouldJoin)).toEqual([world.l0, world.l1, world.l2].map(s => s.displayName));
      expect(names((await standingOf(world.l2, world.parentMember.actor)).wouldJoin)).toEqual([world.l1, world.l2].map(s => s.displayName));
    });

    test('the join does what the preview said: the outsider is a member of each Space it named, and of no other', async () => {
      const joiner = await plainUser(`preview-${uid()}`);
      const previewed = names((await standingOf(world.l1, joiner.actor)).wouldJoin);
      expect(previewed).toEqual([world.l0.displayName, world.l1.displayName]);

      expect((await joinSpace(world.l1.id, joiner.id, joiner.actor)).error).toBeUndefined();

      expect((await standingOf(world.l0, joiner.actor)).status).toBe('MEMBER');
      expect((await standingOf(world.l1, joiner.actor)).status).toBe('MEMBER');
      expect((await standingOf(world.l2, joiner.actor)).status).toBe('NONE');
    });
  });

  test('the top-level Space does not let subspace admins invite: an outsider is offered nothing and would join nowhere; a member of the parent would join the subspace', async () => {
    const world = await tree({ audience: 'PUBLIC', subspaceInvites: false });

    expect(await standingOf(world.l1, world.outsider.actor)).toEqual(NOBODY);
    expect(await offerOf(world.l1, world.outsider.actor)).toEqual({ join: false, apply: false });
    expect(names((await standingOf(world.l1, world.parentMember.actor)).wouldJoin)).toEqual([world.l1.displayName]);
  });

  test('a private top-level Space: its member would join the two missing Spaces below; somebody outside cannot read the subspace at all', async () => {
    const world = await tree({ audience: 'RESTRICTED', subspaceInvites: true });

    expect(names((await standingOf(world.l2, world.parentMember.actor)).wouldJoin)).toEqual([world.l1, world.l2].map(s => s.displayName));
    const outside = await execute<any, any>(STANDING as any, { id: world.l2.id }, world.outsider.actor);
    expect(outside.data?.node ?? null).toBeNull();
  });

  test('a subspace that takes applications only: the standing is readable, apply is offered, and a direct join adds the viewer nowhere', async () => {
    const world = await tree({ audience: 'PUBLIC', subspaceInvites: true }, 'applications');
    for (const viewer of [world.parentMember, world.outsider]) {
      expect(await standingOf(world.l1, viewer.actor)).toEqual(NOBODY);
      expect(await offerOf(world.l1, viewer.actor)).toEqual({ join: false, apply: true });
    }
  });
});

describe('the offer to join or apply follows where the viewer already stands', () => {
  const OFFER = 'query Offer($id: UUID!) { node(id: $id) { ... on Space { can { join apply } } } }';
  type Standings = 'none' | 'member' | 'applicant' | 'invitee';
  const worlds = new Map<Policy, { space: SpaceRef; people: Record<Standings, Awaited<ReturnType<typeof plainUser>> | undefined> }>();

  const offerTo = async (policy: Policy, standing: Standings) => {
    const { space, people } = worlds.get(policy)!;
    const res = await execute<any, any>(OFFER as any, { id: space.id }, people[standing]!.actor);
    expect(res.error).toBeUndefined();
    return res.data.node.can as { join: boolean; apply: boolean };
  };

  beforeAll(async () => {
    for (const policy of ['applications', 'open', 'invitations'] as const) {
      const space = await spaceWith(policy);
      const [none, member, applicant, invitee] = await Promise.all(['n', 'm', 'a', 'i'].map(tag => plainUser(`offer-${policy.slice(0, 3)}-${tag}`)));
      await seat(member, [space]);
      // An application exists only where the Space takes applications.
      if (policy === 'applications') expect((await apply(space.id, applicant.id, [], applicant.actor)).error).toBeUndefined();
      expect((await invite(space.id, { actors: [invitee.id] }, ADMIN)).error).toBeUndefined();
      worlds.set(policy, { space, people: { none, member, invitee, applicant: policy === 'applications' ? applicant : undefined } });
    }
  });

  // Controls: somebody with no standing is offered what the Space's setting offers, and nothing else.
  test.each([
    ['applications', { join: false, apply: true }],
    ['open', { join: true, apply: false }],
    ['invitations', { join: false, apply: false }],
  ] as const)('control: on a Space set to "%s", somebody with no standing is offered %o', async (policy, offer) => {
    expect(await offerTo(policy, 'none')).toEqual(offer);
  });

  test.each([
    ['open', 'member'],
    ['invitations', 'member'],
    ['invitations', 'invitee'],
  ] as const)('on a Space set to "%s", a %s is not offered to apply', async (policy, standing) => {
    expect((await offerTo(policy, standing)).apply).toBe(false);
  });

  test.each([
    ['applications', 'member'],
    ['applications', 'applicant'],
    ['applications', 'invitee'],
    ['invitations', 'member'],
    ['invitations', 'invitee'],
  ] as const)('on a Space set to "%s", a %s is not offered to join', async (policy, standing) => {
    expect((await offerTo(policy, standing)).join).toBe(false);
  });

  // PHOENIX DEFECT against the ruling above (seen 2026-12-16 on develop 4298429): the offer follows the
  // Space's setting only and ignores the viewer's standing. On a Space set to "applications" a member, an applicant
  // and an invitee are all still offered "apply"; on an open Space a member and an invitee are still offered "join".
  // The calls behind the offers do look at the standing (the cases below), so the client shows an action that
  // cannot succeed. The web client is not affected: its button looks at the standing first. The same defect on
  // organisations is server-go#240.
  // Issue: alkem-io/server-go#285 (filed 2026-12-16, low priority).
  test.skip.each([
    ['applications', 'member', 'apply'],
    ['applications', 'applicant', 'apply'],
    ['applications', 'invitee', 'apply'],
    ['open', 'member', 'join'],
    ['open', 'invitee', 'join'],
  ] as const)('on a Space set to "%s", a %s is not offered to %s', async (policy, standing, action) => {
    expect((await offerTo(policy, standing))[action]).toBe(false);
  });

  // RS-22 and RS-45: the calls themselves refuse, whatever the offer says, and the standing does not change.
  test.each([
    ['member', 'MEMBER'],
    ['applicant', 'APPLIED'],
    ['invitee', 'INVITED'],
  ] as const)('on a Space set to "applications", an application by a %s is refused and they stay %s', async (standing, status) => {
    const { space, people } = worlds.get('applications')!;
    const person = people[standing]!;
    expect(errorCode(await apply(space.id, person.id, [], person.actor))).toBe(PhoenixErrorCode.CONFLICT);
    expect((await standingOf(space, person.actor)).status).toBe(status);
  });

  test('on an open Space, a direct join by an invitee is refused and the invitation stays pending', async () => {
    const { space, people } = worlds.get('open')!;
    const invitee = people.invitee!;
    expect(errorCode(await joinSpace(space.id, invitee.id, invitee.actor))).toBe(PhoenixErrorCode.CONFLICT);
    const standing = await standingOf(space, invitee.actor);
    expect(standing.status).toBe('INVITED');
    expect(standing.roles).not.toContain('member');
  });
});
