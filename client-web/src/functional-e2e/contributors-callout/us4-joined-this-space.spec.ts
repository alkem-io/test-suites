// User Story 4 — See when a person joined this space (P2)
// workspace#077-richer-contributor-cards · client-web#10316
//
// Spec: agents-hq/specs/077-richer-contributor-cards/spec.md US4-AS1..AS5,
// FR-010..FR-013, FR-028/FR-029; decisions D-UTC, D-CACHE, D-RENDER.
//
// REMOVABLE: human gate G-1 drops User Story 4 (this file, the text key and
// the request selection) if the acceptance join-date check finds
// import-clustered dates.
//
// Self-seeded, no SQL. Every expected month has two oracles: the API's own
// `joinedDate`, and the UTC wall-clock window in which this file assigned the
// member role (independent of the server). A backdated membership (the spec's
// "31 October 2023 23:30 UTC" example) cannot be built from this repo, so the
// month-boundary and earliest-of-duplicates rules are recorded as not covered
// in the area test plan.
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
// (`git show HEAD:client-web/src/functional-e2e/contributors-callout/us4-joined-this-space.spec.ts`). Restore it when the gap closes.

import { test } from '@playwright/test';

test.describe('US4 — See when a person joined this space', () => {
  // PHOENIX GAP: contributor cards and their joined date are not served (ContributorsContent.contributors always null; joined date waits for S09)
  test.skip(true, 'PHOENIX GAP: contributor cards and their joined date are not served (ContributorsContent.contributors always null; joined date waits for S09)');

  test('US4-AS1 / FR-029 — the API month equals the UTC month the membership was created in, and the card reads "Joined this space <Mon yyyy>" with no icon', async () => {});
  test('US4-AS2 / FR-011 — devices at UTC−8, UTC and UTC+14 all read the same month, never a neighbouring one', async () => {});
  test("US4-AS3 / FR-010 — the month belongs to the post's own space: the subspace post shows the subspace membership month, and the parent's month is unchanged on return without a reload", async () => {});
  test('US4-AS4 / FR-012 — in Dutch the line reads "Lid van deze Space sinds <maand> <jaar>" for the same month, and switching back to English without a reload re-labels every card', async () => {});
  test('US4-AS5 / FR-028 — organization and virtual contributor cards carry no "Joined this space" line, and the API delivers no join date for them', async () => {});
});
