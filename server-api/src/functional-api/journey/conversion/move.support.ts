/**
 * Fixtures for the move / promotion / conversion specs of this directory (journey knowledge JRN-35 … JRN-57).
 *
 * Phoenix has one intent for all of them — `moveSpace(id, parent, account, autoInvite, message)`
 * (FC-SPACE-MOVE-ANY-DEPTH) — so one fixture serves every legacy operation. A "world" is a source tree, a target
 * tree, the space that moves, and the people and content that let a case see what the move did:
 *
 *   source L0 ─ source L1 ─ source L2          target L0 ─ target L1
 *
 *   shape            what moves     where to                    legacy operation
 *   L1-to-L0         source L1      under target L0             moveSpaceL1ToSpaceL0
 *   L1-to-L2         source L1      under target L1             moveSpaceL1ToSpaceL2
 *   L2-to-L1         source L2      under target L1             moveSpaceL2ToSpaceL1
 *   promote-L1       source L1      the platform (top level)    convertSpaceL1ToSpaceL0
 *   up-L2            source L2      under its own source L0     convertSpaceL2ToSpaceL1
 *   down-L1          source L1      under a sibling L1          convertSpaceL1ToSpaceL2
 *
 * People on the space that moves: a member, a lead, an admin, and "overlap" — a member who is also a member of the
 * target L0. Around it: an invitee with a pending invitation, an applicant with a pending application, an admin of
 * the source L0, an admin of the target L0, an outsider, and an organisation that is a member. Content: a published post with two comments, a calendar
 * event and an updates message.
 *
 * Matrix: every client comes from `clientFor`, which keeps one client per actor — a new client per call runs the
 * platform admin into the server's limit of active chat clients ("too many active chat tabs").
 *
 * Every world builds its own spaces and users, so a file never depends on what another file moved.
 */
import {
  addToSpaceByInvitation,
  addToSubspace,
  apply,
  createOrganization,
  createPost,
  createSpace,
  execute,
  invite,
  matrixRoomId,
  moveSpace,
  PlatformRole,
  readMembers,
  readPost,
  readRequests,
  readSpacePlacement,
  RequestState,
  resolveUrl,
  setSpaceAudience,
  TestUser,
  TestUserManager,
  UniqueIDGenerator,
  updateSpaceSettings,
  type GraphqlActor,
} from '@alkemio/tests-lib';
import { clientFor } from '../../communications/conversations/conversation.request.params';
import { plainUser, platformUser, type Person } from '../../_support/platform-users';
import { createCalendarEventOnCalendar, getCalendarEvents } from '../../calendar/calendar.request.params';
import { updatesRoomOf } from '../../communications/communication.params';

export type Shape = 'L1-to-L0' | 'L1-to-L2' | 'L2-to-L1' | 'promote-L1' | 'up-L2' | 'down-L1';
export type AudienceName = 'PUBLIC' | 'RESTRICTED';
export type SpaceRef = { id: string; handle: string; displayName: string };

const ADMIN = TestUser.GLOBAL_ADMIN;

const SHAPES: Record<Shape, { moves: 'L1' | 'L2'; to: 'targetL0' | 'targetL1' | 'platform' | 'sourceL0' | 'siblingL1'; crossRoot: boolean; depthAfter: number }> = {
  'L1-to-L0': { moves: 'L1', to: 'targetL0', crossRoot: true, depthAfter: 1 },
  'L1-to-L2': { moves: 'L1', to: 'targetL1', crossRoot: true, depthAfter: 2 },
  'L2-to-L1': { moves: 'L2', to: 'targetL1', crossRoot: true, depthAfter: 2 },
  'promote-L1': { moves: 'L1', to: 'platform', crossRoot: false, depthAfter: 0 },
  'up-L2': { moves: 'L2', to: 'sourceL0', crossRoot: false, depthAfter: 1 },
  'down-L1': { moves: 'L1', to: 'siblingL1', crossRoot: false, depthAfter: 2 },
};

export const shapeOf = (shape: Shape) => SHAPES[shape];

export const uid = (prefix = 'mv') => `${prefix}${UniqueIDGenerator.getID()}`.toLowerCase();

let platformIdCache: string | undefined;
/** The platform's own id: the "parent" of a promotion to a top-level space. */
export const platformId = async (): Promise<string> => {
  if (!platformIdCache) {
    const res = await execute<any, any>('query MovePlatformId { config { platformId } }' as any, {}, 'anonymous');
    platformIdCache = res.data.config.platformId as string;
  }
  return platformIdCache!;
};

export const newSpace = async (where: { account: string } | { parent: string }, audience?: AudienceName): Promise<SpaceRef> => {
  const handle = uid();
  const displayName = `Move ${handle}`;
  const res = await createSpace({ ...where, handle, displayName }, ADMIN);
  if (res.error) throw new Error(`createSpace ${displayName}: ${JSON.stringify(res.error)}`);
  const id = res.data!.createSpace.node.id;
  if (audience) {
    const set = await setSpaceAudience(id, audience as any, ADMIN);
    if (set.error) throw new Error(`setSpaceAudience ${audience}: ${JSON.stringify(set.error)}`);
  }
  return { id, handle, displayName };
};

export type Placement = {
  id: string;
  handle: string;
  url: string;
  depth: number;
  sortOrder: number | null;
  audience: string | null;
  status: string;
  settings: Record<string, unknown> | null;
  memberCount: number | null;
  about: { displayName: string };
  host: { id: string } | null;
  parent: { id: string } | null;
  subspaces: { id: string }[] | null;
  leads: { id: string }[] | null;
  entitlements: { name: string }[];
  stages: { id: string; name: string; description: string | null; sortOrder: number; settings: Record<string, unknown> | null }[] | null;
  currentStage: { id: string } | null;
  membership: { roles: string[] } | null;
  can: { read: boolean; update: boolean; manageMembers: boolean };
};

/** The space as `actor` reads it; null when the actor may not read it. */
export const placementOf = async (id: string, actor: GraphqlActor = ADMIN): Promise<Placement | null> => {
  const res = await readSpacePlacement(id, actor);
  if (res.error) throw new Error(`read space ${id}: ${JSON.stringify(res.error)}`);
  return res.data!.node as any;
};

/** actor id → roles on the space, read by the platform admin. */
export const rolesOn = async (space: string): Promise<Map<string, string[]>> => {
  const res = await readMembers(space, ADMIN);
  if (res.error) throw new Error(`members of ${space}: ${JSON.stringify(res.error)}`);
  return new Map(res.data!.members.edges.map(e => [e.node.actor.id, [...e.node.roles].sort()]));
};

export type RequestRow = { id: string; direction: string; state: string; actor: string | undefined; roles: string[]; message: string | null };

/**
 * The requests of a space. Without `state` this is the default list, which leaves out cancelled and archived requests
 * (server-go#204); a closed request is read by naming its state.
 */
export const requestsOn = async (space: string, state?: RequestState): Promise<RequestRow[]> => {
  const res = await readRequests({ resource: space, state }, ADMIN);
  if (res.error) throw new Error(`requests of ${space}: ${JSON.stringify(res.error)}`);
  return res.data!.requests.edges.map(e => ({
    id: e.node.id,
    direction: e.node.direction as string,
    state: e.node.state as string,
    actor: e.node.actor?.id,
    roles: e.node.roles ?? [],
    message: e.node.message ?? null,
  }));
};

/** A cancelled invitation: gone from the default list of the space, and still on record as CANCELLED. */
export const expectInvitationCancelled = async (space: string, invitation: string): Promise<void> => {
  expect((await requestsOn(space)).map(r => r.id)).not.toContain(invitation);
  expect((await requestsOn(space, RequestState.Cancelled)).find(r => r.id === invitation)?.state).toBe('CANCELLED');
};

export const urlState = async (url: string): Promise<{ state: string; node: string | undefined }> => {
  const res = await resolveUrl(url, ADMIN);
  if (res.error) throw new Error(`resolve ${url}: ${JSON.stringify(res.error)}`);
  return { state: res.data!.resolve.state as string, node: res.data!.resolve.node?.id };
};

/** The text messages of a room with their senders, oldest first, read by `actor`. */
export const roomMessages = async (room: string, actor: GraphqlActor = ADMIN) =>
  (await clientFor(actor).messages(room, 100))
    .filter(e => e.type === 'm.room.message' && !e.unsigned?.redacted_because)
    .reverse()
    .map(e => ({ sender: e.sender as string, body: (e.content as any).body as string }));

/** Seats a user as member down a chain of spaces (top level first), with extra roles on the last one. */
export const seat = async (user: Person, chain: SpaceRef[], rolesOnLast: string[] = []) => {
  const [top, ...below] = chain;
  await addToSpaceByInvitation(top.id, { id: user.id, actor: user.actor }, below.length ? ['member'] : ['member', ...rolesOnLast], ADMIN);
  for (const [i, space] of below.entries()) {
    await addToSubspace(space.id, user.id, i === below.length - 1 ? rolesOnLast : [], ADMIN);
  }
};

export type World = {
  shape: Shape;
  resourceAdmin: Person;
  sourceL0: SpaceRef;
  sourceL1: SpaceRef;
  sourceL2?: SpaceRef;
  targetL0: SpaceRef;
  targetL1?: SpaceRef;
  /** The space that moves. */
  moved: SpaceRef;
  /** A space under the one that moves (only when a subspace with a sub-subspace moves). */
  child?: SpaceRef;
  /** The parent the space moves under (the platform id for a promotion). */
  destination: string;
  /** The spaces from the top down to the one that moves, before the move. */
  chainBefore: SpaceRef[];
  /** The spaces from the top down to the new parent (empty for a promotion). */
  chainAfter: SpaceRef[];
  /** A space that already sits under the destination (to compare order and entitlements with). */
  sibling?: SpaceRef;
  people: {
    member: Person;
    lead: Person;
    admin: Person;
    overlap: Person;
    invitee: Person;
    applicant: Person;
    outsider: Person;
    sourceAdmin: Person;
    targetAdmin: Person;
  };
  /** An organisation that is a member of the space that moves (set when the community is seated). */
  organization?: { id: string };
  invitationId?: string;
  applicationId?: string;
  post?: { id: string; displayName: string; room: string };
  eventId?: string;
  updatesRoom?: string;
};

export type WorldOptions = {
  sourceAudience?: AudienceName;
  targetAudience?: AudienceName;
  /** Seat the people and create the pending invitation and application (default true). */
  community?: boolean;
  /** Create the post with comments, the calendar event and the updates message (default false). */
  content?: boolean;
};

export const buildWorld = async (shape: Shape, options: WorldOptions = {}): Promise<World> => {
  const cfg = SHAPES[shape];
  const adminAccount = (await TestUserManager.user(ADMIN)).accountId;
  const resourceAdmin = await platformUser('move-ra', PlatformRole.RESOURCE_ADMIN);

  const sourceL0 = await newSpace({ account: adminAccount }, options.sourceAudience);
  const targetL0 = await newSpace({ account: adminAccount }, options.targetAudience);
  const sourceL1 = await newSpace({ parent: sourceL0.id });
  // A sub-subspace exists when it is the one that moves, and under a moving subspace whenever the depth allows it.
  const withL2 = cfg.moves === 'L2' || cfg.to === 'targetL0' || cfg.to === 'platform';
  const sourceL2 = withL2 ? await newSpace({ parent: sourceL1.id }) : undefined;

  let targetL1: SpaceRef | undefined;
  let destination: string;
  let chainAfter: SpaceRef[];
  let sibling: SpaceRef | undefined;
  switch (cfg.to) {
    case 'targetL0':
      destination = targetL0.id;
      chainAfter = [targetL0];
      sibling = await newSpace({ parent: targetL0.id });
      break;
    case 'targetL1':
      targetL1 = await newSpace({ parent: targetL0.id });
      destination = targetL1.id;
      chainAfter = [targetL0, targetL1];
      sibling = await newSpace({ parent: targetL1.id });
      break;
    case 'platform':
      destination = await platformId();
      chainAfter = [];
      break;
    case 'sourceL0':
      destination = sourceL0.id;
      chainAfter = [sourceL0];
      sibling = sourceL1;
      break;
    case 'siblingL1': {
      const siblingL1 = await newSpace({ parent: sourceL0.id });
      targetL1 = siblingL1;
      destination = siblingL1.id;
      chainAfter = [sourceL0, siblingL1];
      sibling = await newSpace({ parent: siblingL1.id });
      break;
    }
  }

  const moved = cfg.moves === 'L1' ? sourceL1 : sourceL2!;
  const child = cfg.moves === 'L1' ? sourceL2 : undefined;
  const chainBefore = cfg.moves === 'L1' ? [sourceL0, sourceL1] : [sourceL0, sourceL1, sourceL2!];

  const [member, lead, admin, overlap, invitee, applicant, outsider, sourceAdmin, targetAdmin] = await Promise.all(
    ['member', 'lead', 'admin', 'overlap', 'invitee', 'applicant', 'outsider', 'srcadmin', 'tgtadmin'].map(n => plainUser(`move-${n}`)),
  );
  const world: World = {
    shape,
    resourceAdmin,
    sourceL0,
    sourceL1,
    sourceL2,
    targetL0,
    targetL1,
    moved,
    child,
    destination,
    chainBefore,
    chainAfter,
    sibling,
    people: { member, lead, admin, overlap, invitee, applicant, outsider, sourceAdmin, targetAdmin },
  };

  if (options.community !== false) {
    await seat(member, chainBefore);
    await seat(lead, chainBefore, ['lead']);
    await seat(admin, chainBefore, ['admin']);
    await seat(overlap, chainBefore);
    await seat(overlap, [targetL0]);
    await seat(sourceAdmin, [sourceL0], ['admin']);
    await seat(targetAdmin, [targetL0], ['admin']);
    // An organisation as member: the platform admin created it, so the platform admin answers its invitation.
    const org = await createOrganization({ displayName: `Move org ${uid('org')}` }, ADMIN);
    if (org.error) throw new Error(`createOrganization: ${JSON.stringify(org.error)}`);
    world.organization = { id: org.data!.createOrganization.node.id };
    // An organisation gets a role by invitation on every level (a direct grant is for users only).
    for (const space of chainBefore) {
      await addToSpaceByInvitation(space.id, { id: world.organization.id, actor: ADMIN }, ['member'], ADMIN);
    }
    if (child) {
      await addToSubspace(child.id, member.id, [], ADMIN);
      await addToSubspace(child.id, admin.id, ['admin'], ADMIN);
    }
    // The invitee and the applicant are members of the parent, which is what lets them be invited or apply.
    const parentChain = chainBefore.slice(0, -1);
    await seat(invitee, parentChain);
    await seat(applicant, parentChain);
    const sent = await invite(moved.id, { actors: [invitee.id], roles: ['member'] }, ADMIN);
    if (sent.error) throw new Error(`invite to the moving space: ${JSON.stringify(sent.error)}`);
    world.invitationId = sent.data!.invite[0]?.request?.id;
    const policy = await updateSpaceSettings(moved.id, { membership_policy: 'applications' }, ADMIN);
    if (policy.error) throw new Error(`membership policy: ${JSON.stringify(policy.error)}`);
    const applied = await apply(moved.id, applicant.id, [], applicant.actor);
    if (applied.error) throw new Error(`apply to the moving space: ${JSON.stringify(applied.error)}`);
    world.applicationId = (await requestsOn(moved.id)).find(r => r.actor === applicant.id)?.id;
  }

  if (options.content) {
    const stage = (await placementOf(moved.id))!.stages![0].id;
    const displayName = `Kept ${uid('post')}`;
    const created = await createPost({ parent: moved.id, stage, displayName, publish: true }, ADMIN);
    if (created.error) throw new Error(`createPost: ${JSON.stringify(created.error)}`);
    const id = created.data!.createPost.node.id;
    const room = await matrixRoomId((await readPost(id, ADMIN)).data!.post!.room!.id);
    world.post = { id, displayName, room };
    const commenter = options.community !== false ? member.actor : ADMIN;
    await clientFor(commenter).sendMessage(room, 'comment by a member before the move');
    await clientFor(ADMIN).sendMessage(room, 'comment by the platform admin before the move');

    const event = await createCalendarEventOnCalendar(moved.id, {
      displayName: `Kept ${uid('event')}`,
      description: 'An event that must survive the move',
      startDate: new Date(Date.now() + 7 * 86_400_000).toISOString(),
      durationMinutes: 60,
      multipleDays: false,
      wholeDay: false,
    });
    if (event.error) throw new Error(`create event: ${JSON.stringify(event.error)}`);
    world.eventId = event.data!.createEventOnCalendar!.id;

    world.updatesRoom = await updatesRoomOf(moved, moved.displayName);
    await clientFor(ADMIN).sendMessage(world.updatesRoom, 'update posted before the move');
  }
  return world;
};

/** The move of a world, by its Platform Resource Admin unless another actor is given. */
export const move = (world: World, options: { autoInvite?: boolean; message?: string; account?: string } = {}, actor?: GraphqlActor) =>
  moveSpace(world.moved.id, world.destination, actor ?? world.resourceAdmin.actor, options);

export const eventIdsOf = async (space: string): Promise<string[]> => {
  const res = await getCalendarEvents(space);
  if (res.error) throw new Error(`events of ${space}: ${JSON.stringify(res.error)}`);
  return res.data!.lookup.space.collaboration.timeline.calendar.events.map(e => e.id).sort();
};
