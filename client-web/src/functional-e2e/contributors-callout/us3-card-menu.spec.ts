// @forge-acceptance
//
// User Story 3 — Act from the card: view the profile or send a message
// (priority P2).
//
// Spec: the workspace feature spec (AS1..AS8)
// Contract: the workspace feature's contracts/crd-contributor-card.md §5
//
// Builds its own isolated scenario (space + base organisation + virtual
// contributor) via TestScenarioFactory rather than depending on the shared
// "Cards" fixture, so this file runs standalone. Deterministic selectors only
// (the page object's contract locators — `actionsButton`/`menuItem`/
// `websiteLink`/`contributorCard`); no fixed sleeps — every wait is an
// auto-retrying Playwright assertion or a real UI event
// (`context.waitForEvent('page')` for the new-tab check).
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
// (`git show HEAD:client-web/src/functional-e2e/contributors-callout/us3-card-menu.spec.ts`). Restore it when the gap closes.

import { test } from '@playwright/test';

test.describe('US3 — Act from the card (view profile / message)', () => {
  // PHOENIX GAP: contributor cards are not served (ContributorsContent.contributors/counts always null), so there is no card menu to act from; organizations and VCs cannot be created
  test.skip(true, 'PHOENIX GAP: contributor cards are not served (ContributorsContent.contributors/counts always null), so there is no card menu to act from; organizations and VCs cannot be created');

  test('US3-AS1 View Profile opens a new tab; the space page is unchanged', async () => {});
  test('US3-AS2 Message opens the 1:1 panel; reopening returns the same conversation', async () => {});
  test('US3-AS3 Message on an organisation: compose, discard-guard, failed send keeps the draft, send, discard', async () => {});
  test('US3-AS4 A Virtual Contributor card menu offers View Profile only', async () => {});
  test("US3-AS5 A viewer's own card never offers Message", async () => {});
  test('US3-AS6 Messaging a non-contactable recipient shows one friendly toast', async () => {});
  test('US3-AS8 No "Remove from Space" item on any card type, for the admin', async () => {});
  test('US3-AS5 A signed-out visitor never sees Message on any card', async () => {});
  test('US3-AS7 Keyboard-only: tab order, menu operation, focus return, no navigation', async () => {});
});
