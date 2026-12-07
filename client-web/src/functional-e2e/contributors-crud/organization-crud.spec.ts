// spec: client-web/src/functional-e2e/contributors-crud/contributors-crud-test-plan.md
// Story: alkem-io/alkemio#1699 (QA P1: Contributors - CRUD Full), section "Organization".
//
// The platform admin creates and deletes an organisation in Administration;
// every later change is made by the organisation's admin (`organization.admin`)
// on the scenario organisation this file seeds. The oracle for each write is
// the reloaded tab AND the record read back over the API.
//
// PHOENIX GAP: Phoenix cannot create organisations (no createOrganization in
// internal/adapter/graphql/schema/*.graphql; the scenario factory hosts spaces on
// the admin's account for that reason) and serves no organisation deletion, so
// there is no organisation for any of these walks to seed, edit or delete.
// The pre-port file is in git history
// (git show HEAD:client-web/src/functional-e2e/contributors-crud/organization-crud.spec.ts).

import { test } from '@playwright/test';

test.describe('Contributors CRUD — Organization', () => {
  test.skip(true, 'PHOENIX GAP: organisations cannot be created or deleted');

  test('2.1 the platform admin creates an organisation in Administration, and deleting it there removes it', async () => {});
  test('2.2 the organisation admin updates the profile; it survives a reload and is what anonymous and signed-in visitors see', async () => {});
  test('2.3 the Account tab shows each resource block with used / available counts from the licence plan', async () => {});
  test('2.4 the organisation admin removes an associate on the Associates tab, and the role is gone', async () => {});
  test('2.5 the organisation admin grants and then revokes Admin for an associate on the Associates tab (the retired Authorization tab)', async () => {});
  test('2.6 the organisation admin turns off applications on the Settings tab; it is saved and survives a reload', async () => {});
});
