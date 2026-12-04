// story: client-web#10300 "Organizations in Contributors manual selection"
// (client-web#10417, workspace#084). A Space admin can pick organisations as
// well as people in a Contributors post's Manual selection; the picker says
// which kind each result is; a chip shows the contributor's name, never an id;
// the type controls stay visible in custom mode; a selected contributor that
// left the community is relabelled "No longer available" and can be removed.
//
// The PR shipped with a human visual gate and no live-stack run. This file is
// that gate: one Space, one organisation member, one person member, one
// Contributors post created through the API, walked by the Space admin.
//
// Known debt ENG-084-01 (PR body): while the candidate query is in flight on a
// cold cache every chip reads "No longer available". Each chip assertion here
// first waits for a chip that MUST resolve (a current member) to show its
// name, so a stale-label assertion can never pass on the loading state.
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
// (`git show HEAD:client-web/src/functional-e2e/contributors-callout/us6-manual-org-selection.spec.ts`). Restore it when the gap closes.

import { test } from '@playwright/test';

test.describe('US6 — Organisations in Manual selection (client-web#10300)', () => {
  // PHOENIX GAP: organizations cannot be created (no createOrganization) and contributor cards are not served (ContributorsContent.contributors always null)
  test.skip(true, 'PHOENIX GAP: organizations cannot be created (no createOrganization) and contributor cards are not served (ContributorsContent.contributors always null)');

  test('US6-AS1 — Manual selection offers the organisation and the person, each labelled by kind; chips carry names; the type controls stay; the post renders exactly the two picked; the editor reopens with both', async () => {});
  test('US6-AS2 — an organisation that left the community reads "No longer available" on its chip, not an id, and is no longer rendered', async () => {});
  test('US6-AS3 — removing the stale chip and saving leaves only the person, on the post and on the server', async () => {});
});
