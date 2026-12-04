// Self-seeded fixture helpers for the feature 077 (richer contributor cards)
// acceptance walks. Everything is created through the API as the platform
// admin and removed again by `CardsFixture.cleanUp()`; no spec depends on data
// provisioned out of band, and none touches a shared persona's profile.
//
// Throwaway users are registered with a real Kratos identity (see
// `registerFixtureUser`), so they can JOIN the scenario Space; they are
// only ever *shown* on cards. Walks that need a signed-in viewer use the
// harness personas, which are never modified here.

import { addToSpaceByInvitation, addToSubspace, Audience, createPost, execute, PostKind, readSpace, setSpaceAudience, SpaceRole, TestUser, readContributorsOfPost, type GraphqlResult } from '@alkemio/tests-lib';
import { must } from '../helpers/lib-actor.helper';
import { deleteFixtureUser, fixtureAccount, registerFixtureUser } from '../helpers/users.helper';

// Phoenix port notes:
// - a Contributors callout is a `contributors` post whose settings are `{ types, default_type, view }`;
// - PHOENIX GAP: its ContributorsContent serves only `settings` — `contributors` and `counts` are always null
//   (phoenix internal/app/post_content.go, resolver/posts.go:351), so `apiCards` reads [] and no card renders;
// - PHOENIX GAP: profile seeding (tagline, tags, location) is impossible — updateActor and setLabels answer
//   UNAVAILABLE; organizations and virtual contributors cannot be created.

export type ContributorTypeName = 'USER' | 'ORGANIZATION' | 'VIRTUAL_CONTRIBUTOR';

/** The enrichment fields as the API delivers them — the oracle for the UI. */
export type ApiCard = {
  id: string;
  displayName: string;
  roleLabel: string | null;
  tagline: string | null;
  tags: string[] | null;
  joinedDate: string | null;
  website: string | null;
  associatesCount: number | null;
};

type TagsetName = 'skills' | 'keywords' | 'capabilities';
export type ProfileSeed = {
  tagline?: string;
  tags?: Partial<Record<TagsetName, string[]>>;
  location?: { city?: string; country?: string };
};

/** Throwaway users with a real Kratos identity (registered + verified through self-service). */
export { registerFixtureUser, deleteFixtureUser };

const PHOENIX_TYPE: Record<ContributorTypeName, string> = {
  USER: 'user',
  ORGANIZATION: 'organization',
  VIRTUAL_CONTRIBUTOR: 'virtual_contributor',
};

/** Creates a published Contributors post (all three types, users first, list view) on a space. */
export const createContributorsCalloutViaApi = async (spaceId: string, displayName: string): Promise<string> =>
  must(
    await createPost(
      {
        parent: spaceId,
        kind: PostKind.CONTRIBUTORS,
        displayName,
        settings: { types: ['user', 'organization', 'virtual_contributor'], default_type: 'user', view: 'list' },
        publish: true,
      },
      TestUser.GLOBAL_ADMIN
    ),
    `createContributorsCallout(${displayName})`
  ).createPost.node.id;

/** Public (PUBLIC) or restricted (PRIVATE) audience. PHOENIX GAP: `userInformationVisibility` has no setting. */
export const setSpacePrivacy = async (spaceId: string, privacy: { mode?: 'PUBLIC' | 'PRIVATE' }) => {
  if (!privacy.mode) return;
  must(
    await setSpaceAudience(spaceId, privacy.mode === 'PUBLIC' ? Audience.Public : Audience.Restricted, TestUser.GLOBAL_ADMIN),
    `setSpacePrivacy(${spaceId})`
  );
};

/**
 * The cards of one type, read as the platform admin — the API-side oracle. PHOENIX GAP: `contributors` is always
 * null today, so this answers []. Role label, tags, joined date, website and associates count are not on the
 * Phoenix card (null here).
 */
export const apiCards = async (calloutID: string, type: ContributorTypeName): Promise<ApiCard[]> => {
  const data = must(
    (await readContributorsOfPost(calloutID, TestUser.GLOBAL_ADMIN)) as unknown as GraphqlResult<{
      node: { content?: { contributors?: { id: string; actorType: string; about: { displayName: string | null; tagline: string | null } | null }[] | null } | null } | null;
    }>,
    `contributors of ${calloutID}`
  );
  return (data.node?.content?.contributors ?? [])
    .filter(c => c.actorType === PHOENIX_TYPE[type])
    .map(c => ({
      id: c.id,
      displayName: c.about?.displayName ?? '',
      roleLabel: null,
      tagline: c.about?.tagline ?? null,
      tags: null,
      joinedDate: null,
      website: null,
      associatesCount: null,
    }));
};

/** PHOENIX GAP: profile seeding answers UNAVAILABLE (updateActor / setLabels). */
export const setProfile = async (owner: string, id: string, _seed: ProfileSeed): Promise<never> => {
  throw new Error(`PHOENIX GAP: cannot seed the ${owner} profile ${id} (updateActor / setLabels UNAVAILABLE)`);
};

/**
 * Owns the throwaway users a walk creates beyond its scenario. Users join a top-level space by invitation +
 * acceptance (Phoenix admits no direct grant) and a subspace by a direct grant; organizations and VCs are a
 * PHOENIX GAP.
 */
export class CardsFixture {
  private readonly users: string[] = [];

  constructor(private readonly runToken: string) {}

  async user(displayName: string, spaceId: string, seed?: ProfileSeed, roles: string[] = [SpaceRole.MEMBER]): Promise<string> {
    if (!displayName.includes(this.runToken)) {
      throw new Error(`"${displayName}" must contain the run token ${this.runToken}`);
    }
    const { id } = await registerFixtureUser(displayName);
    this.users.push(id);
    const space = must(await readSpace(spaceId, TestUser.GLOBAL_ADMIN), `space ${spaceId}`).node as { depth?: number } | null;
    if ((space?.depth ?? 0) === 0) {
      await addToSpaceByInvitation(spaceId, { id, actor: { session: fixtureAccount(id)!.session } }, roles, TestUser.GLOBAL_ADMIN);
    } else {
      await addToSubspace(spaceId, id, roles, TestUser.GLOBAL_ADMIN);
    }
    if (seed) await setProfile('user', id, seed);
    return id;
  }

  /** PHOENIX GAP: organizations cannot be created (no createOrganization). */
  async organization(displayName: string): Promise<string> {
    throw new Error(`PHOENIX GAP: cannot create organization ${displayName}`);
  }

  /** PHOENIX GAP: virtual contributors cannot be created or made members. */
  async virtualContributorMember(vcId: string): Promise<void> {
    throw new Error(`PHOENIX GAP: cannot add virtual contributor ${vcId}`);
  }

  /** Removes the users' Kratos identities (PHOENIX GAP: the Alkemio users stay). */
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
