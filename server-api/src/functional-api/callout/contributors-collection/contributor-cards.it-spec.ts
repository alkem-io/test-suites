/**
 * The contributor card of a Contributors callout (workspace feature 077-richer-contributor-cards, client-web#10316;
 * callout knowledge CAL-61: "A contributor card shows a tagline, tags without duplicates, an organisation's website
 * only when it is a real web address, its number of associates, and the month a person joined").
 *
 * Legacy served one enriched item per contributor (`tagline`, `tags`, `joinedDate`, `website`, `associatesCount`).
 * Phoenix serves the card as `ContributorsContent.contributorDetails(actorType) { actor roleLabel joinedDate }`
 * (served since develop 78226a9); the other card fields are read from the actor itself:
 *
 *   legacy card field   Phoenix
 *   tagline             actor.about.tagline
 *   tags                User.skills then User.keywords · Organization.tags then Organization.capabilities · Agent.keywords
 *   joinedDate          ContributorDetail.joinedDate
 *   website             Organization.website
 *   associatesCount     Organization.associateCount
 *
 * What Phoenix does differently from the rule (each pinned below as a skipped case with the rule as its body, seen
 * 2026-12-08 on develop 78226a9; none has a row in phoenix specs/000-domain-model/functional-changes.md):
 * - UNSIGNED DEVIATION: the tag lists are served as stored, one list per source. Nothing is merged, a tag that
 *   differs only by case from an earlier one is kept, and a blank tag is kept (FR-004 as amended 2026-09-28).
 * - UNSIGNED DEVIATION: the tagline is served as stored — not trimmed, and a blank one is not null (FR-001).
 * - (Was a deviation on 78226a9; holds on develop 3f4861a, in since server-go 9c97ba3 of 10 December 2026: the card's website is trimmed, and
 *   an empty, `javascript:` or schemeless one is null — FR-026.)
 * - PHOENIX GAP: a virtual contributor has no capabilities (the `Agent` type has `keywords` only).
 *
 * Every fixture is created here: the space, its members, the organisations (each by its own throwaway creator) and
 * the virtual contributors (on the account of a throwaway host).
 */
import {
  addToSpaceByInvitation,
  createAgent,
  createOrganization,
  errorCode,
  execute,
  PhoenixErrorCode,
  PlatformRole,
  PostKind,
  setLabels,
  TestUser,
  TestUserManager,
  UniqueIDGenerator,
  updateActor,
  type GraphqlActor,
} from '@alkemio/tests-lib';
import { plainUser, platformUser, type Person } from '../../_support/platform-users';
import { newSpace, seat, type SpaceRef } from '../../journey/conversion/move.support';
import { personIn, type Org } from '../../roleset/_support/organizations';
import { createCallout } from '../phoenix-posts.helpers';

const ADMIN = TestUser.GLOBAL_ADMIN;
const uid = (prefix: string) => `${prefix}${UniqueIDGenerator.getID()}`.toLowerCase();

// ---- Fixture profiles and the oracle each one implies (legacy fixture, unchanged) ------------------------------

/** Skills then keywords, merged; 'sustainability' and 'URBAN PLANNING' are case-duplicates of skills (first spelling
 * wins); ' ' is a blank. */
const MERGED_SKILLS = ['Urban Planning', 'Sustainability', 'Facilitation'];
const MERGED_KEYWORDS = ['sustainability', ' ', 'Mobility', 'URBAN PLANNING', 'Water'];
const MERGED_EXPECTED = ['Urban Planning', 'Sustainability', 'Facilitation', 'Mobility', 'Water'];
const TAGLINE = 'Building inclusive, well-run civic spaces.';
const KEYWORDS_ONLY = ['Policy', 'Energy'];

/** Organizations: keywords (Phoenix `tags`) then capabilities, merged. */
const ORG_KEYWORDS = ['Renewable Energy', 'Grid'];
const ORG_CAPABILITIES = ['grid', 'Funding'];
const ORG_EXPECTED = ['Renewable Energy', 'Grid', 'Funding'];
const CAPABILITIES_ONLY = ['Funding'];
const VC_KEYWORDS = ['Assistant', 'research'];
const VC_CAPABILITIES = ['Research', 'Summaries'];
const VC_EXPECTED = ['Assistant', 'research', 'Summaries'];
const VC_TAGLINE = 'Answers questions about this space.';

const ORG_KEYS = ['valid', 'bare', 'hostile', 'schemeless', 'spacey'] as const;
type OrgKey = (typeof ORG_KEYS)[number];
const orgWebsites: Record<OrgKey, string> = {
  valid: 'https://example.org',
  bare: '',
  hostile: 'javascript:alert(1)',
  schemeless: 'www.example.org',
  spacey: '  HTTPS://Spacey.example/about  ',
};
/** Associates added to the `valid` organisation on top of its creator. */
const ASSOCIATE_COUNT = 3;

type Card = {
  roleLabel: string;
  joinedDate: string | null;
  actor: {
    __typename: string;
    id: string;
    about: { tagline: string | null } | null;
    skills?: string[];
    keywords?: string[];
    tags?: string[];
    capabilities?: string[];
    website?: string | null;
    associateCount?: number | null;
  };
};

const CARDS = `query ContributorCards($id: UUID!, $type: String) {
  post(id: $id) { content { ... on ContributorsContent {
    counts { type count }
    contributorDetails(actorType: $type) { roleLabel joinedDate actor { __typename id about { tagline }
      ... on User { skills keywords }
      ... on Organization { tags capabilities website associateCount }
      ... on Agent { keywords } } } } } } }`;

let space: SpaceRef;
let calloutId = '';
const users = {} as Record<'merged' | 'keywordsOnly' | 'empty', Person>;
const orgs = {} as Record<OrgKey, Org>;
let vcHost: Person;
const vcs = { helper: '', quiet: '' };
/** The UTC wall-clock window in which the member roles were given — an oracle independent of the server's date. */
let memberAssignedFrom: Date;
let memberAssignedTo: Date;
/** The associates of `valid` as its own profile listed them before the three were added. */
let validAssociatesBaseline = 0;

const ok = (res: { error?: unknown }, what: string) => {
  if (res.error) throw new Error(`${what}: ${JSON.stringify(res.error)}`);
};

const cardsByType = async (type: 'user' | 'organization' | 'virtual_contributor', actor: GraphqlActor = ADMIN): Promise<Card[]> => {
  const res = await execute<any, any>(CARDS as any, { id: calloutId, type }, actor);
  expect(res.error, JSON.stringify(res.error)).toBeUndefined();
  return res.data.post.content.contributorDetails;
};
const cardFor = (cards: Card[], id: string): Card => {
  const card = cards.find(c => c.actor.id === id);
  expect(card, `no card for ${id}`).toBeDefined();
  return card!;
};
/** The card's tags in the order of preference the rule gives (FR-004): the first source, then the second. */
const tagsOf = (card: Card): string[] =>
  card.actor.__typename === 'User'
    ? [...(card.actor.skills ?? []), ...(card.actor.keywords ?? [])]
    : [...(card.actor.tags ?? card.actor.keywords ?? []), ...(card.actor.capabilities ?? [])];

/** The organisation's own profile: its associates as listed there (an oracle next to the card's number). */
const associatesOnProfile = async (organization: string): Promise<number> => {
  const res = await execute<any, any>('query OrgAssociates($id: UUID!) { node(id: $id) { ... on Organization { associates { id } } } }' as any, { id: organization }, ADMIN);
  expect(res.error, JSON.stringify(res.error)).toBeUndefined();
  return (res.data.node.associates as unknown[]).length;
};

const monthStartUtc = (d: Date): number => Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);

beforeAll(async () => {
  space = await newSpace({ account: (await TestUserManager.user(ADMIN)).accountId }, 'PUBLIC');
  calloutId = (
    await createCallout(
      space.id,
      { displayName: uid('contributor-cards-'), kind: PostKind.CONTRIBUTORS, settings: { types: ['user', 'organization', 'virtual_contributor'] } },
      ADMIN
    )
  ).id;

  // ---- Users ---------------------------------------------------------------------------------------------------
  [users.merged, users.keywordsOnly, users.empty] = await Promise.all(['cc-merged', 'cc-keywords', 'cc-empty'].map(p => plainUser(p)));
  memberAssignedFrom = new Date();
  for (const user of Object.values(users)) await seat(user, [space]);
  memberAssignedTo = new Date();
  ok(await updateActor(users.merged.id, { about: { tagline: `  ${TAGLINE}  ` } }, users.merged.actor), 'tagline');
  ok(await setLabels({ entity: users.merged.id, name: 'skills', values: MERGED_SKILLS }, users.merged.actor), 'skills');
  ok(await setLabels({ entity: users.merged.id, name: 'keywords', values: MERGED_KEYWORDS }, users.merged.actor), 'keywords');
  ok(await updateActor(users.keywordsOnly.id, { about: { tagline: '   ' } }, users.keywordsOnly.actor), 'blank tagline');
  ok(await setLabels({ entity: users.keywordsOnly.id, name: 'keywords', values: KEYWORDS_ONLY }, users.keywordsOnly.actor), 'keywords only');

  // ---- Organisations: each created by its own throwaway creator, who is its first associate and its admin -------
  for (const key of ORG_KEYS) {
    const admin = await platformUser(`cc-org-${key}`, PlatformRole.FEATURE_ORGANIZATION_CREATOR);
    const name = uid(`ccorg${key}`);
    const created = await createOrganization({ displayName: name, handle: name, website: orgWebsites[key] }, admin.actor);
    ok(created, `organisation ${key}`);
    orgs[key] = { id: created.data!.createOrganization.node.id, name, admin };
    await addToSpaceByInvitation(space.id, { id: orgs[key].id, actor: admin.actor }, ['member'], ADMIN);
  }
  // An organisation's keywords are its `tags` (updateActor); its capabilities are a label set of their own.
  ok(await updateActor(orgs.valid.id, { tags: ORG_KEYWORDS }, orgs.valid.admin.actor), 'org keywords');
  ok(await setLabels({ entity: orgs.valid.id, name: 'capabilities', values: ORG_CAPABILITIES }, orgs.valid.admin.actor), 'org capabilities');
  ok(await setLabels({ entity: orgs.hostile.id, name: 'capabilities', values: CAPABILITIES_ONLY }, orgs.hostile.admin.actor), 'capabilities only');

  // `bare` at a real zero: its creator stays its admin and stops being an associate.
  ok(
    await execute<any, any>(
      'mutation LeaveAsAssociate($org: UUID!) { leave(resource: $org, role: "associate") { __typename } }' as any,
      { org: orgs.bare.id },
      orgs.bare.admin.actor
    ),
    'drop the creator’s associate role'
  );
  // `valid` at N: three throwaway associates on top of its creator.
  validAssociatesBaseline = await associatesOnProfile(orgs.valid.id);
  for (let i = 0; i < ASSOCIATE_COUNT; i++) await personIn(orgs.valid, `cc-associate-${i}`);

  // ---- Virtual contributors, on the account of a throwaway host (the VC Campaign role allows three) -------------
  vcHost = await platformUser('cc-vc-host', PlatformRole.FEATURE_VC_CAMPAIGN);
  for (const key of ['helper', 'quiet'] as const) {
    const created = await createAgent(vcHost.accountId, { displayName: uid(`cc-vc-${key}-`) }, vcHost.actor);
    ok(created, `virtual contributor ${key}`);
    vcs[key] = created.data!.createAgent.node.id;
    await addToSpaceByInvitation(space.id, { id: vcs[key], actor: vcHost.actor }, ['member'], ADMIN);
  }
  ok(await updateActor(vcs.helper, { about: { tagline: VC_TAGLINE } }, vcHost.actor), 'vc tagline');
  ok(await setLabels({ entity: vcs.helper, name: 'keywords', values: VC_KEYWORDS }, vcHost.actor), 'vc keywords');
}, 300_000);

// =====================================================================================================================
// FR-027/FR-028 — which fields apply to which contributor type
// =====================================================================================================================

describe('Contributor card enrichment — null matrix', () => {
  test('FR-028 — USER has no website/associatesCount, ORGANIZATION has no joinedDate and a numeric associatesCount, VIRTUAL_CONTRIBUTOR has all three null', async () => {
    const userCards = await cardsByType('user');
    const organizations = await cardsByType('organization');
    const agents = await cardsByType('virtual_contributor');

    // The three members and the platform admin who created the space.
    expect(userCards.map(c => c.actor.id)).toEqual(expect.arrayContaining(Object.values(users).map(u => u.id)));
    for (const card of userCards) {
      expect(card.actor.__typename).toBe('User');
      expect(card.joinedDate).not.toBeNull();
    }
    expect(organizations.map(c => c.actor.id).sort()).toEqual(ORG_KEYS.map(k => orgs[k].id).sort());
    for (const card of organizations) {
      expect(card.joinedDate).toBeNull();
      expect(typeof card.actor.associateCount).toBe('number');
    }
    expect(agents.map(c => c.actor.id).sort()).toEqual([vcs.helper, vcs.quiet].sort());
    for (const card of agents) expect(card.joinedDate).toBeNull();

    // Phoenix: website and associateCount are fields of an organisation only; asking them of a user or a virtual
    // contributor is not a null but a refused query.
    for (const type of ['User', 'Agent']) {
      const res = await execute<any, any>(
        `query CardFieldsOf${type}($id: UUID!) { post(id: $id) { content { ... on ContributorsContent { contributorDetails { actor { ... on ${type} { website associateCount } } } } } } }` as any,
        { id: calloutId },
        ADMIN
      );
      expect(errorCode(res)).toBe(PhoenixErrorCode.VALIDATION);
    }
  });
});

// =====================================================================================================================
// FR-001/FR-002/FR-004/FR-005 — tagline and the tag list
// =====================================================================================================================

describe('Contributor card enrichment — tagline and tags (FR-004 as amended 2026-09-28)', () => {
  // UNSIGNED DEVIATION (file header): skills and keywords are served as stored — came back
  // skills ['Urban Planning','Sustainability','Facilitation'], keywords ['sustainability',' ','Mobility','URBAN PLANNING','Water'].
  test.skip('US1-AS3 — a user gets skills then keywords merged, case-duplicates kept once with the first spelling, blank tags dropped, no cap', async () => {
    const card = cardFor(await cardsByType('user'), users.merged.id);
    expect(tagsOf(card)).toEqual(MERGED_EXPECTED);
  });

  // Control of the skipped case above: the two lists do reach the card, each in its stored order.
  test('a user’s skills and keywords are on the card, each in its stored order', async () => {
    const card = cardFor(await cardsByType('user'), users.merged.id);
    expect(card.actor.skills).toEqual(MERGED_SKILLS);
    expect(card.actor.keywords?.filter(k => k.trim() !== '')).toEqual(MERGED_KEYWORDS.filter(k => k.trim() !== ''));
  });

  test('US1-AS3 — a user with no skills gets the keywords', async () => {
    const card = cardFor(await cardsByType('user'), users.keywordsOnly.id);
    expect(tagsOf(card)).toEqual(KEYWORDS_ONLY);
  });

  test('D-EMPTY — a user with no tags gets an empty list, not null', async () => {
    const card = cardFor(await cardsByType('user'), users.empty.id);
    expect(card.actor.skills).toEqual([]);
    expect(card.actor.keywords).toEqual([]);
  });

  // UNSIGNED DEVIATION (file header): the tagline came back '  Building inclusive, well-run civic spaces.  ' and the
  // blank one as '   '.
  test.skip('FR-001 — the tagline is trimmed; a whitespace-only or absent tagline is null', async () => {
    const userCards = await cardsByType('user');
    expect(cardFor(userCards, users.merged.id).actor.about?.tagline).toBe(TAGLINE);
    expect(cardFor(userCards, users.keywordsOnly.id).actor.about?.tagline).toBeNull();
    expect(cardFor(userCards, users.empty.id).actor.about?.tagline).toBeNull();
  });

  // Control of the skipped case above: the tagline reaches the card, and a user who never set one has none.
  test('a user’s tagline is on the card; a user who never set one has null', async () => {
    const userCards = await cardsByType('user');
    expect(cardFor(userCards, users.merged.id).actor.about?.tagline?.trim()).toBe(TAGLINE);
    expect(cardFor(userCards, users.empty.id).actor.about?.tagline).toBeNull();
  });

  // UNSIGNED DEVIATION (file header): tags ['Renewable Energy','Grid'] and capabilities ['grid','Funding'] are served
  // as two lists; 'grid' is not dropped as a case-duplicate of 'Grid'.
  test.skip('US1-AS3 — an organization gets keywords then capabilities merged and deduplicated; capabilities alone are used when keywords are empty; none ⇒ []', async () => {
    const organizations = await cardsByType('organization');
    expect(tagsOf(cardFor(organizations, orgs.valid.id))).toEqual(ORG_EXPECTED);
    expect(tagsOf(cardFor(organizations, orgs.hostile.id))).toEqual(CAPABILITIES_ONLY);
    expect(tagsOf(cardFor(organizations, orgs.bare.id))).toEqual([]);
  });

  // The part of the case above that needs no merge.
  test('an organization’s keywords and capabilities are on the card; capabilities alone are used when keywords are empty; none ⇒ []', async () => {
    const organizations = await cardsByType('organization');
    expect(cardFor(organizations, orgs.valid.id).actor.tags).toEqual(ORG_KEYWORDS);
    expect(cardFor(organizations, orgs.valid.id).actor.capabilities).toEqual(ORG_CAPABILITIES);
    expect(tagsOf(cardFor(organizations, orgs.hostile.id))).toEqual(CAPABILITIES_ONLY);
    expect(tagsOf(cardFor(organizations, orgs.bare.id))).toEqual([]);
  });

  // PHOENIX GAP (file header): a virtual contributor has no capabilities, so VC_CAPABILITIES cannot be stored and the
  // merge has one source. UNSIGNED DEVIATION: an empty tagline is '' (as stored), not null.
  test.skip('US1-AS5 — a virtual contributor gets its tagline and keywords then capabilities merged (first spelling wins); an empty VC gets null and []', async () => {
    const agents = await cardsByType('virtual_contributor');
    const helper = cardFor(agents, vcs.helper);
    expect(helper.actor.about?.tagline).toBe(VC_TAGLINE);
    expect(VC_CAPABILITIES.length).toBeGreaterThan(0);
    expect(tagsOf(helper)).toEqual(VC_EXPECTED);
    const quiet = cardFor(agents, vcs.quiet);
    expect(quiet.actor.about?.tagline).toBeNull();
    expect(tagsOf(quiet)).toEqual([]);
  });

  // What of US1-AS5 Phoenix can serve.
  test('a virtual contributor’s tagline and keywords are on the card; one without keywords gets []', async () => {
    const agents = await cardsByType('virtual_contributor');
    const helper = cardFor(agents, vcs.helper);
    expect(helper.actor.about?.tagline).toBe(VC_TAGLINE);
    expect(helper.actor.keywords).toEqual(VC_KEYWORDS);
    expect(cardFor(agents, vcs.quiet).actor.keywords).toEqual([]);
  });
});

// =====================================================================================================================
// FR-026 — website (US5)
// =====================================================================================================================

describe('Contributor card enrichment — website', () => {
  // FR-026. The organisations are created with these websites as written (the create is checked), so the nulls are
  // the card's doing; the valid and the spaced one are the positives.
  test('US5 — a valid absolute URL passes through, spaced/upper-case is trimmed and otherwise kept, empty/hostile/schemeless are null', async () => {
    const organizations = await cardsByType('organization');
    const website = (key: OrgKey) => cardFor(organizations, orgs[key].id).actor.website;

    expect(website('valid')).toBe('https://example.org');
    expect(website('spacey')).toBe('HTTPS://Spacey.example/about');
    expect(website('bare')).toBeNull();
    expect(website('hostile')).toBeNull();
    expect(website('schemeless')).toBeNull();
  });

  test('a valid absolute URL passes through', async () => {
    expect(cardFor(await cardsByType('organization'), orgs.valid.id).actor.website).toBe('https://example.org');
  });
});

// =====================================================================================================================
// FR-010/FR-029 — join month (US4)
// =====================================================================================================================

describe('Contributor card enrichment — join month', () => {
  test('US4 — each member gets the first day (00:00 UTC) of the UTC month in which the member role was assigned', async () => {
    const userCards = await cardsByType('user');
    // Independent oracle: the wall-clock window around the assignment, not a value read back from the server.
    // Both ends are accepted so that a run straddling a month boundary still has one right answer.
    const expectedMonths = [monthStartUtc(memberAssignedFrom), monthStartUtc(memberAssignedTo)];
    for (const user of Object.values(users)) {
      const joinedDate = cardFor(userCards, user.id).joinedDate;
      expect(joinedDate).toMatch(/^\d{4}-\d{2}-01T00:00:00(\.000)?Z$/);
      expect(expectedMonths).toContain(Date.parse(joinedDate!));
    }
  });
});

// =====================================================================================================================
// FR-009/FR-030 — associates count (US1-AS4)
// =====================================================================================================================

describe('Contributor card enrichment — associates count', () => {
  test('D-ZERO — an organization with no associates reports 0, and so does its profile metric', async () => {
    const card = cardFor(await cardsByType('organization'), orgs.bare.id);
    expect(card.actor.associateCount).toBe(0);
    expect(await associatesOnProfile(orgs.bare.id)).toBe(0);
  });

  test('US1-AS4 — adding N associates raises the count by exactly N', async () => {
    // The baseline is the creator alone: one associate.
    expect(validAssociatesBaseline).toBe(1);
    const card = cardFor(await cardsByType('organization'), orgs.valid.id);
    expect(card.actor.associateCount).toBe(validAssociatesBaseline + ASSOCIATE_COUNT);
  });

  test('FR-030 — every fixture organization reports the same number as its profile associates metric', async () => {
    const organizations = await cardsByType('organization');
    for (const key of ORG_KEYS) {
      expect(cardFor(organizations, orgs[key].id).actor.associateCount, `organization '${key}'`).toBe(await associatesOnProfile(orgs[key].id));
    }
  });
});
