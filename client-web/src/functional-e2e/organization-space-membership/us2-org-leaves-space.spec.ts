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
// The pre-port file is in git history (git show d0a79b7:client-web/src/functional-e2e/organization-space-membership/us2-org-leaves-space.spec.ts).

import { test } from '@playwright/test';

test.describe('Organization Membership tab — leave a Space', () => {
  test.skip(
    true,
    'TEST NOT PORTED: organization pages open again since server-go 802cf14 (2026-12-10; DEFECT-1, Organization.can.invite, is fixed), but the body of this case has not been ported to Phoenix yet (alkem-io/test-suites#799)'
  );
  test('US2-AS1 Leave Subspace opens a destructive confirmation naming the Subspace', async () => {});
  test('US2-AS2 Cancel changes nothing', async () => {});
  test('US2-AS3 confirming leaves only the Subspace chosen', async () => {});
  test('US2-AS4 leaving the Space ends its Subspace memberships too', async () => {});
  test('US2-AS5 leaving a Space where the organization is Lead removes the Lead role too', async () => {});
  test('US2-AS6 a membership removed meanwhile reports an error, never success', async () => {});
  test('US2-AS7 a second submit is impossible while the leave is in flight', async () => {});
});
