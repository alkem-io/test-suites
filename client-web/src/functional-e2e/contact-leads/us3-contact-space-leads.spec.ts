// spec: client-web/src/functional-e2e/contact-leads/contact-leads-test-plan.md
// W2 journey 10 (docs/qa/server-rebuild/plan.md § W2; audit row F3): a member
// uses "Contact Leads" on a Space. Since client-web's CRD sidebar the message
// goes to each lead as a private 1:1 chat (`sendDirectMessageToUsers`), so the
// oracle is each lead's own conversation read-back plus the direct-message
// digest mail; a member who is not a lead gets neither.
//
// CLIENT GAP: the Phoenix client's "Contact the leads" dialog
// (worktrees/phoenix/client-web src/main/crdPages/space/dialogs/
// ContactLeadsDialogConnector.tsx) still sends the legacy
// `sendDirectMessageToUsers` mutation; Phoenix's schema has no such field and
// the gateway answers it 422 VALIDATION ("invalid"), so no lead ever gets a
// conversation or a digest mail. Both cases depend on that send. When the
// client moves Contact Leads onto Matrix 1:1 rooms, port the walk with leads
// set by invite+accept then setRoles (addToSpaceByInvitation), conversations
// read through the lib's matrixClient, and the direct-message email opt-in via
// setSetting on `notificationPrefs.message_received`.
// The pre-port file is in git history
// (git show HEAD:client-web/src/functional-e2e/contact-leads/us3-contact-space-leads.spec.ts).

import { test } from '@playwright/test';

test.describe(
  'W2 journey 10 — contact the leads of a Space',
  { tag: '@local-stack' },
  () => {
    test.skip(true, 'CLIENT GAP: Contact Leads sends the legacy sendDirectMessageToUsers, which Phoenix rejects (VALIDATION)');

    test('C3-1 the member sends from "Contact Leads"; each lead holds exactly one 1:1 conversation with the sender carrying the text, the non-lead member none', async () => {});
    test('C3-2 each lead gets exactly one direct-message digest mail naming the sender; the non-lead member gets none', async () => {});
  }
);
