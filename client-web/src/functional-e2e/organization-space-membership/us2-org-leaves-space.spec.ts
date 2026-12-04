// spec: client-web/src/functional-e2e/organization-space-membership/organization-space-membership-test-plan.md
// server-api coverage: server-api/src/functional-api/roleset/organization/organization-self-removal.it-spec.ts
//
// PHOENIX GAP: the organization Membership tab needs an organization holding Space roles, and organizations cannot be created.
// Evidence: phoenix internal/adapter/graphql/schema/actors.graphql:6 "createOrganization is deferred"; the
// scenario's organization is an empty placeholder (client-web/src/functional-e2e/helpers/scenario.helper.ts).
// The pre-port file is in git history (git show HEAD:client-web/src/functional-e2e/organization-space-membership/us2-org-leaves-space.spec.ts).

import { test } from '@playwright/test';

test.describe('Organization Membership tab — leave a Space', () => {
  test.skip(true, 'PHOENIX GAP: the organization Membership tab needs an organization holding Space roles, and organizations cannot be created');
  test('US2-AS1 Leave Subspace opens a destructive confirmation naming the Subspace', async () => {});
  test('US2-AS2 Cancel changes nothing', async () => {});
  test('US2-AS3 confirming leaves only the Subspace chosen', async () => {});
  test('US2-AS4 leaving the Space ends its Subspace memberships too', async () => {});
  test('US2-AS5 leaving a Space where the organization is Lead removes the Lead role too', async () => {});
  test('US2-AS6 a membership removed meanwhile reports an error, never success', async () => {});
  test('US2-AS7 a second submit is impossible while the leave is in flight', async () => {});
});
