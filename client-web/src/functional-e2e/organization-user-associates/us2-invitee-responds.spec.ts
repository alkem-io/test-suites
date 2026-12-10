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
// Re-ported under test-suites#799 (server-go 8483734 + client-web 65fec90): the organization pages render again
// (DEFECT-1 is fixed since server-go 802cf14), so the walks start on the organization profile; AS4, the personal pending list,
// never opened an organization page and runs. What stays skipped, with full bodies:
//   - AS3 (also AS2 and AS5): CLIENT DEFECT. The hero's "Respond to invitation" renders disabled: the client resolves
//     the pending invitation only as direction INBOUND while server-go reports it OUTBOUND (reason constant in
//     helpers/organization-skip-reasons.ts, CLIENT_DEFECT_RESPOND_DISABLED).
//   - AS2 and AS5: PHOENIX DEFECT (DEFECT-2). They need an invitation that offers Associate + Admin / Associate +
//     Owner, which server-go answers NOT_ALLOWED. Their invitees are therefore seeded inside the cases, not in the
//     set-up (a set-up that threw would turn the skip into a red).
// The pre-port bodies are in git history
// (git show d0a79b7:client-web/src/functional-e2e/organization-user-associates/us2-invitee-responds.spec.ts).

import { expect, test } from '@playwright/test';
import { invite, InviteOutcomeKind, MembershipStatus, RequestState, TestUser } from '@alkemio/tests-lib';
import { readOrganization } from '@alkemio/tests-lib/domain/organizations';
import { must } from '../helpers/lib-actor.helper';
import {
  addOrganizationAssociate,
  createTestOrganization,
  OrganizationRole,
  readOrganizationRequests,
  type TestOrganization,
} from '../helpers/organization.helper';
import { alsoBlockedBy, CLIENT_DEFECT_RESPOND_DISABLED, DEFECT_2 } from '../helpers/organization-skip-reasons';
import { baseUrl, openPersonaPage, type PersonaPage } from '../helpers/space-access.helper';
import {
  fillRoleToCap,
  getUserIdsInRole,
  organizationRolesOf,
  registerWalkUser,
  runSuffix,
  tearDownWalk,
  type WalkUser,
} from './organization-user-associates.helpers';

test.describe.configure({ mode: 'serial' });

let orgO: TestOrganization;
let orgAdmin: WalkUser; // associate + admin of orgO — the inviter
let listAccepter: WalkUser; // AS4: invited as Associate, answers from the personal pending list
let listAccepterInvitationId: string;
let listAccepterPage: PersonaPage | undefined;
/** The users AS2 and AS5 register in their own bodies (the day their skip lifts), parked in afterAll. */
const seededLater: WalkUser[] = [];
const OWNER_CAP = 3; // organization owner cap (schema.sql:6002)
const WITHHELD_OWNER_NOTICE = 'The Owner role could not be granted. You are an associate.'; // profilePages.en.json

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

  // The accepter (Associate + Admin), the decliner and the withheld-Owner invitee of AS2/AS3/AS5 are registered in
  // those cases.
});

test.afterAll(async () => {
  await listAccepterPage?.close();
  await tearDownWalk({ organizations: [orgO], users: [orgAdmin, listAccepter, ...seededLater] });
});

test.describe('U2-AS2 — the invitee answers from the organization profile', () => {
  test('the hero offers Respond to invitation; the dialog names the organization, the offered role (Associate + Admin), the inviter and the message; accepting grants both roles and the Associates tab badges them', async ({
    browser,
  }) => {
    test.skip(true, alsoBlockedBy(DEFECT_2, CLIENT_DEFECT_RESPOND_DISABLED));
    test.setTimeout(240_000);
    const accepter = await registerWalkUser('US2 Accepter');
    seededLater.push(accepter);
    const offered = must(
      await invite(
        orgO.id,
        { actors: [accepter.id], roles: [OrganizationRole.ASSOCIATE, OrganizationRole.ADMIN], message: welcomeMessage },
        orgAdmin.actor
      ),
      'invite the AS2 invitee offering Associate + Admin'
    ).invite[0];
    expect(offered?.outcome).toBe(InviteOutcomeKind.Sent);

    const ui = await openPersonaPage(browser, accepter.email);
    try {
      const page = ui.page;
      await page.goto(`${baseUrl}/organization/${orgO.nameID}`);

      // Not "Apply": an invitation is pending, so the hero must reflect that state.
      const respond = page.getByRole('button', { name: 'Respond to invitation' });
      await expect(respond).toBeVisible({ timeout: 15_000 });
      await expect(page.getByRole('button', { name: 'Apply to associate' })).toHaveCount(0);

      await respond.click();
      const dialog = page.getByRole('dialog');
      await expect(dialog).toBeVisible();
      await expect(dialog).toContainText(orgO.displayName);
      await expect(dialog).toContainText(welcomeMessage);
      // The offered role and the inviter are the two facts the invitee decides on (profilePages.en.json respondDialog).
      await expect(dialog).toContainText('Offered role');
      await expect(dialog).toContainText('Associate + Admin');
      await expect(dialog).toContainText(`Invited by ${orgAdmin.displayName}`);

      await dialog.getByRole('button', { name: 'Accept' }).click();

      // The hero drops the action entirely once the viewer is an associate.
      await expect(page.getByRole('button', { name: 'Respond to invitation' })).toHaveCount(0, { timeout: 20_000 });
      await expect(page.getByRole('button', { name: 'Apply to associate' })).toHaveCount(0);
      await expect
        .poll(() => organizationRolesOf(orgO.id, accepter.id), { timeout: 20_000 })
        .toEqual([OrganizationRole.ADMIN, OrganizationRole.ASSOCIATE]);

      // Now an admin, the accepter can open the Associates tab and sees their own row carrying both badges.
      await page.goto(`${baseUrl}/organization/${orgO.nameID}/settings/associates`);
      const ownRow = page.getByRole('listitem').filter({ hasText: accepter.displayName });
      await expect(ownRow).toBeVisible({ timeout: 15_000 });
      await expect(ownRow.getByText('Associate', { exact: true })).toBeVisible();
      await expect(ownRow.getByText('Admin', { exact: true })).toBeVisible();
    } finally {
      await ui.close();
    }
  });
});

test.describe('U2-AS3 — declining leaves the invitee outside the organization', () => {
  test('the invitation is gone from the profile and the invitee is not an associate', async ({ browser }) => {
    // Reproduced 2026-12-10 (server-go 8483734 + client-web 65fec90): the hero's "Respond to invitation" is rendered
    // but DISABLED, so the walk cannot click it. Root cause read in the client and probed on the API: the client
    // wants the pending invitation as direction INBOUND and server-go answers OUTBOUND. The body is complete.
    test.skip(true, CLIENT_DEFECT_RESPOND_DISABLED);
    test.setTimeout(180_000);
    // The decliner is invited Associate only by the organization's admin.
    const decliner = await registerWalkUser('US2 Decliner');
    seededLater.push(decliner);
    const declinerOutcome = must(
      await invite(
        orgO.id,
        { actors: [decliner.id], roles: [OrganizationRole.ASSOCIATE], message: welcomeMessage },
        orgAdmin.actor
      ),
      'invite the AS3 invitee'
    ).invite[0];
    expect(declinerOutcome?.outcome).toBe(InviteOutcomeKind.Sent);
    const declinerInvitationId = declinerOutcome!.request!.id;
    const ui = await openPersonaPage(browser, decliner.email);
    try {
      const page = ui.page;
      await page.goto(`${baseUrl}/organization/${orgO.nameID}`);

      await page.getByRole('button', { name: 'Respond to invitation' }).click();
      const dialog = page.getByRole('dialog');
      await expect(dialog).toBeVisible();
      await dialog.getByRole('button', { name: 'Decline' }).click();

      await expect(page.getByRole('button', { name: 'Respond to invitation' })).toHaveCount(0, { timeout: 20_000 });
      // Declining is not joining: the profile falls back to the apply state (orgO accepts applications by default),
      // never to the associate state.
      await page.reload();
      await expect(page.getByRole('button', { name: 'Respond to invitation' })).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Apply to associate' })).toBeVisible({ timeout: 15_000 });
    } finally {
      await ui.close();
    }
    // The server agrees: the decliner holds no role, and the invitation reads REJECTED.
    expect(await organizationRolesOf(orgO.id, decliner.id)).toEqual([]);
    const invitation = (await readOrganizationRequests(orgO.id)).find(r => r.id === declinerInvitationId);
    expect(invitation?.state).toBe(RequestState.Rejected);
  });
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

test.describe('U2-AS5 — an offered role that can no longer be granted is withheld, and the invitee is told', () => {
  test('accepting Associate + Owner after the Owner cap filled grants Associate only and shows the withheld sentence', async ({
    browser,
  }) => {
    test.skip(true, alsoBlockedBy(DEFECT_2, CLIENT_DEFECT_RESPOND_DISABLED));
    test.setTimeout(300_000);
    const withheld = await registerWalkUser('US2 Withheld');
    seededLater.push(withheld);
    // The Associate + Owner invitation is created with spare capacity, then the remaining Owner places are filled
    // with harness personas (sequence mirrors the server-api sibling's US2-AS5).
    const offered = must(
      await invite(
        orgO.id,
        { actors: [withheld.id], roles: [OrganizationRole.ASSOCIATE, OrganizationRole.OWNER], message: welcomeMessage },
        orgAdmin.actor
      ),
      'invite the AS5 invitee offering Associate + Owner'
    ).invite[0];
    expect(offered?.outcome).toBe(InviteOutcomeKind.Sent);
    await fillRoleToCap(orgO.id, OrganizationRole.OWNER, OWNER_CAP, [
      TestUser.SPACE_ADMIN,
      TestUser.SUBSPACE_ADMIN,
      TestUser.SUBSUBSPACE_ADMIN,
    ]);
    expect((await getUserIdsInRole(orgO.id, OrganizationRole.OWNER)).length).toBe(OWNER_CAP);

    const ui = await openPersonaPage(browser, withheld.email);
    try {
      const page = ui.page;
      await page.goto(`${baseUrl}/organization/${orgO.nameID}`);
      const respond = page.getByRole('button', { name: 'Respond to invitation' });
      await expect(respond).toBeVisible({ timeout: 15_000 });
      await respond.click();

      const dialog = page.getByRole('dialog');
      await expect(dialog).toBeVisible();
      await expect(dialog).toContainText('Associate + Owner'); // what was OFFERED
      await dialog.getByRole('button', { name: 'Accept' }).click();

      // FR-003: never silent. The DISTINCT withheld sentence, not merely the offered role name, is raised as a
      // notification (the dialog closes on settle, so the inline notice alone would never be seen). server-go reports
      // it as the accepted request's `withheldRoles` (ROLE_LIMITS); the copy is profilePages.en.json `withheld`.
      await expect(page.getByText(WITHHELD_OWNER_NOTICE)).toBeVisible({ timeout: 20_000 });
      await expect(page.getByRole('button', { name: 'Respond to invitation' })).toHaveCount(0, { timeout: 20_000 });
    } finally {
      await ui.close();
    }
    // ... and an associate ONLY: Owner was withheld, not granted.
    expect(await organizationRolesOf(orgO.id, withheld.id)).toEqual([OrganizationRole.ASSOCIATE]);
    expect(await getUserIdsInRole(orgO.id, OrganizationRole.OWNER)).not.toContain(withheld.id);
  });
});
