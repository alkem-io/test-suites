// User Story 1: "Space admin invites an organization".
// server-api coverage: server-api/src/functional-api/roleset/invitations/invitation-organization.it-spec.ts
//   (AS7/AS8 are validation errors ONLY reachable through the API — the unified
//   invite dialog never offers an Admin role or a non-actor id for organizations —
//   so they are proven there, not re-driven through this browser walk.)
//
// PHOENIX GAP: inviting an organization to a Space needs an organization, and organizations cannot be created.
// Evidence: phoenix internal/adapter/graphql/schema/actors.graphql:6 "createOrganization is deferred"; the
// scenario's organization is an empty placeholder (client-web/src/functional-e2e/helpers/scenario.helper.ts).
// The pre-port file is in git history (git show HEAD:client-web/src/functional-e2e/organization-space-invitations/us1-invite-organization.spec.ts).

import { test } from '@playwright/test';

test.describe('US1-AS1 — permission gating (space admin half)', () => {
  test.skip(true, 'PHOENIX GAP: inviting an organization to a Space needs an organization, and organizations cannot be created');
  test('a Space admin who is not a platform admin can Invite Organisation; Add Organisation is never actionable', async () => {});
});

test.describe('US1-AS1 — permission gating (platform admin half)', () => {
  test.skip(true, 'PHOENIX GAP: inviting an organization to a Space needs an organization, and organizations cannot be created');
  test('a platform admin can Invite Organisation; Add Organisation is never actionable for anyone (workspace#027 Slice B)', async () => {});
});

test.describe('US1-AS2..AS9 — space admin invite walk', () => {
  test.skip(true, 'PHOENIX GAP: inviting an organization to a Space needs an organization, and organizations cannot be created');
  test('US1-AS2: inviting as Member produces "Invitation sent" and a Member-only pending row, not in the top pending table', async () => {});
  test('US1-AS2 (search exclusion fix): an organization that is already a granted Member of the Space is excluded from the invite dialog\'s organization search results', async () => {});
  test('US1-AS3: inviting a 3rd organization as Lead once both Lead slots are granted returns the Lead-limit outcome and creates nothing', async () => {});
  test('US1-AS4: inviting an organization that opted out returns the not-accepting outcome and creates nothing', async () => {});
  test('US1-AS5 (UI layer): an organization with an open invitation is excluded from the invite dialog\'s search results', async () => {});
  test('US1-AS5 (server safety net): re-inviting an already-Member or already-invited organization is idempotent — typed outcome, nothing created', async () => {});
  test('US1-AS6: revoking a pending organization invitation removes it from the Space list and from the org admin\'s pending invitations', async () => {});
  test('US1-AS9: typing in the search field above Member Organisations filters the list by name', async () => {});
});
