// spec: client-web/src/functional-e2e/contributors-crud/contributors-crud-test-plan.md
// Story: alkem-io/alkemio#1699 (QA P1: Contributors - CRUD Full), section "Virtual Contributor".
//
// Since alkem-io/client-web#10398 (shipped) VCs are paused: nobody can
// create one, add one to a Space or mention one, while existing VCs stay
// visible, editable and deletable. The walks seeded VCs over the API on the
// scenario organisation's account.
//
// PHOENIX GAP: Phoenix serves no virtual-contributor creation or deletion and
// no organisation creation (no createVirtualContributor / createOrganization in
// internal/adapter/graphql/schema/*.graphql), so no walk here can seed the VC it
// looks at. The pre-port file is in git history
// (git show HEAD:client-web/src/functional-e2e/contributors-crud/virtual-contributor-crud.spec.ts).

import { test } from '@playwright/test';

test.describe('Contributors CRUD — Virtual Contributor', () => {
  test.skip(true, 'PHOENIX GAP: virtual contributors cannot be created or deleted');

  test('3.0 Manually go through whole flow - all flows together', async () => {});
  test("3.1 creating a VC is paused (client-web#10398): the Account tab lists the host's VCs and shows the upgrade notice instead of a create action", async () => {});
  test('3.2 the host adds a text post to the VC knowledge base; it is stored and listed there (alkem-io/client-web#10125)', async () => {});
  test('3.3 the host adds a document to the VC knowledge base; it is stored as a file link and listed there (alkem-io/client-web#10125)', async () => {});
  test('3.4 adding a VC to a Space is paused (client-web#10398): Space settings › Community lists its VCs and shows the upgrade notice instead of the add actions', async () => {});
  test('3.5 mentioning a VC is paused (client-web#10398): the comment box offers the VC as "Temporarily unavailable" and picking it inserts nothing', async () => {});
  test("3.6 a signed-in user reaches the VC profile from its host's profile; it shows the name, the host and the Body of Knowledge", async () => {});
  test('3.7 the host sets a VC to Hidden on its Settings tab; it is saved and survives a reload', async () => {});
  test('3.7b the host\'s "Hide knowledge-base content from non-members" switch reads ON exactly when the content is hidden, before and after a toggle (QA-PF-02, issue pending)', async () => {});
  test('3.8 a signed-in user visits the Body of Knowledge from the VC profile and reads the knowledge in it (alkem-io/client-web#10125)', async () => {});
  test('3.9 the host deletes a VC from the Account tab; it leaves the list and the platform', async () => {});
});
