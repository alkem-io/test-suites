/**
 * Functional API specs pinning the contributor-card-enrichment contract (workspace feature 077-richer-contributor-cards,
 * client-web#10316): the five additive `ContributorCollectionItem` fields — `tagline`, `tags`, `joinedDate`, `website`,
 * `associatesCount` — as delivered by `contributors(type)` on a CONTRIBUTORS callout.
 *
 * PHOENIX GAP: Phoenix's `ContributorsContent.contributors` is a plain `[Actor!]` (no enriched card): there is no
 * server-merged `tags` (FR-004 skills→keywords / keywords→capabilities merge, case-insensitive dedupe, blank drop), no
 * normalised `website`, no `joinedDate` month and no `associatesCount` on the card (phoenix schema posts.graphql
 * `ContributorsContent { settings, contributors: [Actor!], counts: [TypeCount!] }`). Organizations and virtual
 * contributors cannot be created either (no createOrganization / VC creation), so every organization / VC fixture is
 * unbuildable.
 *
 * PHOENIX DEFECT: on the local stack `post.content.contributors` and `.counts` are null for EVERY reader, the global
 * admin and the space admin included (sent `post(id){content{... on ContributorsContent{settings contributors{id}
 * counts{type count}}}}` on a published `contributors` post with `settings.types: [user, organization,
 * virtual_contributor]` in a space with members; came back `{"settings":{"view":"list","types":[…],
 * "default_type":"user"},"contributors":null,"counts":null}`), so no card can be read at all.
 */

describe('Contributor card enrichment — null matrix', () => {
  // PHOENIX GAP / DEFECT: see the file header (no enriched card; contributors null for every reader).
  test.skip('FR-028 — USER has no website/associatesCount, ORGANIZATION has no joinedDate and a numeric associatesCount, VIRTUAL_CONTRIBUTOR has all three null', () => {});
});

describe('Contributor card enrichment — tagline and tags (FR-004 as amended 2026-09-28)', () => {
  // PHOENIX GAP: no server-merged tags on the card; PHOENIX DEFECT: contributors null (file header).
  test.skip('US1-AS3 — a user gets skills then keywords merged, case-duplicates kept once with the first spelling, blank tags dropped, no cap', () => {});
  test.skip('US1-AS3 — a user with no skills gets the keywords', () => {});
  test.skip('D-EMPTY — a user with no tags gets an empty list, not null', () => {});
  test.skip('FR-001 — the tagline is trimmed; a whitespace-only or absent tagline is null', () => {});
  // PHOENIX GAP: organizations cannot be created.
  test.skip('US1-AS3 — an organization gets keywords then capabilities merged and deduplicated; capabilities alone are used when keywords are empty; none ⇒ []', () => {});
  // PHOENIX GAP: virtual contributors cannot be created.
  test.skip('US1-AS5 — a virtual contributor gets its tagline and keywords then capabilities merged (first spelling wins); an empty VC gets null and []', () => {});
});

describe('Contributor card enrichment — website', () => {
  // PHOENIX GAP: organizations cannot be created; no normalised website on the card.
  test.skip('US5 — a valid absolute URL passes through, spaced/upper-case is trimmed and otherwise kept, empty/hostile/schemeless are null', () => {});
});

describe('Contributor card enrichment — join month', () => {
  // PHOENIX GAP: no joinedDate on the card (SpaceMembership.joinedAt exists on User.memberships, not on the card);
  // PHOENIX DEFECT: contributors null (file header).
  test.skip('US4 — each member gets the first day (00:00 UTC) of the UTC month in which the member role was assigned', () => {});
});

describe('Contributor card enrichment — associates count', () => {
  // PHOENIX GAP: organizations cannot be created; no associatesCount on the card.
  test.skip('D-ZERO — an organization with no associates reports 0, and so does its profile metric', () => {});
  test.skip('US1-AS4 — adding N associates raises the count by exactly N', () => {});
  test.skip('FR-030 — every fixture organization reports the same number as its profile associates metric', () => {});
});
