// User Story 2 — Everything else keeps working (P1)
// workspace#077-richer-contributor-cards · client-web#10316
//
// Spec: agents-hq/specs/077-richer-contributor-cards/spec.md US2-AS1..AS6,
// FR-016, FR-032..FR-035.
//
// Self-seeded: one PUBLIC scenario space (and a PUBLIC subspace) with
// thirteen people — more than one page of nine — two leads, organizations and
// a virtual contributor. Expected counts and names come from the API, read as
// admin. Signed-in views use the harness personas `non.space` (non-member) and
// `space.admin` (member) without modifying them. The shipped flows (create,
// type switch, empty states, member view) stay in 0.1contributors-callout.spec.ts.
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
// (`git show HEAD:client-web/src/functional-e2e/contributors-callout/us2-nothing-else-changes.spec.ts`). Restore it when the gap closes.

import { test } from '@playwright/test';

test.describe('US2 — Everything else keeps working', () => {
  // PHOENIX GAP: contributor cards, counts and role labels are not served (ContributorsContent.contributors/counts always null); organizations and VCs cannot be created
  test.skip(true, 'PHOENIX GAP: contributor cards, counts and role labels are not served (ContributorsContent.contributors/counts always null); organizations and VCs cannot be created');

  test('US2-AS1 — type counts and the All / Lead / Member filter match the server, and Lead and Member partition the people', async () => {});
  test('US2-AS1 — paging: page 1 shows nine people, the next page the rest, none repeated and none missing', async () => {});
  test('US2-AS1 — search matches names only: Ada is found by name, a word that is only one of her tags finds nobody', async () => {});
  test('US2-AS1 — switching segment scopes the list; Virtual Contributors has no Map; List and Map toggle', async () => {});
  test('US2-AS3 / FR-034 — a contributor with none of the new values is a valid card of the same height; no card shows "undefined", "null", "Invalid Date" or "NaN"', async () => {});
  test('US2-AS5 — a post created before anyone viewed it is enriched without editing, and its edit form offers no new option', async () => {});
  test('US2-AS6 — the role label belongs to the post: Ada reads "Member" in the space and "Lead" in the subspace, and "Member" again after returning, without a reload', async () => {});
  test('US2-AS2 / FR-032 — under "members only" anonymous visitors and signed-in non-members get no People cards but enriched Organizations; a member sees People', async () => {});
  test("US2-AS4 / FR-016 — every card is found by the contributor's name as exactly one profile link, in the feed, the dialog and the map list", async () => {});
});
