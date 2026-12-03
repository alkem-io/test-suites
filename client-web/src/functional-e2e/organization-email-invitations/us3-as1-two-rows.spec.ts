// US3-AS1 (review-fix walk): two open email invitations on one organization.
// Resend on row A and then, immediately, on row B must both dispatch (per-row
// in-flight state: A's pending request must not block B), +1 mail each; a second
// Resend on A inside the window shows an ERROR toast "Already resent recently".
//
// @forge-acceptance
//
// PHOENIX GAP: organization email invitations need an organization, and organizations cannot be created.
// Evidence: phoenix internal/adapter/graphql/schema/actors.graphql:6 "createOrganization is deferred"; the
// scenario's organization is an empty placeholder (client-web/src/functional-e2e/helpers/scenario.helper.ts).
// The pre-port file is in git history (git show HEAD:client-web/src/functional-e2e/organization-email-invitations/us3-as1-two-rows.spec.ts).

import { test } from '@playwright/test';

test.describe('us3-as1-two-rows', () => {
  test.skip(true, 'PHOENIX GAP: organization email invitations need an organization, and organizations cannot be created');
  test('US3-AS1: Resend A then B back-to-back dispatches both; a second Resend on A is an error toast', async () => {});
});
