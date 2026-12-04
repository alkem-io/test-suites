// @forge-acceptance
//
// User Story 5 — Visit an organisation's website from its card
// (priority P3).
//
// Spec: the workspace feature spec (AS1..AS3)
// Contract: the workspace feature's contracts/crd-contributor-card.md §5
//
// The server normalises `website` before it ever reaches the client (trim,
// absent unless http/https — contract
// graphql-contributor-card-enrichment.md §2): a hostile `javascript:` value or
// a schemeless one is `null` on the wire, so the card component never even
// receives it. This suite proves the end-to-end behaviour through the real
// UI: the control renders only for organisations with a valid stored website,
// sits immediately before the "…" actions control, opens in an isolated new
// tab, and a hostile/absent/schemeless website never produces a control, a
// `javascript:` anchor, or an unexpected dialog anywhere on the page.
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
// (`git show HEAD:client-web/src/functional-e2e/contributors-callout/us5-organisation-website.spec.ts`). Restore it when the gap closes.

import { test } from '@playwright/test';

test.describe("US5 — Visit an organisation's website from its card", () => {
  // PHOENIX GAP: organizations cannot be created (no createOrganization) and contributor cards are not served (ContributorsContent.contributors always null)
  test.skip(true, 'PHOENIX GAP: organizations cannot be created (no createOrganization) and contributor cards are not served (ContributorsContent.contributors always null)');

  test('US5-AS1 — a valid https website renders an external-link control immediately before "…", opening an isolated new tab', async () => {});
  test('US5-AS2 — no website, a javascript: address and a schemeless address never render a control, execute, or leak a javascript: anchor', async () => {});
  test('US5-AS3 — a stored address with surrounding whitespace and an upper-case scheme renders the trimmed address', async () => {});
  test('US5 / FR-016 — an organisation card with a website control still exposes exactly one profile link (the name)', async () => {});
});
