// User Story 1 — Recognise a contributor from the card (P1)
// workspace#077-richer-contributor-cards · client-web#10316
//
// Spec: agents-hq/specs/077-richer-contributor-cards/spec.md US1-AS1..AS8,
// FR-001..FR-009, FR-014, FR-015, FR-034 (FR-003/FR-004 as amended
// 2026-09-28: one row of pills with a "+N" chip; tag lists merged).
// Contract: contracts/crd-contributor-card.md §4–§6.
//
// Self-seeded: one PUBLIC scenario space with its own throwaway users,
// organizations and virtual contributors, viewed anonymously (the spec's
// "any viewer"; anonymous visitors of a public space see enriched cards).
// Expected tag lists come from the API, which the API spec pins against the
// amended FR-004; this file proves the card renders them.
//
// PHOENIX GAP (evidence, 2026-12-03, local stack): a contributors post's ContributorsContent carries only
// `settings` — `contributors` and `counts` are always null, even for the hosting platform admin
// (phoenix internal/app/post_content.go `PostContributorsContent{Settings}`, resolver/posts.go:351;
// the phoenix client's ContributorCollectionConnector notes "contributors and counts stay null until
// the server declares them (FC-C6); role and joined date wait for S09"). No card is ever rendered.
// Seeding card content is not possible either: updateActor and setLabels answer UNAVAILABLE
// ("updateActor unavailable", "setLabels unavailable" in core logs), and organizations / virtual
// contributors cannot be created.
//
// The walk bodies were removed in the Phoenix port; the pre-port file is in git history
// (`git show HEAD:client-web/src/functional-e2e/contributors-callout/us1-card-content.spec.ts`). Restore it when the gap closes.

import { test } from '@playwright/test';

test.describe('US1 — Recognise a contributor from the card', () => {
  // PHOENIX GAP: contributor cards are not served (ContributorsContent.contributors/counts always null); profile seeding (updateActor/setLabels) UNAVAILABLE; organizations and VCs cannot be created
  test.skip(true, 'PHOENIX GAP: contributor cards are not served (ContributorsContent.contributors/counts always null); profile seeding (updateActor/setLabels) UNAVAILABLE; organizations and VCs cannot be created');

  test('US1-AS1 — a long tagline stops at two lines with a mark; one row of pills ends in "+N" counting the rest; one location row', async () => {});
  test('US1-AS2 — an empty user shows the italic fallback and no tag or location row; an empty organization and VC show no text row', async () => {});
  test('US1-AS3 — the card shows the merged, deduplicated tag list in order: skills then keywords for people, keywords then capabilities for organizations', async () => {});
  test('US1-AS4 — organizations read "N associates in this organization" with singular and zero forms, plus their tagline, tags and location', async () => {});
  test('US1-AS5 — a virtual contributor shows its tagline and tags, no location row and no bottom line', async () => {});
  test('FR-034 — no card in any segment shows "undefined", "null", "Invalid Date" or "NaN"', async () => {});
  test('US1-AS6 — cards in each segment share one height and one bottom-line offset at 1440, 768 and 390 px; the page never scrolls sideways', async () => {});
  test('US1-AS7 — at 1440 and 390 px the tagline stays at two lines and the over-long first tag is cut inside the card with a full-text tooltip', async () => {});
  test("US1-AS8 / FR-015 — the detail dialog and the map's \"No location data\" list carry the same rows and controls as the feed", async () => {});
  test('FR-015 — the callout deep link opens the dialog with the same rows as the feed', async () => {});
  test("FR-015 — a located contributor's map pin opens the same card rows as the list", async () => {});
  test('US1-AS7 / FR-003 — the tag row never wraps to a second line: overflow goes into the "+N" chip (1440 and 390 px)', async () => {});
});
