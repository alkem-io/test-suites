// User Story 7: "Platform integrity: pending lists stay partitioned and
// confidential" (workspace#062-organization-user-associates, P1).
//
// server-api coverage (it-specs, same scenarios, repository-internal detail):
//   server-api/src/functional-api/roleset/associates/me-pending-partition.it-spec.ts
//   server-api/src/functional-api/roleset/associates/pending-confidentiality.it-spec.ts
//
// @forge-acceptance
//
// Ported to Phoenix: only US7-AS3 (the Space half) runs. Phoenix serves every pending list of a resource through
// one `requests(resource)` read (applications, invitations and email invitations together), so AS3's three
// per-field reads collapse into that one read.
//
// PHOENIX GAP: organizations cannot be created (phoenix internal/adapter/graphql/schema/actors.graphql:6
// "createOrganization is deferred"; the scenario's organization is an empty placeholder), so AS1 (the viewer's
// lists partitioned against organization rows), AS2 and AS4 are skipped; AS5 additionally needs user and
// organization deletion, and AS6 the per-organization APPLY-rule reset loop — neither exists in Phoenix.
// The pre-port file is in git history (git show HEAD:client-web/src/functional-e2e/organization-user-associates/us7-pending-lists-integrity.spec.ts).

import { test as baseTest, expect } from '@playwright/test';
import { invite, PhoenixErrorCode, readRequests, TestUser, TestUserManager } from '@alkemio/tests-lib';
import { must } from '../helpers/lib-actor.helper';
import { SpacePrivacyMode, TestScenarioFactory, type OrganizationWithSpaceModel } from '../helpers/scenario.helper';

baseTest.describe.configure({ mode: 'serial' });

const ORG_GAP = 'PHOENIX GAP: organizations cannot be created (createOrganization is deferred)';

let baseScenario: OrganizationWithSpaceModel;
let spaceInvitationId: string;

baseTest.beforeAll(async () => {
  baseTest.setTimeout(180_000);
  baseScenario = await TestScenarioFactory.createBaseScenario({
    name: 'org-associates-us7',
    space: {
      collaboration: { addTutorialCallouts: false },
      settings: { privacy: { mode: SpacePrivacyMode.Public } },
      community: { admins: [TestUser.SPACE_ADMIN] },
    },
  });
  // The invitee's Space invitation — the pending row the Space admin must see and a plain user must not.
  const inviteeId = await TestUserManager.id(TestUser.SUBSUBSPACE_MEMBER);
  const outcome = must(
    await invite(baseScenario.space.id, { actors: [inviteeId], message: 'US7 space invitation' }, TestUser.SPACE_ADMIN),
    'invite the US7 invitee'
  ).invite[0];
  if (outcome?.outcome !== 'SENT' || !outcome.request?.id) {
    throw new Error(`US7 space invitation not created: ${JSON.stringify(outcome)}`);
  }
  spaceInvitationId = outcome.request.id;
});

baseTest.afterAll(async () => {
  // PHOENIX GAP: no space deletion — a no-op kept for shape; every handle is run-unique.
  await TestScenarioFactory.cleanUpBaseScenario(baseScenario);
});

baseTest.describe('US7-AS1 — the me/roles partition stays exact with organization rows present', () => {
  baseTest.skip(true, ORG_GAP);
  baseTest('Space lists, count and rolesUser read Space rows only, with an exact count', async () => {});
});

baseTest.describe('US7-AS2 — organization pending lists require ADMIN/OWNER standing', () => {
  baseTest.skip(true, ORG_GAP);
  baseTest('a plain registered user is refused; an org ADMIN (not associate) and the OWNER read them', async () => {});
});

baseTest.describe('US7-AS3 — the same GRANT gate applies to a public Space (deliberate R3 change)', () => {
  baseTest('a plain registered user (not a Space admin) is refused; the Space admin reads them', async () => {
    const denied = await readRequests({ resource: baseScenario.space.id }, TestUser.NON_SPACE_MEMBER);
    // Phoenix hides what the caller may not read instead of refusing (porting guide: "hidden things read as
    // NOT_FOUND / null"): a plain user gets an empty `requests` connection (observed 2026-12-03:
    // totalCount 0), or a FORBIDDEN / NOT_FOUND refusal. Either way the Space's invitation must not be in it.
    if (denied.error) {
      expect([PhoenixErrorCode.FORBIDDEN, PhoenixErrorCode.NOT_FOUND], JSON.stringify(denied.error)).toContain(
        denied.error.errors[0]?.code
      );
    } else {
      expect(denied.data?.requests.totalCount, JSON.stringify(denied.data)).toBe(0);
      expect(denied.data?.requests.edges ?? []).toEqual([]);
    }

    const allowed = must(await readRequests({ resource: baseScenario.space.id }, TestUser.SPACE_ADMIN), 'space requests');
    expect(allowed.requests.edges.map(e => e.node.id)).toContain(spaceInvitationId);
  });
});

baseTest.describe('US7-AS4 — removing an associate deletes their organization in-app rows', () => {
  baseTest.skip(true, ORG_GAP);
  baseTest('an admin-standing associate loses their org in-app rows once removed from the organization', async () => {});
});

baseTest.describe('US7-AS5 — account deletion and organization deletion both clear pending rows', () => {
  baseTest.skip(true, 'PHOENIX GAP: no user or organization deletion, and organizations cannot be created');
  baseTest(
    'deleting a user with open org rows removes them; deleting an organization with an open application completes',
    async () => {}
  );
});

baseTest.describe('US7-AS6 — the eligibility signal reflects the reset-loop window', () => {
  baseTest.skip(true, 'PHOENIX GAP: organizations cannot be created; no per-organization APPLY-rule reset loop');
  baseTest('APPLY_NOT_GRANTED before the per-organization reset loop; ELIGIBLE_TO_APPLY after', async () => {});
});
