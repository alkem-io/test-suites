// Self-seeded fixture helpers for the feature 077 (richer contributor cards)
// acceptance walks. Everything is created through the API as the platform
// admin; no spec depends on data provisioned out of band, and none touches a
// shared persona's profile.
//
// Throwaway users are registered with a real Kratos identity (see
// `registerFixtureUser`), so they can JOIN the scenario Space; they are
// only ever *shown* on cards. Walks that need a signed-in viewer use the
// harness personas, which are never modified here.
//
// Phoenix (verified live 2026-12-07, local stack):
// - a Contributors callout is a `contributors` post whose settings are `{ types, default_type, view }`;
//   its ContributorsContent serves `counts` and `contributorDetails(actorType)` — the actor with its role
//   label ("lead" | "member") and, for users, the month they joined (first day, 00:00 UTC);
// - profiles are seeded with `updateActor` (about.tagline, about.location, fields.website) and `setLabels`
//   (users: skills, keywords; organizations: tags = keywords, capabilities; virtual contributors: keywords);
// - `createOrganization` and `createAgent` take a blueprint (lib `domain/organizations`). An agent's blueprint
//   must name an engine and a knowledge source, else `createAgent` answers NOT_FOUND;
// - a user enters a top-level space by invitation + acceptance and a subspace by a direct grant; an organization
//   and a virtual contributor enter by invitation, accepted by an admin of theirs (the platform admin here);
// - an associate enters an organization by invitation + acceptance (`setRoles` and `joinOrganization` answer
//   FORBIDDEN, even for the organization's admin);
// - PHOENIX GAP: nothing can be deleted. `cleanUp` removes the users' Kratos identities only.

import { expect } from '@playwright/test';
import {
  addToSpaceByInvitation,
  addToSubspace,
  Audience,
  createPost,
  invite,
  PostKind,
  readSpace,
  RequestEvent,
  respondToRequest,
  setLabels,
  setSpaceAudience,
  SpaceRole,
  TestUser,
  TestUserManager,
  updateActor,
  updateSpaceSettings,
  type GraphqlActor,
} from '@alkemio/tests-lib';
import {
  readContributorDetails,
  type ContributorActorType,
} from '@alkemio/tests-lib/domain/contributors-cards';
import {
  agentBlueprint,
  createAgent,
  createOrganizationOrFail,
  leaveRole,
} from '@alkemio/tests-lib/domain/organizations';
import { must } from '../helpers/lib-actor.helper';
import { addOrganizationAssociate } from '../helpers/organization.helper';
import { deleteFixtureUser, fixtureAccount, registerFixtureUser } from '../helpers/users.helper';

export type ContributorTypeName = 'USER' | 'ORGANIZATION' | 'VIRTUAL_CONTRIBUTOR';

/** The enrichment fields as the API delivers them — the oracle for the UI. */
export type ApiCard = {
  id: string;
  displayName: string;
  /** "lead" or "member". */
  roleLabel: string | null;
  tagline: string | null;
  /** The per-type tag lists merged as FR-004 asks; Phoenix serves the lists, the merge is the card's. */
  tags: string[] | null;
  /** Users only: the first day (UTC) of the month the membership was created in. */
  joinedDate: string | null;
  website: string | null;
  associatesCount: number | null;
  /** The contributor's profile path. */
  url: string | null;
};

type TagsetName = 'skills' | 'keywords' | 'capabilities';
export type ProfileSeed = {
  tagline?: string;
  tags?: Partial<Record<TagsetName, string[]>>;
  /**
   * City and country only. A caller cannot place a contributor on the map: since Phoenix Wave 2 (`31a2cee6`,
   * 2026-12-09) `updateActor` refuses `lat` / `lng` in `about.location` (VALIDATION) and sets them itself through
   * its geocoder (`GEOAPIFY_ENABLED`), which the local stack does not run.
   */
  location?: { city?: string; country?: string };
};
type ProfileOwner = 'user' | 'organization' | 'virtualContributor';

/** Throwaway users with a real Kratos identity (registered + verified through self-service). */
export { registerFixtureUser, deleteFixtureUser };

const ADMIN = TestUser.GLOBAL_ADMIN;

const PHOENIX_TYPE: Record<ContributorTypeName, ContributorActorType> = {
  USER: 'user',
  ORGANIZATION: 'organization',
  VIRTUAL_CONTRIBUTOR: 'virtual_contributor',
};

/** A tagset's label name per owner: an organization's keywords are its `tags`. */
const LABEL_NAME: Record<ProfileOwner, Partial<Record<TagsetName, string>>> = {
  user: { skills: 'skills', keywords: 'keywords' },
  organization: { keywords: 'tags', capabilities: 'capabilities' },
  virtualContributor: { keywords: 'keywords' },
};

/** Creates a published Contributors post (all three types, users first, list view) on a space. */
export const createContributorsCalloutViaApi = async (
  spaceId: string,
  displayName: string,
  settings: Record<string, unknown> = {}
): Promise<string> =>
  must(
    await createPost(
      {
        parent: spaceId,
        kind: PostKind.CONTRIBUTORS,
        displayName,
        settings: {
          types: ['user', 'organization', 'virtual_contributor'],
          default_type: 'user',
          view: 'list',
          ...settings,
        },
        publish: true,
      },
      ADMIN
    ),
    `createContributorsCallout(${displayName})`
  ).createPost.node.id;

/**
 * Public (PUBLIC) or restricted (PRIVATE) audience, and who may see the people of the space: everyone who can
 * read it (FOLLOW_SPACE_VISIBILITY) or its members only (MEMBERS_ONLY) — the `user_information_visibility`
 * space setting.
 */
export const setSpacePrivacy = async (
  spaceId: string,
  privacy: {
    mode?: 'PUBLIC' | 'PRIVATE';
    userInformationVisibility?: 'FOLLOW_SPACE_VISIBILITY' | 'MEMBERS_ONLY';
  }
) => {
  if (privacy.mode) {
    must(
      await setSpaceAudience(spaceId, privacy.mode === 'PUBLIC' ? Audience.Public : Audience.Restricted, ADMIN),
      `setSpaceAudience(${spaceId})`
    );
  }
  if (privacy.userInformationVisibility) {
    must(
      await updateSpaceSettings(
        spaceId,
        { user_information_visibility: privacy.userInformationVisibility === 'MEMBERS_ONLY' ? 'members' : 'space' },
        ADMIN
      ),
      `user_information_visibility(${spaceId})`
    );
  }
};

/** FR-004: the lists in order, blanks dropped, duplicates (ignoring case) kept once at their first occurrence. */
export const mergeTags = (...lists: (string[] | undefined)[]): string[] => {
  const seen = new Set<string>();
  return lists
    .flatMap(list => list ?? [])
    .filter(tag => tag.trim() !== '')
    .filter(tag => !seen.has(tag.toLowerCase()) && Boolean(seen.add(tag.toLowerCase())));
};

const contributorsPost = async (calloutID: string, type: ContributorTypeName, reader: GraphqlActor) =>
  must(
    await readContributorDetails(calloutID, PHOENIX_TYPE[type], reader),
    `contributorDetails(${type}) of ${calloutID}`
  ).post;

/** The cards of one type as `reader` (default the platform admin) is served them — the API-side oracle. */
export const apiCards = async (
  calloutID: string,
  type: ContributorTypeName,
  reader: GraphqlActor = ADMIN
): Promise<ApiCard[]> =>
  ((await contributorsPost(calloutID, type, reader))?.content?.contributorDetails ?? []).map(
    ({ actor, roleLabel, joinedDate }) => ({
      id: actor.id,
      displayName: actor.about?.displayName ?? '',
      roleLabel,
      tagline: actor.about?.tagline ?? null,
      tags:
        type === 'USER'
          ? mergeTags(actor.skills, actor.keywords)
          : type === 'ORGANIZATION'
            ? mergeTags(actor.tags, actor.capabilities)
            : mergeTags(actor.keywords),
      joinedDate,
      website: actor.website ?? null,
      associatesCount: actor.associateCount ?? null,
      url: actor.url,
    })
  );

/** The post's own path (`/<space>/collaboration/<post>`): opening it shows the post in its dialog. */
export const calloutUrl = async (calloutID: string): Promise<string> => {
  const url = (await contributorsPost(calloutID, 'USER', ADMIN))?.url;
  if (!url) throw new Error(`post ${calloutID} has no url`);
  return url;
};

const isNotFound = (result: { error?: { errors?: unknown } }): boolean =>
  JSON.stringify(result.error?.errors ?? '').includes('NOT_FOUND');

/** Set tagline / location / tag lists on a user, organization or virtual contributor. */
export const setProfile = async (owner: ProfileOwner, id: string, seed: ProfileSeed) => {
  const about: Record<string, unknown> = {};
  if (seed.tagline !== undefined) about.tagline = seed.tagline;
  if (seed.location) about.location = seed.location;
  if (Object.keys(about).length) must(await updateActor(id, { about }, ADMIN), `updateActor(${owner} ${id})`);
  for (const [tagset, values] of Object.entries(seed.tags ?? {})) {
    const name = LABEL_NAME[owner][tagset as TagsetName];
    if (!name) throw new Error(`a ${owner} has no '${tagset}' tag list`);
    // The write is at times answered NOT_FOUND for an actor that was just updated (seen in two nightlies, cause not
    // traced; the same call passes a moment later), so that one answer is asked again until it changes. Any other
    // answer ends the wait at once and is judged below.
    let answer = await setLabels({ entity: id, name, values }, ADMIN);
    if (isNotFound(answer)) {
      await expect
        .poll(
          async () => {
            answer = await setLabels({ entity: id, name, values }, ADMIN);
            return isNotFound(answer);
          },
          { message: `setLabels(${owner} ${id}, ${name}) keeps answering NOT_FOUND`, timeout: 10_000 }
        )
        .toBe(false);
    }
    must(answer, `setLabels(${owner} ${id}, ${name})`);
  }
};

/** An organization's website is a field of the actor, not of its About; Phoenix stores it as sent. */
export const setOrganizationWebsite = async (id: string, website: string) =>
  updateActor(id, { fields: { website } }, ADMIN);

/** Invites `subjectId` to `resource` with `roles`; `accepter` accepts. */
const joinByInvitation = async (resource: string, subjectId: string, roles: string[], accepter: GraphqlActor) => {
  const [outcome] = must(await invite(resource, { actors: [subjectId], roles }, ADMIN), `invite ${subjectId}`).invite;
  const requestId = outcome?.request?.id;
  if (!requestId || outcome.outcome !== 'SENT') {
    throw new Error(`invite of ${subjectId} to ${resource}: outcome ${outcome?.outcome}`);
  }
  must(await respondToRequest(requestId, RequestEvent.ACCEPT, accepter), `accept invitation ${requestId}`);
};

/**
 * Owns the throwaway users a walk creates beyond its scenario, and creates its organizations and virtual
 * contributors (which stay: Phoenix deletes nothing).
 */
export class CardsFixture {
  private readonly users: string[] = [];

  /** @param runToken unique per run and part of every display name this fixture creates. */
  constructor(private readonly runToken: string) {}

  private requireToken(displayName: string) {
    if (!displayName.includes(this.runToken)) {
      throw new Error(`"${displayName}" must contain the run token ${this.runToken}`);
    }
  }

  private async register(displayName: string): Promise<{ id: string; actor: GraphqlActor }> {
    this.requireToken(displayName);
    const { id } = await registerFixtureUser(displayName);
    this.users.push(id);
    return { id, actor: { session: fixtureAccount(id)!.session } };
  }

  /** A user who is a member (plus `roles`) of `spaceId`: invited at the top level, granted directly below it. */
  async user(
    displayName: string,
    spaceId: string,
    seed?: ProfileSeed,
    roles: string[] = [SpaceRole.MEMBER]
  ): Promise<string> {
    const subject = await this.register(displayName);
    const space = must(await readSpace(spaceId, ADMIN), `space ${spaceId}`).node as { depth?: number } | null;
    if ((space?.depth ?? 0) === 0) {
      await addToSpaceByInvitation(spaceId, subject, roles, ADMIN);
    } else {
      await addToSubspace(spaceId, subject.id, roles, ADMIN);
    }
    if (seed) await setProfile('user', subject.id, seed);
    return subject.id;
  }

  /**
   * An organization that is a member of `spaceId`, with exactly `associates` associates platform-wide: the
   * creating admin's automatic associate role is removed and `associates` throwaway users are invited in.
   */
  async organization(
    displayName: string,
    handle: string,
    spaceId: string,
    options: { associates: number; website?: string; seed?: ProfileSeed }
  ): Promise<string> {
    this.requireToken(displayName);
    const { id } = await createOrganizationOrFail({ displayName }, ADMIN, handle.toLowerCase().slice(0, 24));
    await joinByInvitation(spaceId, id, [SpaceRole.MEMBER], ADMIN);
    const admin = await TestUserManager.user(ADMIN);
    must(await leaveRole(id, 'associate', ADMIN, admin.id), `remove creator associate on ${displayName}`);
    for (let i = 0; i < options.associates; i++) {
      await addOrganizationAssociate(id, await this.register(`${displayName} associate ${i}`));
    }
    if (options.website !== undefined) {
      must(await setOrganizationWebsite(id, options.website), `website of ${displayName}`);
    }
    if (options.seed) await setProfile('organization', id, options.seed);
    return id;
  }

  /** A virtual contributor on the platform admin's account that is a member of `spaceId`. */
  async virtualContributor(displayName: string, spaceId: string, seed?: ProfileSeed): Promise<string> {
    this.requireToken(displayName);
    const admin = await TestUserManager.user(ADMIN);
    const blueprint = agentBlueprint({ displayName });
    const [node] = blueprint.nodes as Record<string, unknown>[];
    node.data = { engine: 'expert', knowledge_source: 'none' };
    const id = must(await createAgent(admin.accountId, blueprint, ADMIN), `createAgent(${displayName})`).createAgent
      .node.id;
    await joinByInvitation(spaceId, id, [SpaceRole.MEMBER], ADMIN);
    if (seed) await setProfile('virtualContributor', id, seed);
    return id;
  }

  /** Removes the users' Kratos identities (PHOENIX GAP: the Alkemio users, organizations and VCs stay). */
  async cleanUp(): Promise<void> {
    const failures: string[] = [];
    for (const id of this.users.splice(0)) {
      try {
        await deleteFixtureUser(id);
      } catch (e) {
        failures.push(`user ${id}: ${String(e)}`);
      }
    }
    if (failures.length) throw new Error(`Cards fixture cleanup failed:\n${failures.join('\n')}`);
  }
}

/** First day (UTC) of the month of `d`, as the API delivers `joinedDate`. */
export const monthStartUtcIso = (d: Date): string =>
  new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)).toISOString();

/** "Oct 2026" for an ISO date, from its UTC year and month (D-UTC). */
export const monthYearLabel = (iso: string, locale = 'en-US'): string =>
  new Intl.DateTimeFormat(locale, {
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(iso));
