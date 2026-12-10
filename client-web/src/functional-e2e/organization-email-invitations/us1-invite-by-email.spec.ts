// User Story 1: "An organization admin invites someone who is not on Alkemio yet,
// by email" (priority 1).
//
// server-api coverage (same scenarios as it-specs, repository-internal detail):
//   server-api/src/functional-api/roleset/associates/organization-associate-invitation-external.it-spec.ts
//
// @forge-acceptance
//
// Re-checked on Phoenix (local stack, 2026-12-07 — Phoenix 78226a9, client 60a2f211f). Organizations can be created
// now and an email invitation is `invite(organization, { emails })` → a request carrying the address, so the API
// walks can run; the dialog walks cannot:
//
// PHOENIX DEFECT (DEFECT-1): AS1, AS2 → AS4 → AS7 and AS5 are driven through the organization's own Associates tab
// (/organization/<nameID>/settings/community, its invite dialog and pending table), and every organization page
// shows the error page "Oops! Looks like something went wrong: unavailable": the client's NativeOrganizationProfile
// query selects `can { … invite … }` on the organization and Phoenix answers the whole node UNAVAILABLE (walked
// as an organization admin, 2026-12-07; /settings/community redirects to /settings/associates and shows the same).
// AS2, AS5 and AS7 also offer "Associate + Admin", which DEFECT-2 refuses.
//
// PHOENIX DEFECT (DEFECT-2): AS6 offers Admin in an organization invitation; Phoenix answers NOT_ALLOWED.
//
// PHOENIX DEFECT (DEFECT-12): AS8's Platform Support half — Support can create and list an organization's email
// invitation but is refused the revoke.
//
// Re-checked on server-go 8483734 + client-web 65fec90 (2026-12-10, test-suites#799): organization pages open
// (DEFECT-1 is fixed), so AS1 runs through the dialog. AS2 -> AS4 -> AS7, AS5 and AS6 are ported in full and stay
// skipped on DEFECT-2 (they offer Admin) and DEFECT-11 (no mail). AS3 runs. The pre-port file is in git history
// (git show d0a79b7:client-web/src/functional-e2e/organization-email-invitations/us1-invite-by-email.spec.ts).

import { expect, test, type Page } from '@playwright/test';
import {
  PhoenixErrorCode,
  registerTestUser,
  TestUser,
  type TestUserAccount,
} from '@alkemio/tests-lib';
import { DEFECT_11, DEFECT_2, alsoBlockedBy } from '../helpers/organization-skip-reasons';
import {
  addOrganizationAssociate,
  createTestOrganization,
  OrganizationRole,
  setOrganizationRoles,
  type TestOrganization,
} from '../helpers/organization.helper';
import { openPersonaPage } from '../helpers/space-access.helper';
import { fillRoleToCap, tearDownWalk } from '../organization-user-associates/organization-user-associates.helpers';
import {
  baseUrl,
  deleteEmailInvitationRaw,
  errorCodeOf,
  escapeRegExp,
  inviteRaw,
  LANGUAGE_ENDONYMS,
  listInvitations,
  listOpenEmailInvitations,
  listRequestsRaw,
  lookupRequest,
  openEmailAddresses,
  organizationInvitationSubject,
  readEligibleLanguage,
  resendEmailInvitationRaw,
  runSuffix,
  settledMailsTo,
  TestUserManager,
} from './organization-email-invitations.helpers';

test.describe.configure({ mode: 'serial' });

const address = (label: string) => `us081-${label}-${runSuffix}@example.com`;

let org: TestOrganization;
let admin: TestUserAccount; // ADMIN + ASSOCIATE of the organization, not a platform admin
let registeredAs3: TestUserAccount; // AS3 — a registered user, typed by address
/** Everything a skipped-today case seeds in its own body (the day its skip lifts), parked in afterAll. */
const seededLater: { organizations: TestOrganization[]; users: TestUserAccount[] } = { organizations: [], users: [] };

const register = (label: string) => registerTestUser({ name: { first: `Us081${label}${runSuffix}`, last: 'E2E' } });
const asMember = (user: TestUserAccount) => ({ id: user.id, actor: { session: user.session } });
const lateUser = async (label: string) => {
  const user = await register(label);
  seededLater.users.push(user);
  return user;
};

test.beforeAll(async () => {
  test.setTimeout(300_000);
  await TestUserManager.ensure();
  // The platform admin persona creates the organization (and becomes its admin); the walks act as `admin`, an
  // organization admin with no platform role, as the legacy walks did.
  org = await createTestOrganization({ displayName: `EmailInv ${runSuffix}` });
  admin = await register('Admin');
  registeredAs3 = await register('Reg3');
  await addOrganizationAssociate(org.id, asMember(admin), [OrganizationRole.ADMIN]);
});

test.afterAll(async () => {
  await tearDownWalk({
    organizations: [org, ...seededLater.organizations],
    users: [admin, registeredAs3, ...seededLater.users],
  });
});

// ─── UI helpers ───────────────────────────────────────────────────────────

const openInviteDialog = async (page: Page) => {
  await page.goto(`${baseUrl}/organization/${org.nameID}/settings/associates`);
  await page.getByRole('button', { name: 'Invite', exact: true }).click();
  await expect(page.getByRole('dialog').getByText(`Invite associates to "${org.displayName}"`)).toBeVisible();
};

const searchBox = (page: Page) => page.getByRole('textbox', { name: 'Search for users by name or email' });

const addEmailChip = async (page: Page, email: string) => {
  await searchBox(page).fill(email);
  await searchBox(page).press('Enter');
};

const offerAdminRole = async (page: Page) => {
  await page.getByRole('button', { name: 'Choose roles for the invitees' }).click();
  await page.getByRole('checkbox', { name: 'Admin' }).check();
  await page.getByRole('button', { name: 'Choose roles for the invitees' }).click(); // close the popover
};

const pendingRow = (page: Page, email: string) => page.getByRole('row', { name: new RegExp(escapeRegExp(email)) });

// ─── US1-AS1 ──────────────────────────────────────────────────────────────

test.describe('US1-AS1 — the dialog offers the registered-user search and email paste, the suggested language, a pre-filled message and the role choice', () => {
  test('an organization admin who is not a platform admin sees all of them', async ({ browser }) => {
    test.setTimeout(120_000);
    const { eligible } = await readEligibleLanguage();
    const ui = await openPersonaPage(browser, admin.email);
    try {
      const page = ui.page;
      await openInviteDialog(page);

      await expect(searchBox(page)).toBeVisible();
      await expect(page.getByText('Search for people below or directly add their email address')).toBeVisible();

      // The suggested-language control is there exactly when the platform lists a language besides the default.
      const language = page.getByRole('combobox', { name: /Suggested language for invitee/i });
      if (eligible) await expect(language).toBeVisible();
      else await expect(language).toHaveCount(0);

      await expect(page.getByLabel('Invitation message')).toHaveValue(new RegExp(escapeRegExp(org.displayName)));

      await page.getByRole('button', { name: 'Choose roles for the invitees' }).click();
      const associate = page.getByRole('checkbox', { name: 'Associate' });
      await expect(associate).toBeChecked();
      await expect(associate).toBeDisabled();
      await expect(page.getByRole('checkbox', { name: 'Admin' })).toBeEnabled();
      await expect(page.getByRole('checkbox', { name: 'Owner' })).toBeEnabled();

      // At most one of Admin / Owner (FR-002): choosing Owner after Admin replaces it.
      await page.getByRole('checkbox', { name: 'Admin' }).check();
      await page.getByRole('checkbox', { name: 'Owner' }).click();
      await expect(page.getByRole('checkbox', { name: 'Owner' })).toBeChecked();
      await expect(page.getByRole('checkbox', { name: 'Admin' })).not.toBeChecked();
      await expect(associate).toBeChecked();
    } finally {
      await ui.close();
    }
  });
});

// ─── US1-AS2 → AS4 → AS7 (chained on one address) ─────────────────────────
//
// Ported in full from d0a79b7 and kept skipped: the chain offers "Associate + Admin" (DEFECT-2) and every step
// counts the invitation mail (DEFECT-11). The chain's own state is module-level, as in the legacy file.

const SKIP_CHAIN = alsoBlockedBy(DEFECT_2, DEFECT_11);
const chainEmail = `us081-chain-${runSuffix}@example.com`;
const chainMessage = `US1 chain ${runSuffix}`;
let chainInvitationId = '';

test.describe('US1-AS2 → AS4 → AS7 — invite an unknown address, repeat it, then revoke and re-invite', () => {
  test('US1-AS2: a pasted unknown address sent as Associate + Admin with a message and a language reads "Invitation sent", and the pending table shows an external row with the offered role, Revoke and Resend', async ({
    browser,
  }) => {
    test.skip(true, SKIP_CHAIN);
    test.setTimeout(150_000);
    const { eligible } = await readEligibleLanguage();
    const ui = await openPersonaPage(browser, admin.email);
    try {
      const page = ui.page;
      await openInviteDialog(page);

      await addEmailChip(page, chainEmail);
      await page.getByLabel('Invitation message').fill(chainMessage);
      await offerAdminRole(page);
      if (eligible) {
        await page.getByRole('combobox', { name: /Suggested language for invitee/i }).click();
        await page.getByRole('option', { name: LANGUAGE_ENDONYMS[eligible] ?? eligible }).click();
      }
      await page.getByRole('button', { name: 'Send' }).click();
      await expect(page.getByRole('dialog').getByText('Invitation sent', { exact: true })).toBeVisible({
        timeout: 20_000,
      });
      await page.getByRole('button', { name: 'Close', exact: true }).click();

      // The pending table: no name, the address, "Invited (external)", the offered role, and both row actions.
      const row = pendingRow(page, chainEmail);
      await expect(row).toBeVisible({ timeout: 15_000 });
      await expect(row).toContainText('Invited (external)');
      await expect(row).toContainText('Associate + Admin');
      await expect(row.getByRole('button', { name: 'Revoke invitation' })).toBeVisible();
      await expect(row.getByRole('button', { name: 'Resend invitation email' })).toBeVisible();

      // The server's record: roles, message and language carried, created by the admin.
      const listed = (await listOpenEmailInvitations(org.id, admin.email)).data?.lookup.roleSet.platformInvitations ?? [];
      const listedRow = listed.find(p => p.email === chainEmail);
      expect(listedRow).toBeDefined();
      const record = await lookupRequest(org.id, listedRow!.id, admin.email);
      expect(record?.email).toEqual(chainEmail);
      expect(record?.roles).toEqual(expect.arrayContaining([OrganizationRole.ASSOCIATE, OrganizationRole.ADMIN]));
      expect(record?.message).toEqual(chainMessage);
      if (eligible) expect(record?.language).toEqual(eligible);
      expect(record?.state).toEqual('INVITED');
      expect(record?.createdBy?.id).toEqual(admin.id);
      chainInvitationId = record!.id;

      // Exactly one email, on the organization template: the count is read once it has settled, so a second mail
      // landing late would still fail it.
      const mails = await settledMailsTo(chainEmail, 1);
      expect(mails).toHaveLength(1);
      expect(mails[0].subject).toEqual(organizationInvitationSubject(org.displayName));

      expect(await openEmailAddresses(org.id, admin.email)).toContain(chainEmail);
    } finally {
      await ui.close();
    }
  });

  test('US1-AS4: inviting the same address again reads "Already invited" — no second row, no second email', async ({
    browser,
  }) => {
    test.skip(true, SKIP_CHAIN);
    test.setTimeout(150_000);
    const ui = await openPersonaPage(browser, admin.email);
    try {
      const page = ui.page;
      await openInviteDialog(page);
      await addEmailChip(page, chainEmail);
      await page.getByRole('button', { name: 'Send' }).click();
      await expect(page.getByRole('dialog').getByText('Already invited', { exact: true })).toBeVisible({
        timeout: 20_000,
      });

      const addresses = await openEmailAddresses(org.id, admin.email);
      expect(addresses.filter(a => a === chainEmail)).toHaveLength(1);
      expect(await settledMailsTo(chainEmail, 1)).toHaveLength(1);
    } finally {
      await ui.close();
    }
  });

  test('US1-AS7: Revoke (confirmed) removes the row and the record; re-inviting creates a fresh row and sends a new email', async ({
    browser,
  }) => {
    test.skip(true, SKIP_CHAIN);
    test.setTimeout(180_000);
    // Before the revoke, the platform admin reads the invitation.
    const present = await lookupRequest(org.id, chainInvitationId, TestUser.GLOBAL_ADMIN);
    expect(present?.id, 'the invitation reads back before the revoke').toEqual(chainInvitationId);

    const ui = await openPersonaPage(browser, admin.email);
    try {
      const page = ui.page;
      await page.goto(`${baseUrl}/organization/${org.nameID}/settings/associates`);
      const row = pendingRow(page, chainEmail);
      await expect(row).toBeVisible({ timeout: 15_000 });
      await row.getByRole('button', { name: 'Revoke invitation' }).click();
      // Revoking destroys a pending invitation, so it is confirmed: answer the dialog explicitly. The row's button
      // and the dialog's share a name, hence the scope.
      await page.getByRole('alertdialog').getByRole('button', { name: 'Revoke invitation' }).click();
      await expect(pendingRow(page, chainEmail)).toHaveCount(0, { timeout: 15_000 });

      // The row leaves the table once the mutation resolves; poll the server read rather than racing the refetch.
      await expect.poll(() => openEmailAddresses(org.id, admin.email), { timeout: 10_000 }).not.toContain(chainEmail);
      // server-go cancels the request: it reads back CANCELLED, or is no longer listed.
      const gone = await lookupRequest(org.id, chainInvitationId, TestUser.GLOBAL_ADMIN);
      if (gone) expect(gone.state).toEqual('CANCELLED');

      // Re-inviting creates a fresh invitation and a fresh email. Baseline from a settled read: a late mail of the
      // earlier steps must not be counted as the re-invite's.
      const mailsBefore = (await settledMailsTo(chainEmail)).length;
      const reinvite = await inviteRaw(org.id, admin.email, {
        emails: [chainEmail],
        roles: [OrganizationRole.ADMIN],
        message: chainMessage,
      });
      expect(reinvite.errors).toEqual([]);
      const outcome = reinvite.data?.invite[0];
      expect(outcome?.outcome).toEqual('SENT');
      expect(outcome?.request?.id).not.toEqual(chainInvitationId);
      chainInvitationId = outcome!.request!.id;
      expect(await settledMailsTo(chainEmail, mailsBefore + 1)).toHaveLength(mailsBefore + 1);
    } finally {
      await ui.close();
    }
  });
});

// ─── US1-AS5 (through the dialog) ─────────────────────────────────────────

test.describe('US1-AS5 — a mixed batch gives every chip its own outcome', () => {
  test('a picked user, a new address, a registered address and the picked user typed as an email: the picked user is invited once, the new address gets an email invitation, and no "role limit" outcome lands anywhere', async ({
    browser,
  }) => {
    test.skip(true, SKIP_CHAIN);
    test.setTimeout(180_000);
    const picked = await lateUser('Picked');
    const registeredAs5 = await lateUser('Reg5');
    const newAddress = `us081-mixed-${runSuffix}@example.com`;

    const ui = await openPersonaPage(browser, admin.email);
    try {
      const page = ui.page;
      await openInviteDialog(page);
      // The picked user's run-unique first name is typed into the picker, then the row is chosen.
      await searchBox(page).fill(`Us081Picked${runSuffix}`);
      await page.getByRole('button', { name: new RegExp(`Us081Picked${runSuffix}`) }).click();
      await addEmailChip(page, newAddress);
      await addEmailChip(page, registeredAs5.email);
      await addEmailChip(page, picked.email);
      await offerAdminRole(page);
      await page.getByRole('button', { name: 'Send' }).click();

      const dialog = page.getByRole('dialog');
      await expect(dialog.getByText('Invitation sent', { exact: true }).first()).toBeVisible({ timeout: 20_000 });
      // No outcome lands on the wrong chip: nothing here can be a role-limit or a failure.
      await expect(dialog.getByText('The offered role limit has been reached')).toHaveCount(0);
      await expect(dialog.getByText('Invitation failed.')).toHaveCount(0);

      // The server agrees: P once (as an existing user), R once, the new address as an email row.
      const invitations = await listInvitations(org.id, admin.email);
      expect(invitations.filter(i => i.actor?.id === picked.id)).toHaveLength(1);
      expect(invitations.filter(i => i.actor?.id === registeredAs5.id)).toHaveLength(1);
      const addresses = await openEmailAddresses(org.id, admin.email);
      expect(addresses).toContain(newAddress);
      expect(addresses).not.toContain(picked.email);
      expect(addresses).not.toContain(registeredAs5.email);
    } finally {
      await ui.close();
    }
  });
});

// ─── API walks: AS3, AS6, AS8 ─────────────────────────────────────────────

test.describe("US1-AS3 — a registered user's stored address typed exactly is a normal invitation", () => {
  test('the outcome is INVITED_TO_ROLE_SET for that user and no email-invitation row exists', async () => {
    const res = await inviteRaw(org.id, admin.email, { emails: [registeredAs3.email], roles: [] });
    expect(res.errors).toEqual([]);
    const outcome = res.data?.invite[0];
    // Phoenix has one outcome for an invitation that was created (`SENT`; the legacy server told
    // INVITED_TO_ROLE_SET from INVITED_TO_PLATFORM_AND_ROLE_SET). What makes it a normal invitation is the request:
    // it is addressed to the registered user (an actor), not to the address.
    expect(outcome?.outcome).toEqual('SENT');
    expect(outcome?.email).toEqual(registeredAs3.email);
    expect(outcome?.request?.actor?.id).toEqual(registeredAs3.id);
    expect(outcome?.request?.email).toBeNull();
    expect(await openEmailAddresses(org.id, admin.email)).not.toContain(registeredAs3.email);

    // The organization's list agrees: one open invitation for that user, and it is the one the outcome returned.
    const requests = (await listRequestsRaw(org.id, admin.email)).data ?? [];
    const forUser = requests.filter(r => r.actor?.id === registeredAs3.id);
    expect(forUser.map(r => [r.id, r.state, r.email])).toEqual([[outcome?.request?.id, 'INVITED', null]]);
  });
});

test.describe('US1-AS6 — no invite-time role cap for an email invitee; the existing-user advisory is unchanged', () => {
  // PHOENIX DEFECT (DEFECT-2): both halves of the case offer Admin in an organization invitation — an email
  // invitation offering Admin that must be created although six admins exist, and a registered user who must get
  // EXTRA_ROLE_LIMIT_REACHED. server-go answers NOT_ALLOWED to any organization invitation that offers Admin or
  // Owner, by address or by actor (probed 2026-12-07; `credential_allowed_role` gives the admin and owner roles no
  // `invite` entry mode), so the capacity outcome is unreachable. The full body is below.
  test('with six admins an email invitation offering Admin is created and emailed, while a registered user gets the role-limit outcome', async () => {
    test.skip(true, DEFECT_2);
    test.setTimeout(240_000);
    const capOrg = await createTestOrganization({ displayName: `EmailInvCap ${runSuffix}` });
    seededLater.organizations.push(capOrg);
    const capInvitee = await lateUser('Cap');
    // Admin to its cap (6): the creator already holds Admin, harness personas fill the rest, and the fill asserts
    // that the cap is exactly full.
    await fillRoleToCap(capOrg.id, OrganizationRole.ADMIN, 6, [
      TestUser.GLOBAL_LICENSE_ADMIN,
      TestUser.SPACE_MEMBER,
      TestUser.SUBSPACE_MEMBER,
      TestUser.SUBSUBSPACE_MEMBER,
      TestUser.NON_SPACE_MEMBER,
      TestUser.SPACE_ADMIN,
      TestUser.SUBSPACE_ADMIN,
    ]);

    const capAddress = `us081-cap-${runSuffix}@example.com`;
    const res = await inviteRaw(capOrg.id, TestUser.GLOBAL_ADMIN, {
      emails: [capAddress],
      roles: [OrganizationRole.ADMIN],
    });
    expect(res.errors).toEqual([]);
    expect(res.data?.invite[0]?.outcome).toEqual('SENT');
    expect(await settledMailsTo(capAddress, 1)).toHaveLength(1);

    const advisory = await inviteRaw(capOrg.id, TestUser.GLOBAL_ADMIN, {
      actorIds: [capInvitee.id],
      roles: [OrganizationRole.ADMIN],
    });
    expect(advisory.errors).toEqual([]);
    expect(advisory.data?.invite[0]?.outcome).toEqual('EXTRA_ROLE_LIMIT_REACHED');
  });
});

test.describe('US1-AS8 — who may invite by email, list, revoke and resend', () => {
  // PHOENIX DEFECT (DEFECT-12): Platform Support can invite by email and list (`invite` → SENT, `requests` lists
  // the row) but cannot revoke: `respondToRequest(<its own invitation>, 'cancel')` as global.support@alkem.io
  // answers FORBIDDEN (run with the skip lifted, alone, 2026-12-07: every step before it passes — the plain
  // associate and the registered non-admin are refused, the OWNER can invite, list, resend and revoke — and the
  // walk stops at the Support revoke). The legacy rule (workspace#090, server#6708) lets Support invite, list and
  // revoke. Phoenix's CANCEL transition of an email invitation needs DELETE on the request, which the Support role
  // does not get from the organization although it gets the invite. The walk is kept below, ported.
  test.skip(
    'a plain associate and a registered non-admin are refused the invite; an OWNER and platform support can invite, list, revoke and resend (workspace#090 re-allowed Support) (PHOENIX DEFECT (DEFECT-12): Platform Support can invite and list but is refused the revoke — FORBIDDEN)',
    async () => {
      test.setTimeout(240_000);
      const owner = await register('Owner'); // OWNER, not an admin
      const plainAssociate = await register('Plain'); // ASSOCIATE only
      const nonAdmin = await register('NonAdmin'); // registered, no role on the organization
      await addOrganizationAssociate(org.id, asMember(owner));
      await setOrganizationRoles(org.id, owner.id, [OrganizationRole.ASSOCIATE, OrganizationRole.OWNER]);
      await addOrganizationAssociate(org.id, asMember(plainAssociate));
      const supportEmail = TestUserManager.users.globalSupportAdmin.email;

      const seededEmail = address('as8-seed');
      const seeded = await inviteRaw(org.id, admin.email, { emails: [seededEmail], roles: [] });
      const seededId = seeded.data?.invite[0]?.request?.id ?? '';
      expect(seededId, seeded.raw).toBeTruthy();

      for (const [label, persona] of [
        ['plain', plainAssociate],
        ['nonadmin', nonAdmin],
      ] as const) {
        const attempted = address(`as8-${label}`);
        const invite = await inviteRaw(org.id, persona.email, { emails: [attempted], roles: [] });
        expect(invite.errors.length, `${label} invite`).toBeGreaterThan(0);
        expect(errorCodeOf(invite)).toBe(PhoenixErrorCode.FORBIDDEN);

        // Phoenix does not refuse the list: it answers only the requests the caller may see (its own), so the
        // organization's email invitations are simply not in it.
        const list = await listOpenEmailInvitations(org.id, persona.email);
        expect(list.errors, `${label} list`).toEqual([]);
        expect(list.data?.lookup.roleSet.platformInvitations).toEqual([]);

        // A request the caller may not see reads as missing (NOT_FOUND); that it changed nothing is read back below.
        const revoke = await deleteEmailInvitationRaw(seededId, persona.email);
        expect(revoke.errors.length, `${label} revoke`).toBeGreaterThan(0);
        expect([PhoenixErrorCode.FORBIDDEN, PhoenixErrorCode.NOT_FOUND]).toContain(errorCodeOf(revoke));

        const resend = await resendEmailInvitationRaw(seededId, persona.email);
        expect(resend.errors.length, `${label} resend`).toBeGreaterThan(0);
        expect([PhoenixErrorCode.FORBIDDEN, PhoenixErrorCode.NOT_FOUND]).toContain(errorCodeOf(resend));

        expect(await openEmailAddresses(org.id, admin.email)).not.toContain(attempted);
      }
      // The refused revoke left the seeded row in place.
      expect(await openEmailAddresses(org.id, admin.email)).toContain(seededEmail);

      // An OWNER can do all four.
      const ownerEmail = address('as8-owner');
      const ownerInvite = await inviteRaw(org.id, owner.email, { emails: [ownerEmail], roles: [] });
      expect(ownerInvite.errors).toEqual([]);
      const ownerRowId = ownerInvite.data?.invite[0]?.request?.id ?? '';
      expect(ownerRowId, ownerInvite.raw).toBeTruthy();
      expect(await openEmailAddresses(org.id, owner.email)).toContain(ownerEmail);
      expect((await resendEmailInvitationRaw(ownerRowId, owner.email)).errors).toEqual([]);
      expect((await deleteEmailInvitationRaw(ownerRowId, owner.email)).errors).toEqual([]);

      // workspace#090 (server#6708): Platform Support may invite, list and revoke an organisation's email
      // invitations, by consent only.
      const supportInvitee = address('as8-support');
      const supportInvite = await inviteRaw(org.id, supportEmail, { emails: [supportInvitee], roles: [] });
      expect(supportInvite.errors).toEqual([]);
      const supportRowId = supportInvite.data?.invite[0]?.request?.id ?? '';
      expect(supportRowId, supportInvite.raw).toBeTruthy();
      // The organisation admin's own list shows the row Support created, and so does Support's.
      expect(await openEmailAddresses(org.id, admin.email)).toContain(supportInvitee);
      expect(await openEmailAddresses(org.id, supportEmail)).toContain(supportInvitee);
      expect((await deleteEmailInvitationRaw(supportRowId, supportEmail)).errors).toEqual([]);
      expect(await openEmailAddresses(org.id, admin.email)).not.toContain(supportInvitee);
    }
  );
});
