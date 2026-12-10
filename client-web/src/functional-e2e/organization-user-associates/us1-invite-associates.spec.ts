// User Story 1: "Organization admin or owner invites users to become
// associates" (workspace#062-organization-user-associates, P1).
//
// server-api coverage (it-specs, same scenarios, repository-internal detail):
//   server-api/src/functional-api/roleset/associates/organization-associate-invitation.it-spec.ts
//
// @forge-acceptance
//
// AS3 (role-offer caps), AS4 (pre-existing state), AS6 (an email address is
// accepted) and AS8's API half are pure API acceptance walks: the dialog itself
// already excludes an existing associate/invitee from its candidate search, so
// there is no honest UI path to them. The email path itself is walked in
// organization-email-invitations/.
//
// Ported to Phoenix (2026-12-07). The organization is the resource of `invite`
// (the legacy `roleSetId`), the answer is one typed outcome per invitee:
//
//   legacy                              Phoenix
//   INVITED_TO_ROLE_SET                 SENT (with the request)
//   INVITED_TO_PLATFORM_AND_ROLE_SET    SENT (the request carries `email`, no actor)
//   ALREADY_MEMBER_OF_ROLE_SET          ALREADY_MEMBER
//   ALREADY_INVITED_TO_ROLE_SET         ALREADY_INVITED (`request` is null; legacy returned the existing invitation)
//   ALREADY_HAS_OPEN_APPLICATION        OPEN_APPLICATION
//   FORBIDDEN_POLICY                    FORBIDDEN
//
// Re-ported under test-suites#799 (server-go 8483734 + client-web 65fec90): the organization pages render again
// (DEFECT-1 is fixed since server-go 802cf14), so AS1, AS7 (+ invitee view), AS5 and AS8 (UI half) run through the
// browser. What stays skipped, with full bodies:
//   - AS2 and AS3 (a and b): PHOENIX DEFECT (DEFECT-2). An invitation that offers Admin or Owner is answered
//     NOT_ALLOWED, so neither the Associate + Owner offer of AS2 nor the cap outcome EXTRA_ROLE_LIMIT_REACHED of AS3
//     can be reached. AS7 therefore seeds its own Associate-only invitation by API (the legacy chain took it from AS2).
// // The pre-port bodies are in git history
// (git show d0a79b7:client-web/src/functional-e2e/organization-user-associates/us1-invite-associates.spec.ts).

import { expect, test, type Page } from '@playwright/test';
import {
  apply,
  invite,
  InviteOutcomeKind,
  PhoenixErrorCode,
  readPendingMemberships,
  RequestDirection,
  RequestEvent,
  RequestState,
  respondToRequest,
  TestUser,
} from '@alkemio/tests-lib';
import { CLIENT_GAP_PENDING_ACTIONS, DEFECT_2 } from '../helpers/organization-skip-reasons';
import { must } from '../helpers/lib-actor.helper';
import { baseUrl, openPersonaPage } from '../helpers/space-access.helper';
import { readEligibleLanguage } from '../organization-email-invitations/organization-email-invitations.helpers';
import {
  addOrganizationAssociate,
  createTestOrganization,
  OrganizationRole,
  readOrganizationRequests,
  setOrganizationRoles,
  type TestOrganization,
} from '../helpers/organization.helper';
import {
  fillRoleToCap,
  openOrganizationRequestsFor,
  organizationRolesOf,
  registerWalkUser,
  runSuffix,
  tearDownWalk,
  type WalkUser,
} from './organization-user-associates.helpers';

// One organization for the API walks; `serial` keeps the file on one worker so
// `beforeAll` runs once.
test.describe.configure({ mode: 'serial' });

let orgMain: TestOrganization; // AS4, AS6, AS8 — created by the platform admin, who is its associate + admin

let plainAssociateAS8: WalkUser; // ASSOCIATE only — AS8
let orgAdminNotOwner: WalkUser; // ADMIN, not OWNER — AS1/AS7 actor
let orgOwnerNotAdmin: WalkUser; // OWNER, not ADMIN — AS5
let as2Invitee1: WalkUser; // AS7: the invitation this case seeds and then revokes
let as2Invitee2: WalkUser; // AS2: invited as Associate + Owner (skipped on DEFECT-2)
/** What the skipped-today cap cases create in their own bodies (the day the skip lifts), parked in afterAll. */
const seededLater: { organizations: TestOrganization[]; users: WalkUser[] } = { organizations: [], users: [] };
let as4AlreadyAssociate: WalkUser; // AS4: already an associate
let as4AlreadyInvited: WalkUser; // AS4: already has a pending invitation
let as4AlreadyInvitedInvitationId: string; // the pre-seeded invitation AS4 re-invites against
let as4OpenApplication: WalkUser; // AS4: has an open application
let as4OpenApplicationId: string;

/** Invites one registered user as Associate, as `inviter`; the typed outcome for that user. */
const inviteAsAssociate = async (userId: string, message: string, inviter: Parameters<typeof invite>[2]) => {
  const outcomes = must(
    await invite(orgMain.id, { actors: [userId], roles: [OrganizationRole.ASSOCIATE], message }, inviter),
    `invite ${userId}`
  ).invite;
  expect(outcomes, 'one outcome per invitee').toHaveLength(1);
  expect(outcomes[0].actor).toBe(userId);
  return outcomes[0];
};

test.beforeAll(async () => {
  test.setTimeout(300_000);

  orgMain = await createTestOrganization({ displayName: `US1 Main ${runSuffix}` });

  // Sequential: each registration waits for its own verification mail.
  plainAssociateAS8 = await registerWalkUser('US1 PlainAssociate');
  as4AlreadyAssociate = await registerWalkUser('US1 As4Associate');
  as4AlreadyInvited = await registerWalkUser('US1 As4Invited');
  as4OpenApplication = await registerWalkUser('US1 As4Applied');
  orgAdminNotOwner = await registerWalkUser('US1 OrgAdmin');
  orgOwnerNotAdmin = await registerWalkUser('US1 OrgOwner');
  as2Invitee1 = await registerWalkUser('US1 As2Invitee1');
  as2Invitee2 = await registerWalkUser('US1 As2Invitee2');

  // A plain ASSOCIATE (AS8) and an existing associate (AS4): Phoenix admits an
  // associate only by invitation + accept or application + approve.
  await addOrganizationAssociate(orgMain.id, plainAssociateAS8);
  await addOrganizationAssociate(orgMain.id, as4AlreadyAssociate);
  await addOrganizationAssociate(orgMain.id, orgAdminNotOwner, [OrganizationRole.ADMIN]);
  // A fresh organization has zero owners, so the owner minimum does not bind yet.
  await addOrganizationAssociate(orgMain.id, orgOwnerNotAdmin);
  await setOrganizationRoles(orgMain.id, orgOwnerNotAdmin.id, [OrganizationRole.ASSOCIATE, OrganizationRole.OWNER]);

  // AS4: already invited (never accepted) …
  const preSeeded = must(
    await invite(
      orgMain.id,
      {
        actors: [as4AlreadyInvited.id],
        roles: [OrganizationRole.ASSOCIATE],
        message: `US1 AS4 pre-seeded invitation ${runSuffix}`,
      },
      TestUser.GLOBAL_ADMIN
    ),
    'AS4 pre-seed invitation'
  ).invite[0];
  if (preSeeded?.outcome !== InviteOutcomeKind.Sent || !preSeeded.request?.id) {
    throw new Error(`AS4 pre-seed invitation failed: ${JSON.stringify(preSeeded)}`);
  }
  as4AlreadyInvitedInvitationId = preSeeded.request.id;

  // … and an open application. The organization has no application form, so the answers are empty.
  const application = must(
    await apply(orgMain.id, as4OpenApplication.id, [], as4OpenApplication.actor),
    'AS4 pre-seed application'
  ).apply.request;
  if (!application?.id || application.state !== RequestState.New) {
    throw new Error(`AS4 pre-seed application failed: ${JSON.stringify(application)}`);
  }
  as4OpenApplicationId = application.id;
});

test.afterAll(async () => {
  // The organization goes first (its invitations, applications and roles go with it), then the four users.
  await tearDownWalk({
    organizations: [orgMain, ...seededLater.organizations],
    users: [
      plainAssociateAS8,
      as4AlreadyAssociate,
      as4AlreadyInvited,
      as4OpenApplication,
      orgAdminNotOwner,
      orgOwnerNotAdmin,
      as2Invitee1,
      as2Invitee2,
      ...seededLater.users,
    ],
  });
});

// ─── UI walk (client CRD: InviteMembersDialog, OrgInviteAssociatesDialogConnector) ───

const associatesUrl = () => `${baseUrl}/organization/${orgMain.nameID}/settings/associates`;

const withUi = async (
  browser: Parameters<typeof openPersonaPage>[0],
  user: WalkUser,
  body: (page: Page) => Promise<void>
) => {
  const ui = await openPersonaPage(browser, user.email);
  try {
    await body(ui.page);
  } finally {
    await ui.close();
  }
};

test.describe('U1-AS1 — the Associates-tab invite dialog offers the registered-user search, email paste and the suggested language', () => {
  test('an organization admin who is not a platform admin gets a name-or-email search, the suggested-language control (when the platform offers languages), a pre-filled message, and Associate locked plus Admin/Owner', async ({
    browser,
  }) => {
    test.setTimeout(120_000);
    const { eligible } = await readEligibleLanguage();
    await withUi(browser, orgAdminNotOwner, async page => {
      await page.goto(associatesUrl());
      await page.getByRole('button', { name: 'Invite', exact: true }).click();

      await expect(page.getByRole('dialog').getByText(`Invite associates to "${orgMain.displayName}"`)).toBeVisible();

      // Name-or-email search: registered people are searched by name, anyone else can be added by pasting their
      // email address (organizations no longer restrict invitations to existing users).
      await expect(page.getByRole('textbox', { name: 'Search for users by name or email' })).toBeVisible();
      await expect(page.getByPlaceholder(/email/i)).toHaveCount(1);
      await expect(page.getByText('Search for people below or directly add their email address')).toBeVisible();

      // The suggested-language control is offered whenever the platform lists a language besides the default.
      await expect(page.getByLabel('Suggested language for invitee')).toHaveCount(eligible ? 1 : 0);

      // Message pre-filled with organization-specific copy.
      await expect(page.getByLabel('Invitation message')).toHaveValue(new RegExp(orgMain.displayName));

      // Role picker: Associate locked (checked, disabled); Admin/Owner offered.
      await page.getByRole('button', { name: 'Choose roles for the invitees' }).click();
      const associateCheckbox = page.getByRole('checkbox', { name: 'Associate' });
      await expect(associateCheckbox).toBeChecked();
      await expect(associateCheckbox).toBeDisabled();
      await expect(page.getByRole('checkbox', { name: 'Admin' })).toBeEnabled();
      await expect(page.getByRole('checkbox', { name: 'Owner' })).toBeEnabled();

      // Regression guard (F-US1-AS1 / FR-021 / SC-008): the helper text must speak of "Associate", never the Space
      // dialog's "Member" copy.
      await expect(page.getByText('Associate is always granted on accepting the invitation.')).toBeVisible();
      await expect(page.getByText(/Member is always granted/i)).toHaveCount(0);
    });
  });
});

test.describe('U1-AS2 → AS7 — invite, list, then revoke', () => {
  // AS2 also offers Associate + Owner to its second invitee, which DEFECT-2 refuses: full body, skipped. The legacy
  // chain took AS7's invitation from AS2; with AS2 skipped, AS7 seeds U1's Associate-only invitation by API (the
  // chain was re-cut because of DEFECT-2).
  test('U1-AS2: inviting U1 as Associate and U2 as Associate + Owner with a message both show "Invitation sent"; both appear in Pending applications & invitations with the offered role, date and Revoke', async ({
    browser,
  }) => {
    test.skip(true, DEFECT_2);
    test.setTimeout(180_000);
    await withUi(browser, orgAdminNotOwner, async page => {
      await page.goto(associatesUrl());

      // U1 — Associate only.
      await page.getByRole('button', { name: 'Invite', exact: true }).click();
      await page.getByRole('textbox', { name: 'Search for users by name or email' }).fill(as2Invitee1.displayName);
      await page.getByRole('button', { name: as2Invitee1.displayName }).click();
      await page.getByLabel('Invitation message').fill(`U1-AS2 welcome ${runSuffix}`);
      await page.getByRole('button', { name: 'Send' }).click();
      await expect(page.getByRole('dialog').getByText('Invitation sent')).toBeVisible();
      await page.getByRole('button', { name: 'Close', exact: true }).click();

      // U2 — Associate + Owner.
      await page.getByRole('button', { name: 'Invite', exact: true }).click();
      await page.getByRole('textbox', { name: 'Search for users by name or email' }).fill(as2Invitee2.displayName);
      await page.getByRole('button', { name: as2Invitee2.displayName }).click();
      await page.getByLabel('Invitation message').fill(`U1-AS2 welcome ${runSuffix}`);
      await page.getByRole('button', { name: 'Choose roles for the invitees' }).click();
      await page.getByRole('checkbox', { name: 'Owner' }).check();
      await page.getByRole('button', { name: 'Choose roles for the invitees' }).click(); // close the popover
      await page.getByRole('button', { name: 'Send' }).click();
      await expect(page.getByRole('dialog').getByText('Invitation sent')).toBeVisible();
      await page.getByRole('button', { name: 'Close', exact: true }).click();

      // Pending applications & invitations: both rows, offered role, Revoke.
      const row1 = page.getByRole('row', { name: new RegExp(as2Invitee1.displayName) });
      await expect(row1).toContainText('Associate');
      await expect(row1).not.toContainText('Associate +');
      await expect(row1.getByRole('button', { name: 'Revoke invitation' })).toBeVisible();

      const row2 = page.getByRole('row', { name: new RegExp(as2Invitee2.displayName) });
      await expect(row2).toContainText('Associate + Owner');
      await expect(row2.getByRole('button', { name: 'Revoke invitation' })).toBeVisible();
    });
  });

  test("U1-AS7: revoking U1's pending invitation removes it from the Associates pending list", async ({ browser }) => {
    // Reproduced 2026-12-10: the pending row offers View only, no Revoke (the client needs "CANCEL", server-go says
    // "cancel"). The body is complete: delete the skip when the client matches the event case-insensitively.
    test.skip(true, CLIENT_GAP_PENDING_ACTIONS);
    test.setTimeout(120_000);
    // The legacy chain took this invitation from AS2 (skipped on DEFECT-2): it is seeded here, Associate only, by the
    // organization's admin.
    const seeded = must(
      await invite(
        orgMain.id,
        { actors: [as2Invitee1.id], roles: [OrganizationRole.ASSOCIATE], message: `U1-AS7 ${runSuffix}` },
        orgAdminNotOwner.actor
      ),
      'seed U1 invitation'
    ).invite[0];
    expect(seeded?.outcome).toBe(InviteOutcomeKind.Sent);

    await withUi(browser, orgAdminNotOwner, async page => {
      await page.goto(associatesUrl());
      const row = page.getByRole('row', { name: new RegExp(as2Invitee1.displayName) });
      await expect(row).toBeVisible();
      await row.getByRole('button', { name: 'Revoke invitation' }).click();
      // Revoking destroys a pending invitation, so it is confirmed. Answer the dialog explicitly: while it is open
      // the table behind it is inert, so a bare row-count assertion would pass without the revoke ever happening.
      // The row's button and the dialog's share a name, hence the scope.
      await page.getByRole('alertdialog').getByRole('button', { name: 'Revoke invitation' }).click();
      await expect(page.getByRole('row', { name: new RegExp(as2Invitee1.displayName) })).toHaveCount(0, {
        timeout: 10_000,
      });
    });
  });

  test("U1-AS7 (invitee view): the revoked invitation is gone from U1's own pending organization invitations", async () => {
    // Precondition of the legacy chain: the invitation was revoked by the previous case. That case waits on a client
    // gap (CLIENT_GAP_PENDING_ACTIONS), so the precondition is established here through the API, by the organization's
    // admin: seed U1's Associate-only invitation if it is not there, and cancel it. The oracle below is unchanged.
    const open = (await openOrganizationRequestsFor(orgMain.id, as2Invitee1.id)).find(r => r.state === RequestState.Invited);
    if (open) {
      must(await respondToRequest(open.id, RequestEvent.CANCEL, orgAdminNotOwner.actor), 'revoke U1 invitation');
    } else {
      const seeded = must(
        await invite(
          orgMain.id,
          { actors: [as2Invitee1.id], roles: [OrganizationRole.ASSOCIATE], message: `U1-AS7inv ${runSuffix}` },
          orgAdminNotOwner.actor
        ),
        'seed U1 invitation'
      ).invite[0];
      if (seeded?.request?.id) {
        must(await respondToRequest(seeded.request.id, RequestEvent.CANCEL, orgAdminNotOwner.actor), 'revoke U1 invitation');
      }
    }
    const res = await readPendingMemberships(as2Invitee1.actor);
    // A failed read (renamed field, expired session) must not read as "gone": the query has to succeed and return
    // the list before its contents count.
    expect(res.error?.errors ?? []).toEqual([]);
    const invitations = res.data?.viewer.pendingInvitations;
    expect(Array.isArray(invitations)).toBe(true);
    expect(invitations!.some(i => i.resource?.id === orgMain.id)).toBe(false);
  });
});

test.describe('U1-AS5 — no inviter-role ceiling (R1): an OWNER who is not an ADMIN may also offer any of the three roles', () => {
  test('an organization OWNER who is not an ADMIN sees Associate/Admin/Owner all offerable', async ({ browser }) => {
    // The precondition: the actor really is an owner and not an admin.
    expect(await organizationRolesOf(orgMain.id, orgOwnerNotAdmin.id)).toEqual([
      OrganizationRole.ASSOCIATE,
      OrganizationRole.OWNER,
    ]);
    await withUi(browser, orgOwnerNotAdmin, async page => {
      await page.goto(associatesUrl());
      await page.getByRole('button', { name: 'Invite', exact: true }).click();
      await page.getByRole('button', { name: 'Choose roles for the invitees' }).click();
      await expect(page.getByRole('checkbox', { name: 'Associate' })).toBeChecked();
      await expect(page.getByRole('checkbox', { name: 'Admin' })).toBeEnabled();
      await expect(page.getByRole('checkbox', { name: 'Owner' })).toBeEnabled();
      // AS1's walk (an ADMIN who is not an OWNER) proves the other half of R1: both affordances are identical by
      // construction (one shared RoleMultiSelect), so together the two walks cover "both may offer any of the three".
    });
  });
});

test.describe('U1-AS8 (UI half) — a plain associate is refused the organization settings surface', () => {
  test('navigating to the Associates settings tab does not land there', async ({ browser }) => {
    await withUi(browser, plainAssociateAS8, async page => {
      await page.goto(associatesUrl());
      // The product sends a plain associate to the organization profile. Pin that landing, not merely "somewhere
      // other than one URL": an admin stays on /settings/associates and must turn every line below red.
      await expect(page).not.toHaveURL(/\/settings\/(associates|community)/, { timeout: 15_000 });
      await expect(page).toHaveURL(new RegExp(`/organization/${orgMain.nameID}/?$`));
      await expect(page.getByRole('heading', { name: 'Associates', exact: true })).toHaveCount(0);
      await expect(page.getByRole('heading', { name: 'Pending applications & invitations' })).toHaveCount(0);
    });
  });
});

// ─── API safety-net walk — AS3, AS4, AS6, AS8's API half ──────────────────
//
// None of these outcomes has an honest UI path: the invite dialog's candidate
// search already excludes an existing associate/invited/applied user, and a
// plain associate cannot reach the dialog. The mutation is public API and must
// stay correct for any other caller, so each typed outcome is asserted at the
// layer where it is reachable.

test.describe('U1-AS3 — role-offer caps are enforced at invite time', () => {
  // Sent (2026-12-07, organization with 6 of 6 admins, as its admin):
  //   invite(resource: <org>, input: { actors: [<user>], roles: ["associate", "admin"], message: "m" })
  // Came back: [{ outcome: NOT_ALLOWED, request: null }] — the same answer as without a full cap, and the same for
  // roles ["associate", "owner"] on an organization with no owner. Expected: EXTRA_ROLE_LIMIT_REACHED at the cap.
  // Full bodies; each fills its own capped organization (the fill asserts that the cap is exactly full) and seeds
  // its own overflow user, so a skipped case does no work.
  const capCase = async (role: typeof OrganizationRole.ADMIN | typeof OrganizationRole.OWNER, cap: number, fillers: TestUser[]) => {
    const capOrg = await createTestOrganization({ displayName: `US1 AS3 ${role} ${runSuffix}` });
    seededLater.organizations.push(capOrg);
    const overflow = await registerWalkUser(`US1 As3${role}Overflow`);
    seededLater.users.push(overflow);
    // An organization's creator already holds Admin; the Owner cap needs an admin to exist first (the creator).
    await fillRoleToCap(capOrg.id, role, cap, fillers);
    const res = must(
      await invite(
        capOrg.id,
        { actors: [overflow.id], roles: [OrganizationRole.ASSOCIATE, role], message: `US1 AS3 ${role} overflow ${runSuffix}` },
        TestUser.GLOBAL_ADMIN
      ),
      `invite offering ${role}`
    ).invite[0];
    expect(res?.outcome).toEqual(InviteOutcomeKind.ExtraRoleLimitReached);
    expect(res?.request).toBeFalsy();
    expect(await openOrganizationRequestsFor(capOrg.id, overflow.id)).toEqual([]);
  };

  test('U1-AS3a: offering Admin once six admins are already granted returns "role limit reached" and creates nothing', async () => {
    test.skip(true, DEFECT_2);
    test.setTimeout(240_000);
    await capCase(OrganizationRole.ADMIN, 6, [
      TestUser.GLOBAL_SUPPORT_ADMIN,
      TestUser.GLOBAL_LICENSE_ADMIN,
      TestUser.SPACE_MEMBER,
      TestUser.SUBSPACE_MEMBER,
      TestUser.SUBSUBSPACE_MEMBER,
      TestUser.NON_SPACE_MEMBER,
    ]);
  });

  test('U1-AS3b: offering Owner once three owners are already granted returns "role limit reached" and creates nothing', async () => {
    test.skip(true, DEFECT_2);
    test.setTimeout(240_000);
    await capCase(OrganizationRole.OWNER, 3, [TestUser.SPACE_ADMIN, TestUser.SUBSPACE_ADMIN, TestUser.SUBSUBSPACE_ADMIN]);
  });
});

test.describe('US1-AS4 — pre-existing state produces the typed outcome, never a duplicate row', () => {
  test('inviting an existing associate returns the "already an associate" typed outcome', async () => {
    const outcome = await inviteAsAssociate(as4AlreadyAssociate.id, `US1 AS4 dup ${runSuffix}`, TestUser.GLOBAL_ADMIN);
    expect(outcome.outcome).toBe(InviteOutcomeKind.AlreadyMember);
    expect(outcome.request).toBeNull();
    // Nothing was created, and the associate is still exactly an associate.
    expect(await openOrganizationRequestsFor(orgMain.id, as4AlreadyAssociate.id)).toEqual([]);
    expect(await organizationRolesOf(orgMain.id, as4AlreadyAssociate.id)).toEqual([OrganizationRole.ASSOCIATE]);
  });

  test('re-inviting an already-invited user returns the "already invited" typed outcome', async () => {
    const outcome = await inviteAsAssociate(as4AlreadyInvited.id, `US1 AS4 dup ${runSuffix}`, TestUser.GLOBAL_ADMIN);
    expect(outcome.outcome).toBe(InviteOutcomeKind.AlreadyInvited);
    // Behaviour change: Phoenix returns no request with ALREADY_INVITED (legacy returned the existing invitation,
    // server#5088). "No second row" is therefore read back from the organization's pending list: the one open
    // invitation for this user is still the pre-seeded one, with its original message.
    expect(outcome.request).toBeNull();
    expect(await openOrganizationRequestsFor(orgMain.id, as4AlreadyInvited.id)).toEqual([
      { id: as4AlreadyInvitedInvitationId, state: RequestState.Invited, direction: RequestDirection.Outbound },
    ]);
    const existing = (await readOrganizationRequests(orgMain.id)).find(r => r.id === as4AlreadyInvitedInvitationId);
    expect(existing?.message).toBe(`US1 AS4 pre-seeded invitation ${runSuffix}`);
  });

  test('inviting a user with an open application returns the "has an open application" typed outcome', async () => {
    const outcome = await inviteAsAssociate(as4OpenApplication.id, `US1 AS4 dup ${runSuffix}`, TestUser.GLOBAL_ADMIN);
    expect(outcome.outcome).toBe(InviteOutcomeKind.OpenApplication);
    expect(outcome.request).toBeNull();
    // No invitation beside the application: the user's one open row is still the application.
    expect(await openOrganizationRequestsFor(orgMain.id, as4OpenApplication.id)).toEqual([
      { id: as4OpenApplicationId, state: RequestState.New, direction: RequestDirection.Inbound },
    ]);
  });
});

test.describe('US1-AS6 — an email address on an organization role set creates a platform invitation', () => {
  test('an invitedUserEmails entry is accepted: the typed outcome is INVITED_TO_PLATFORM_AND_ROLE_SET and the row is cleaned up', async () => {
    const email = `nobody-on-platform-${runSuffix}@example.com`;
    const outcomes = must(
      await invite(
        orgMain.id,
        { emails: [email], roles: [OrganizationRole.ASSOCIATE], message: `US1 AS6 ${runSuffix}` },
        TestUser.GLOBAL_ADMIN
      ),
      'invite by email'
    ).invite;
    expect(outcomes).toHaveLength(1);
    const outcome = outcomes[0];
    // Phoenix's name for the legacy INVITED_TO_PLATFORM_AND_ROLE_SET: SENT, with a request addressed to the email
    // (no actor yet) on this organization.
    expect(outcome.outcome).toBe(InviteOutcomeKind.Sent);
    expect(outcome.email).toBe(email);
    expect(outcome.actor).toBeNull();
    const invitation = outcome.request;
    expect(invitation?.id).toBeTruthy();
    expect(invitation?.email).toBe(email);
    expect(invitation?.actor).toBeNull();
    expect(invitation?.state).toBe(RequestState.Invited);
    expect(invitation?.resource.id).toBe(orgMain.id);
    expect(invitation?.roles).toEqual([OrganizationRole.ASSOCIATE]);

    // Nothing is left behind: revoke the email invitation again.
    const cancelled = must(
      await respondToRequest(invitation!.id, RequestEvent.CANCEL, TestUser.GLOBAL_ADMIN),
      'cancel the email invitation'
    ).respondToRequest.request;
    expect(cancelled?.state).toBe(RequestState.Cancelled);
    const stillOpen = (await readOrganizationRequests(orgMain.id)).filter(
      r => r.email === email && r.state === RequestState.Invited
    );
    expect(stillOpen).toEqual([]);
  });
});

test.describe('US1-AS8 (API half) — a plain associate cannot invite through the API', () => {
  test('inviteForEntryRoleOnRoleSet is refused with a forbidden-policy error', async () => {
    // Precondition: the caller really is an associate and nothing more.
    expect(await organizationRolesOf(orgMain.id, plainAssociateAS8.id)).toEqual([OrganizationRole.ASSOCIATE]);

    const res = await invite(
      orgMain.id,
      { actors: [as4AlreadyInvited.id], roles: [OrganizationRole.ASSOCIATE], message: 'US1 AS8 probe' },
      plainAssociateAS8.actor
    );
    expect(res.data).toBeFalsy();
    const errors = res.error?.errors ?? [];
    expect(errors.length).toBeGreaterThan(0);
    // Phoenix's refusal code (legacy FORBIDDEN_POLICY).
    expect(errors[0].code).toBe(PhoenixErrorCode.FORBIDDEN);
  });
});
