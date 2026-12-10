// User Story 2: "The invited user answers the invitation from the organization
// profile or their pending list" (workspace#062, P1, risk high).
//
// server-api coverage (the API halves of AS5/AS6/AS7, repository-internal detail):
//   server-api/src/functional-api/roleset/associates/organization-associate-invitation.it-spec.ts
//
// @forge-acceptance
//
// This file covers the halves that only exist in the browser and that the
// it-spec cannot reach: the hero action an invitee actually sees, the accept and
// decline paths from it, the distinct Organisation section of the personal
// pending dialog, and — the one FR-003 calls out as never allowed to be silent —
// the notice an invitee gets when an offered role could not be granted.
//
// Ported to Phoenix (2026-12-07). What runs: AS4, the personal pending list —
// it is reached from the top bar on /home and never opens an organization page.
// What stays skipped:
//   - AS2, AS3, AS5: PHOENIX DEFECT (DEFECT-1). Each walk starts on
//     `/organization/<handle>`, which shows "Oops! … unavailable": the client's
//     NativeOrganizationProfile query selects `can { invite }`, which Phoenix
//     answers UNAVAILABLE for an organization (re-checked 2026-12-07 as an
//     invitee with a pending invitation).
//   - AS2 and AS5 additionally need an invitation that offers Associate + Admin /
//     Associate + Owner, which Phoenix answers NOT_ALLOWED (DEFECT-2).
// The pre-port bodies are in git history
// (git show d0a79b7:client-web/src/functional-e2e/organization-user-associates/us2-invitee-responds.spec.ts).

import { expect, test } from '@playwright/test';
import { invite, InviteOutcomeKind, MembershipStatus, RequestState } from '@alkemio/tests-lib';
import { readOrganization } from '@alkemio/tests-lib/domain/organizations';
import { must } from '../helpers/lib-actor.helper';
import {
  addOrganizationAssociate,
  createTestOrganization,
  OrganizationRole,
  readOrganizationRequests,
  type TestOrganization,
} from '../helpers/organization.helper';
import { openPersonaPage, type PersonaPage } from '../helpers/space-access.helper';
import {
  getUserIdsInRole,
  organizationRolesOf,
  registerWalkUser,
  runSuffix,
  tearDownWalk,
  type WalkUser,
} from './organization-user-associates.helpers';

const NOT_PORTED =
  'TEST NOT PORTED: organization pages open again since server-go 802cf14 (2026-12-10; DEFECT-1, Organization.can.invite, is fixed), but the body of this case has not been ported to Phoenix yet (alkem-io/test-suites#799)';

test.describe.configure({ mode: 'serial' });

let orgO: TestOrganization;
let orgAdmin: WalkUser; // associate + admin of orgO — the inviter
let listAccepter: WalkUser; // AS4: invited as Associate, answers from the personal pending list
let listAccepterInvitationId: string;
let listAccepterPage: PersonaPage | undefined;

const welcomeMessage = `US2 welcome ${runSuffix}`;

test.beforeAll(async () => {
  test.setTimeout(180_000);

  orgO = await createTestOrganization({ displayName: `US2 OrgO ${runSuffix}` });
  orgAdmin = await registerWalkUser('US2 Admin');
  listAccepter = await registerWalkUser('US2 ListAccepter');

  // The inviter is an organization admin who is not a platform admin.
  await addOrganizationAssociate(orgO.id, orgAdmin, [OrganizationRole.ADMIN]);

  const outcome = must(
    await invite(
      orgO.id,
      { actors: [listAccepter.id], roles: [OrganizationRole.ASSOCIATE], message: welcomeMessage },
      orgAdmin.actor
    ),
    'invite the AS4 invitee'
  ).invite[0];
  if (outcome?.outcome !== InviteOutcomeKind.Sent || !outcome.request?.id) {
    throw new Error(`AS4 invitation was not created: ${JSON.stringify(outcome)}`);
  }
  listAccepterInvitationId = outcome.request.id;
  // The accepter (Associate + Admin offer), the decliner and the withheld-Owner invitee of AS2/AS3/AS5 are not
  // provisioned while those walks are skipped.
});

test.afterAll(async () => {
  await listAccepterPage?.close();
  await tearDownWalk({ organizations: [orgO], users: [orgAdmin, listAccepter] });
});

test.describe('US2-AS2 — the invitee answers from the organization profile', () => {
  test.skip(true, NOT_PORTED);
  test('the hero offers Respond to invitation; the dialog names the organization, the offered role (Associate + Admin), the inviter and the message; accepting grants both roles and the Associates tab badges them', async () => {});
});

test.describe('US2-AS3 — declining leaves the invitee outside the organization', () => {
  test.skip(true, NOT_PORTED);
  test('the invitation is gone from the profile and the invitee is not an associate', async () => {});
});

test.describe('US2-AS4 — the personal pending list keeps organization invitations distinct', () => {
  test('the organisation invitation renders in its own section with the organisation name, and accepting returns to the list', async ({
    browser,
  }) => {
    // Signed in on /home, in the invitee's own browser context.
    listAccepterPage = await openPersonaPage(browser, listAccepter.email);
    const page = listAccepterPage.page;

    // The pending-memberships dialog is reached from the top bar; the
    // organization row must be visually separated from Space invitations
    // rather than folded in among them.
    await page.getByRole('button', { name: /pending|invitation/i }).first().click();

    const list = page.getByRole('dialog', { name: 'Pending Memberships' });
    await expect(list).toBeVisible({ timeout: 15_000 });
    // "Associate Invitations", NOT the 061 "Organisation Invitations" section (which is
    // about Spaces inviting an organisation this user administers). The two sections sit
    // in the same dialog, so the title has to identify one of them unambiguously.
    await expect(list.getByRole('heading', { name: 'Associate Invitations', exact: true })).toBeVisible({
      timeout: 15_000,
    });
    await expect(list.getByText('Organisation Invitations', { exact: true })).toHaveCount(0);
    // The card is a button whose accessible name carries the organisation name.
    const orgCard = list.getByRole('button', { name: orgO.displayName });
    await expect(orgCard).toBeVisible();
    // Visually distinct from a Space invitation: the card carries the offered
    // role and the "Organisation" badge (dashboard.en.json `orgAssociateCard`).
    await expect(orgCard).toContainText('Associate');
    await expect(orgCard).toContainText('Organisation');

    // Opening the card swaps the list for the organisation's own detail
    // dialog (not the Space one), which carries the offered role, the inviter
    // and the welcome message.
    await orgCard.click();
    const detail = page.getByRole('dialog', { name: `Invitation to associate with ${orgO.displayName}` });
    await expect(detail).toBeVisible({ timeout: 15_000 });
    await expect(detail).toContainText('Offered role');
    await expect(detail).toContainText(`Invited by ${orgAdmin.displayName}`);
    await expect(detail).toContainText(welcomeMessage);
    await detail.getByRole('button', { name: 'Accept', exact: true }).click();

    // Accepting returns to the list — no navigation to a Space — and the
    // organisation card is gone from it.
    await expect(list).toBeVisible({ timeout: 20_000 });
    await expect(detail).toHaveCount(0);
    await expect(list).not.toContainText('Invitation to associate with');
    await expect(list.getByRole('button', { name: orgO.displayName })).toHaveCount(0);
    await expect(page).toHaveURL(/\/home$/);

    // The server agrees: the invitee is an associate (and nothing more), and the invitation is accepted.
    await expect
      .poll(() => getUserIdsInRole(orgO.id, OrganizationRole.ASSOCIATE), { timeout: 20_000 })
      .toContain(listAccepter.id);
    expect(await organizationRolesOf(orgO.id, listAccepter.id)).toEqual([OrganizationRole.ASSOCIATE]);
    const standing = must(await readOrganization(orgO.id, listAccepter.actor), 'the organization as the invitee').node;
    expect(standing?.membership?.status).toBe(MembershipStatus.Member);
    const invitation = (await readOrganizationRequests(orgO.id)).find(r => r.id === listAccepterInvitationId);
    expect(invitation?.state).toBe(RequestState.Accepted);
  });
});

test.describe('US2-AS5 — an offered role that can no longer be granted is withheld, and the invitee is told', () => {
  // Also DEFECT-2: the Associate + Owner invitation this walk starts from is answered NOT_ALLOWED.
  test.skip(true, `${NOT_PORTED}; also PHOENIX DEFECT (DEFECT-2): an organization invitation offering Admin or Owner is refused NOT_ALLOWED`);
  test('accepting Associate + Owner after the Owner cap filled grants Associate only and shows the withheld sentence', async () => {});
});
