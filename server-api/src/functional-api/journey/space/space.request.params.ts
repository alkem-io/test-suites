 
/**
 * Space (legacy "journey" L0/L1/L2) helpers over Phoenix.
 *
 * Phoenix has ONE space type: a subspace is a space with a parent (`createSpace({ parent })`). The space id is also
 * its community (roles are set on the space) and its callouts set (posts are created under it). `nameID` is the
 * space's `handle`. Every function returns the lib's `{ data } | { error }` result; the data is Phoenix-shaped
 * (`readSpace` → `data.node`, `createSpace` → `data.createSpace.node`, `listSpaces` → `data.spaces.edges[].node`).
 *
 * `deleteSpace` deletes one space (`deleteSpace(id)`, served since develop 3f4861a; a space with a live subspace is
 * refused with CONFLICT, so subspaces go first). A scenario's whole tree goes with `cleanUpBaseScenario`.
 *
 * `updateSpaceVisibility` changes a space's status (ACTIVE / DEMO / INACTIVE / ARCHIVED) with `setSpaceStatus(id, event)`.
 */
import {
  Audience,
  SpaceStatus,
  TestUser,
  TestUserManager,
  createSpace,
  deleteSpace as deleteSpaceInPhoenix,
  listSpaces,
  readSpace,
  resolveUrl,
  setSpaceAudience,
  setSpaceStatus,
  SpaceStatusEvent,
  unwrap,
  updateSpace,
  UniqueIDGenerator,
  type GraphqlActor,
  type GraphqlResult,
  type SpaceQuery,
} from '@alkemio/tests-lib';
import { SpacePrivacyMode, CommunityMembershipPolicy } from '@alkemio/tests-lib/legacy/scenario';

const uniqueId = UniqueIDGenerator.getID();

export const spaceName = `testEcoName${uniqueId}`;
export const spaceNameId = `testecoeid${uniqueId}`;

/** Legacy SpaceVisibility, as Phoenix's SpaceStatus. */
export const SpaceVisibility = {
  Active: SpaceStatus.Active,
  Demo: SpaceStatus.Demo,
  Inactive: SpaceStatus.Inactive,
  Archived: SpaceStatus.Archived,
} as const;
export type SpaceVisibility = (typeof SpaceVisibility)[keyof typeof SpaceVisibility];

/** Legacy SpaceSortMode, as the values of Phoenix's `sort_mode` setting. */
export const SpaceSortMode = { Alphabetical: 'alphabetical', Custom: 'custom' } as const;
export type SpaceSortMode = (typeof SpaceSortMode)[keyof typeof SpaceSortMode];

/** An error result for a capability Phoenix does not serve; the server is not called. */
export const phoenixGap = (what: string): GraphqlResult<never> => ({
  error: { status: 0, errors: [{ message: `PHOENIX GAP: ${what}`, code: 'PHOENIX_GAP' }] },
});

/** The account a persona creates top-level spaces on (its own; organizations cannot be created in Phoenix). */
export const accountOf = async (persona: TestUser = TestUser.GLOBAL_ADMIN): Promise<string> =>
  (await TestUserManager.user(persona)).accountId;

/**
 * Creates a top-level space on `accountID` (empty: the actor's own account). `addTutorialCallouts` is ignored:
 * Phoenix refuses `tutorials: true` until WP-W5 (FC-RF2-TUTORIALS-UNTIL-W5).
 */
export const createSpaceBasicData = async (
  spaceName: string,
  spaceNameId: string,
  accountID: string,
  _addTutorialCallouts = false,
  userRole: TestUser = TestUser.GLOBAL_ADMIN
) =>
  createSpace(
    {
      account: accountID || (await accountOf(userRole)),
      handle: spaceNameId,
      displayName: spaceName,
    },
    userRole
  );

export const createSpaceBasicDataOrFail = async (
  spaceName: string,
  spaceNameId: string,
  accountID: string,
  addTutorialCallouts = false,
  userRole: TestUser = TestUser.GLOBAL_ADMIN
): Promise<string> =>
  unwrap(
    await createSpaceBasicData(spaceName, spaceNameId, accountID, addTutorialCallouts, userRole),
    `create space ${spaceNameId}`
  ).createSpace.node.id;

/** Creates a top-level space, allows platform support as admin (as legacy did), and reads it back. */
export const createSpaceAndGetData = async (
  spaceName: string,
  spaceNameId: string,
  accountID: string,
  role: TestUser = TestUser.GLOBAL_ADMIN
) => {
  const id = await createSpaceBasicDataOrFail(spaceName, spaceNameId, accountID, false, role);
  unwrap(await updateSpace(id, { settings: { allow_platform_support_as_admin: true } }, role), `settings of ${id}`);
  return readSpace(id, role);
};

/** The Space face of a `readSpace` answer (the node narrowed to a space). */
export type SpaceNode = Extract<NonNullable<SpaceQuery['node']>, { handle: string }>;

/** The space node of a `readSpace` result, or undefined (error, null node, or not a space). */
export const spaceNodeOf = (res: GraphqlResult<SpaceQuery>): SpaceNode | undefined => {
  const node = res.data?.node;
  return node && 'handle' in node ? (node as SpaceNode) : undefined;
};

/** Reads a space and answers its Space face, or undefined when it is absent / unreadable to `actor`. */
export const readSpaceNode = async (id: string, actor: GraphqlActor = TestUser.GLOBAL_ADMIN) =>
  spaceNodeOf(await readSpace(id, actor));

/** A space by id: `data.node` (null when absent or unreadable, FC-D36). */
export const getSpaceData = (spaceId = spaceNameId, role: GraphqlActor = TestUser.GLOBAL_ADMIN) =>
  readSpace(spaceId, role);

/** Phoenix rooms are native Matrix rooms; the space read is what carries their ids. */
export const getSpaceCommunication = (spaceId = spaceNameId, role: GraphqlActor = TestUser.GLOBAL_ADMIN) =>
  readSpace(spaceId, role);

/** The spaces the actor may list (`data.spaces.edges[].node`); top-level ones by default, as legacy `spaces`. */
export const getSpacesData = (role: GraphqlActor = TestUser.GLOBAL_ADMIN) => listSpaces(role, { depths: [0] }, 500);

export const getSpacesCount = async () => {
  const res = await getSpacesData();
  return res.data?.spaces.totalCount ?? 0;
};

/** The actor's privileges on a space (legacy role-set privileges): `data.node.can.privileges`. */
export const getRoleSetUserPrivilege = (roleSetId: string, role: GraphqlActor = TestUser.GLOBAL_ADMIN) =>
  readSpace(roleSetId, role);

/** A space by its URL handle: `data.resolve` (state OK / NOT_FOUND / FORBIDDEN, `space`). */
export const getPrivateSpaceData = (nameId = spaceNameId, role: GraphqlActor = TestUser.GLOBAL_ADMIN) =>
  resolveUrl(`/${nameId}`, role);

export const spaceId = async (): Promise<string | undefined> => (await getSpaceData()).data?.node?.id;

/**
 * Deletes one space: `data.deleteSpace` names `deletedId` and the former `parent` (the platform for a top-level
 * space). A space with a live subspace is refused with CONFLICT (`deletePreflight` lists the blocker as
 * CHILD_SPACES): delete the subspaces first.
 */
export const deleteSpace = (spaceId: string, userRole: GraphqlActor = TestUser.GLOBAL_ADMIN) =>
  deleteSpaceInPhoenix(spaceId, userRole);

const STATUS_EVENT: Record<SpaceVisibility, string> = {
  [SpaceStatus.Active]: SpaceStatusEvent.Activate,
  [SpaceStatus.Demo]: SpaceStatusEvent.Demo,
  [SpaceStatus.Inactive]: SpaceStatusEvent.Deactivate,
  [SpaceStatus.Archived]: SpaceStatusEvent.Archive,
};
/**
 * Legacy adminUpdateSpaceVisibility, as Phoenix's `setSpaceStatus(id, event)` (schema/space_writes.graphql; a
 * top-level space only, under ACCOUNT_LICENSE_MANAGE): the event that leads to `visibility`. DEMO, INACTIVE and
 * ARCHIVED are reached by `demo`, `deactivate` and `archive` from any other status; ACTIVE by `restore` from ARCHIVED
 * and by `activate` from DEMO or INACTIVE, so the status is read first (as the platform admin persona, who reads an
 * archived space). No event leads from a status to itself: asking for the status the space already has is answered
 * by the server (an error result), not hidden here. Answers `data.setSpaceStatus { id status }`.
 */
export const updateSpaceVisibility = async (
  spaceId: string,
  visibility: SpaceVisibility,
  userRole: GraphqlActor = TestUser.GLOBAL_ADMIN
) => {
  let event: string = STATUS_EVENT[visibility];
  if (visibility === SpaceVisibility.Active) {
    const current = spaceNodeOf(await readSpace(spaceId, TestUser.GLOBAL_ADMIN))?.status;
    event = current === SpaceStatus.Archived ? SpaceStatusEvent.Restore : SpaceStatusEvent.Activate;
  }
  return setSpaceStatus(spaceId, event, userRole);
};

/** Renames a space's URL handle (legacy nameID): `updateSpace(handle)`. */
export const updateSpaceNameId = (spaceId: string, nameId: string, userRole: GraphqlActor = TestUser.GLOBAL_ADMIN) =>
  updateSpace(spaceId, { handle: nameId }, userRole);

export type LegacySettingsInput = {
  privacy?: { mode?: SpacePrivacyMode; allowPlatformSupportAsAdmin?: boolean };
  membership?: {
    allowSubspaceAdminsToInviteMembers?: boolean;
    policy?: CommunityMembershipPolicy;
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
  sortMode?: SpaceSortMode;
};

const MEMBERSHIP_POLICY: Record<string, string> = {
  OPEN: 'open',
  APPLICATIONS: 'applications',
  INVITATIONS: 'invitations',
};

/**
 * Legacy `updateSpaceSettings` sent the WHOLE settings tree with defaults filled in; this keeps those defaults and
 * maps them to Phoenix's settings JSON (snake_case). `privacy.mode` maps to the audience (PUBLIC / RESTRICTED) and
 * is applied first, through `setSpaceAudience`. Answers the `updateSpace` result.
 */
export const updateSpaceSettings = async (
  spaceID: string,
  settings?: LegacySettingsInput,
  userRole: GraphqlActor = TestUser.GLOBAL_ADMIN
) => {
  if (!spaceID) throw new Error('Space ID is required');
  const mode = settings?.privacy?.mode;
  if (mode) {
    const audience = String(mode).toUpperCase() === 'PUBLIC' ? Audience.Public : Audience.Restricted;
    const res = await setSpaceAudience(spaceID, audience, userRole);
    if (res.error) return res;
  }
  const c = settings?.collaboration;
  const json: Record<string, unknown> = {
    allow_platform_support_as_admin: settings?.privacy?.allowPlatformSupportAsAdmin ?? true,
    subspace_invites: settings?.membership?.allowSubspaceAdminsToInviteMembers ?? true,
    membership_policy: MEMBERSHIP_POLICY[String(settings?.membership?.policy ?? 'OPEN').toUpperCase()],
    allow_callouts: c?.allowMembersToCreateCallouts ?? false,
    allow_subspaces: c?.allowMembersToCreateSubspaces ?? false,
    inherit_membership: c?.inheritMembershipRights ?? true,
    events_from_subspaces: c?.allowEventsFromSubspaces ?? true,
    allow_guests: c?.allowGuestContributions ?? false,
    permissions: { members_video_call: c?.allowMembersToVideoCall ?? true },
  };
  if (settings?.sortMode !== undefined) json.sort_mode = settings.sortMode;
  return updateSpace(spaceID, { settings: json }, userRole);
};

/** About location (Phoenix `about.location` JSON). */
export const updateSpaceLocation = (
  spaceId: string,
  country?: string,
  city?: string,
  userRole: GraphqlActor = TestUser.GLOBAL_ADMIN
) => updateSpace(spaceId, { about: { location: { country, city } } }, userRole);

/** About display name and purpose (legacy why/who → the `core.purpose` facet). */
export const updateSpaceContext = (
  spaceId: string,
  displayName?: string,
  options?: { why?: string; who?: string },
  userRole: GraphqlActor = TestUser.GLOBAL_ADMIN
) =>
  updateSpace(
    spaceId,
    {
      about: {
        displayName,
        ...(options
          ? { facets: [{ namespace: 'core', name: 'purpose', value: { why: options.why ?? '', who: options.who ?? '' } }] }
          : {}),
      },
    },
    userRole
  );

const ALL_LISTED_STATUSES = [SpaceStatus.Archived, SpaceStatus.Active, SpaceStatus.Demo];

/** The spaces with `spaceId` among those in any listed status that the actor may see (`data.spaces.edges`). */
export const getSpacesFilteredByVisibilityWithAccess = (
  spaceId: string,
  userRole: GraphqlActor = TestUser.GLOBAL_ADMIN
) => listSpaces(userRole, { ids: [spaceId], status: ALL_LISTED_STATUSES });

export const getSpacesFilteredByVisibilityNoAccess = getSpacesFilteredByVisibilityWithAccess;

/**
 * The spaces of a given status the reader holds a role in. Phoenix filters by the VIEWER's membership only
 * (`SpaceFilter.membership`), so `actorID` must be the reader's own id.
 */
export const getUserRoleSpacesVisibility = async (
  _actorID: string,
  visibility: SpaceVisibility,
  userRole: GraphqlActor = TestUser.GLOBAL_ADMIN
) => listSpaces(userRole, { membership: true, status: [visibility] });
