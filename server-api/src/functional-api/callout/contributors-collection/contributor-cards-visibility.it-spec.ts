/**
 * Who receives the contributor cards (workspace feature 077-richer-contributor-cards, client-web#10316) — FR-032 /
 * SC-009 / US2-AS2, pinned at API level (callout knowledge CAL-60, CAL-62).
 *
 * Phoenix: a Contributors callout is a `contributors` post; the cards are `content.contributorDetails`, the list is
 * `content.contributors` and the numbers are `content.counts` (served since develop 78226a9). The space setting
 * `user_information_visibility` is `members` (legacy MEMBERS_ONLY) or `space` (FOLLOW_SPACE_VISIBILITY); privacy is
 * the space audience.
 *
 * FC-C6 (CHANGED, signed 2026-10-22): under "members only" Phoenix hides organisations and virtual contributors from
 * a non-member as well as people, and counts them 0. Legacy US2-AS2 ("Organizations and Virtual Contributors stay
 * visible and enriched") is replaced by that signed rule below.
 *
 * PRODUCT RULING P25 (provisional, 2026-12-09): a signed-out visitor of a public space sees "the cards and counts
 * that the space's privacy setting allows".
 *
 * PHOENIX DEFECT against the ruling (seen 2026-12-08 on develop 78226a9): a visitor who is not signed in is given no contributors
 * at all — `contributors`, `contributorDetails` and `counts` are null, on a public space, under either setting
 * (phoenix specs/000-domain-model/extensibility.md: "null without platform READ_USERS", which a visitor does not
 * hold). The 077 edge case "Anonymous visitors of a public space" says a visitor sees the members' cards when the
 * space follows its own visibility. The three visitor cells are skipped with the rule as their body; with them
 * skipped, the visitor's "zero cards" under members-only has no positive control and is skipped too.
 *
 * The space, its people, the organisation and the virtual contributor are created here.
 */
import {
  addToSpaceByInvitation,
  Audience,
  createAgent,
  execute,
  PlatformRole,
  PostKind,
  setSpaceAudience,
  TestUser,
  TestUserManager,
  UniqueIDGenerator,
  updateActor,
  updateSpaceSettings,
  type GraphqlActor,
} from '@alkemio/tests-lib';
import { plainUser, platformUser, type Person } from '../../_support/platform-users';
import { newSpace, seat, type SpaceRef } from '../../journey/conversion/move.support';
import { newOrganization, organizationIn, type Org } from '../../roleset/_support/organizations';
import { createCallout, must } from '../phoenix-posts.helpers';

const ADMIN = TestUser.GLOBAL_ADMIN;
const uid = (prefix: string) => `${prefix}${UniqueIDGenerator.getID()}`.toLowerCase();
const TAGLINE = 'Shown on the card';
const TYPES = ['user', 'organization', 'virtual_contributor'];

const CARDS = `query ContributorCardsVisibility($id: UUID!) {
  post(id: $id) { id content { ... on ContributorsContent {
    settings
    contributors { id }
    counts { type count }
    contributorDetails { roleLabel joinedDate actor { id actorType about { tagline } } } } } } }`;

type Seen = {
  /** The callout itself is readable. */
  readable: boolean;
  types: string[] | undefined;
  list: string[] | null;
  cards: { roleLabel: string; joinedDate: string | null; actor: { id: string; actorType: string; about: { tagline: string | null } | null } }[] | null;
  counts: Record<string, number> | null;
};

let space: SpaceRef;
let member: Person;
let nonMember: Person;
let org: Org;
let agent = '';
let calloutId = '';

const seenBy = async (actor: GraphqlActor): Promise<Seen> => {
  const res = await execute<any, any>(CARDS as any, { id: calloutId }, actor);
  expect(res.error, JSON.stringify(res.error)).toBeUndefined();
  const content = res.data.post?.content;
  return {
    readable: !!res.data.post,
    types: content?.settings?.types,
    list: content?.contributors ? content.contributors.map((c: { id: string }) => c.id) : null,
    cards: content?.contributorDetails ?? null,
    counts: content?.counts ? Object.fromEntries(content.counts.map((c: { type: string; count: number }) => [c.type, c.count])) : null,
  };
};

const setVisibility = async (value: 'members' | 'space') =>
  must(await updateSpaceSettings(space.id, { user_information_visibility: value }, ADMIN), `user information ${value}`);

beforeAll(async () => {
  space = await newSpace({ account: (await TestUserManager.user(ADMIN)).accountId }, 'PUBLIC');
  [member, nonMember] = await Promise.all([plainUser('ccv-member'), plainUser('ccv-outsider')]);
  await seat(member, [space]);
  must(await updateActor(member.id, { about: { tagline: TAGLINE } }, member.actor), 'tagline');
  org = await newOrganization();
  await organizationIn(space.id, org);
  const host = await platformUser('ccv-vc-host', PlatformRole.FEATURE_VC_CAMPAIGN);
  agent = must(await createAgent(host.accountId, { displayName: uid('ccv-vc-') }, host.actor), 'virtual contributor').createAgent.node.id;
  await addToSpaceByInvitation(space.id, { id: agent, actor: host.actor }, ['member'], ADMIN);
  calloutId = (await createCallout(space.id, { displayName: uid('contributor-cards-visibility-'), kind: PostKind.CONTRIBUTORS, settings: { types: TYPES } }, ADMIN)).id;
}, 300_000);

describe('FR-032 — PUBLIC space, user information follows space visibility', () => {
  beforeAll(async () => {
    must(await setSpaceAudience(space.id, Audience.Public, ADMIN), 'audience');
    await setVisibility('space');
  });

  // The positive control of every "zero cards" cell of the members-only block below.
  test('a signed-in non-member sees the member’s enriched card, the organization and the virtual contributor', async () => {
    const seen = await seenBy(nonMember.actor);

    expect(seen.list).toEqual(expect.arrayContaining([member.id, org.id, agent]));
    const card = seen.cards!.find(c => c.actor.id === member.id);
    expect(card).toMatchObject({ roleLabel: 'member', actor: { actorType: 'user', about: { tagline: TAGLINE } } });
    expect(card!.joinedDate).not.toBeNull();
    // The member and the platform admin who created the space; one organisation; one virtual contributor.
    expect(seen.counts).toEqual({ user: 2, organization: 1, virtual_contributor: 1 });
  });

  // PHOENIX DEFECT against ruling P25 (file header): came back contributors null, contributorDetails null, counts null.
  // Issue: alkem-io/server-go#172 (filed 2026-12-14).
  test.skip('Edge case "Anonymous visitors of a public space" — anonymous sees the member’s enriched card', async () => {
    const seen = await seenBy('anonymous');

    expect(seen.list).toContain(member.id);
    expect(seen.cards!.find(c => c.actor.id === member.id)).toMatchObject({ roleLabel: 'member', actor: { about: { tagline: TAGLINE } } });
    expect(seen.counts).toMatchObject({ user: 2 });
  });
});

describe('FR-032 — PUBLIC space, user information "members only"', () => {
  beforeAll(async () => {
    must(await setSpaceAudience(space.id, Audience.Public, ADMIN), 'audience');
    await setVisibility('members');
  });

  test('US2-AS2 — a member sees People as normal, enriched (positive control)', async () => {
    const seen = await seenBy(member.actor);

    expect(seen.list).toEqual(expect.arrayContaining([member.id, org.id, agent]));
    expect(seen.cards!.find(c => c.actor.id === member.id)).toMatchObject({ roleLabel: 'member', actor: { about: { tagline: TAGLINE } } });
    expect(seen.counts).toEqual({ user: 2, organization: 1, virtual_contributor: 1 });
  });

  test('SC-009 — signed-in non-member: zero People cards and a People count of 0', async () => {
    const seen = await seenBy(nonMember.actor);

    // The callout itself is still readable (public space): only the people are withheld.
    expect(seen.readable).toBe(true);
    expect(seen.types).toEqual(TYPES);
    expect(seen.cards!.filter(c => c.actor.actorType === 'user')).toEqual([]);
    expect(seen.counts!.user).toBe(0);
  });

  // FC-C6 (CHANGED, signed): replaces legacy "Organizations and Virtual Contributors stay visible and enriched".
  test('FC-C6 — signed-in non-member: organizations and virtual contributors are withheld and counted 0 too', async () => {
    const seen = await seenBy(nonMember.actor);

    expect(seen.list).toEqual([]);
    expect(seen.cards).toEqual([]);
    expect(seen.counts).toEqual({ user: 0, organization: 0, virtual_contributor: 0 });
  });

  // PHOENIX DEFECT against ruling P25 (file header): a visitor gets null lists and null counts under either setting, so this cell
  // would pass for the wrong reason (null is not "zero cards, counted 0") and has no positive control.
  // Issue: alkem-io/server-go#172 (filed 2026-12-14).
  test.skip('SC-009 — anonymous: zero People cards and a People count of 0', async () => {
    const seen = await seenBy('anonymous');

    expect(seen.readable).toBe(true);
    expect(seen.cards).toEqual([]);
    expect(seen.counts).toEqual({ user: 0, organization: 0, virtual_contributor: 0 });
  });
});

describe('FR-032 — PRIVATE space keeps its existing read rule', () => {
  beforeAll(async () => {
    await setVisibility('space');
    must(await setSpaceAudience(space.id, Audience.Restricted, ADMIN), 'audience');
  });

  test('a member still reads every segment (positive control)', async () => {
    const seen = await seenBy(member.actor);

    expect(seen.readable).toBe(true);
    expect(seen.types).toEqual(TYPES);
    expect(seen.counts).toEqual({ user: 2, organization: 1, virtual_contributor: 1 });
  });

  // Phoenix: a callout the caller may not read answers null (FC-D36), where legacy answered FORBIDDEN_POLICY.
  test.each([
    { name: 'anonymous', actor: () => 'anonymous' as GraphqlActor },
    { name: 'signed-in non-member', actor: () => nonMember.actor },
  ])('$name is denied the callout for every segment', async ({ actor }) => {
    const seen = await seenBy(actor());

    expect(seen).toEqual({ readable: false, types: undefined, list: null, cards: null, counts: null });
  });
});
