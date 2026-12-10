// spec: client-web/src/functional-e2e/organization-space-membership/organization-space-membership-test-plan.md
// server-api coverage: server-api/src/functional-api/roleset/organization/organization-self-removal.it-spec.ts
//
// PHOENIX DEFECT (DEFECT-1): every case of this file walks Organization → Settings → Membership
// (/organization/<handle>/settings/membership), and every organization page and settings tab shows "Oops! Looks like
// something went wrong: unavailable": the client's NativeOrganizationProfile selects `can.invite`, which Phoenix
// answers UNAVAILABLE for an organization. Walked on the local stack 2026-12-07 (Phoenix 78226a9, client 60a2f211f)
// on a run-owned organization: settings/membership ended on the error page (`NativeOrganizationProfile:
// UNAVAILABLE`) for an organization admin and for a plain associate alike (US1-AS7's redirect to the public profile
// has no public profile to land on either).
// The stale reason is gone: organizations CAN be created now (createOrganization; helpers/organization.helper.ts),
// and Phoenix serves an organization's Space roles (`Organization.spacesMemberOf` / `spacesLed`,
// `members(space, actorType: organization)`); only the organization's pages do not render.
// The pre-port file is in git history (git show d0a79b7:client-web/src/functional-e2e/organization-space-membership/us1-membership-tab.spec.ts).

import { test } from '@playwright/test';

test.describe('Organization Membership tab — list, search, filter @forge-acceptance', () => {
  test.skip(
    true,
    'TEST NOT PORTED: organization pages open again since server-go 802cf14 (2026-12-10; DEFECT-1, Organization.can.invite, is fixed), but the body of this case has not been ported to Phoenix yet (alkem-io/test-suites#799)'
  );
  test('US1-AS1 tab lists the Space and Subspace memberships', async () => {});
  test('US1-AS2 search narrows by name and the filter splits Spaces from Subspaces', async () => {});
  test('US1-AS3 nothing matches → No memberships found, Clear Filters resets', async () => {});
  test('US1-AS6 View Space opens the Space', async () => {});
  test('US1-AS5 Lead role shows the Lead badge', async () => {});
  test('US1-AS4 organization with no memberships shows only the empty caption', async () => {});
  test('US1-AS8 the browser title names the tab (alkem-io/client-web#10415)', async () => {});
  test('US1-AS8 breadcrumb names the tab; no raw i18n keys', async () => {});
  test('US1-AS9 skeleton while loading, never the empty caption before the rows', async () => {});
  test('US1-AS7 a plain associate is redirected to the public profile', async () => {});
});
