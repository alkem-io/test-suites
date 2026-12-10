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
// AS3 runs. The pre-port file is in git history
// (git show d0a79b7:client-web/src/functional-e2e/organization-email-invitations/us1-invite-by-email.spec.ts).

import { expect, test } from '@playwright/test';
import { PhoenixErrorCode, registerTestUser, type TestUserAccount } from '@alkemio/tests-lib';
import {
  addOrganizationAssociate,
  createTestOrganization,
  OrganizationRole,
  setOrganizationRoles,
  type TestOrganization,
} from '../helpers/organization.helper';
import {
  deleteEmailInvitationRaw,
  errorCodeOf,
  inviteRaw,
  listOpenEmailInvitations,
  listRequestsRaw,
  openEmailAddresses,
  resendEmailInvitationRaw,
  runSuffix,
  TestUserManager,
} from './organization-email-invitations.helpers';

test.describe.configure({ mode: 'serial' });

const DEFECT_2 = 'PHOENIX DEFECT (DEFECT-2): an organization invitation offering Admin or Owner is refused NOT_ALLOWED';
const NOT_PORTED =
  'TEST NOT PORTED: organization pages open again since server-go 802cf14 (2026-12-10; DEFECT-1, Organization.can.invite, is fixed), but the body of this case has not been ported to Phoenix yet (alkem-io/test-suites#799)';

const address = (label: string) => `us081-${label}-${runSuffix}@example.com`;

let org: TestOrganization;
let admin: TestUserAccount; // ADMIN + ASSOCIATE of the organization, not a platform admin
let registeredAs3: TestUserAccount; // AS3 — a registered user, typed by address

const register = (label: string) => registerTestUser({ name: { first: `Us081${label}${runSuffix}`, last: 'E2E' } });
const asMember = (user: TestUserAccount) => ({ id: user.id, actor: { session: user.session } });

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

// ─── US1-AS1 ──────────────────────────────────────────────────────────────

test.describe('US1-AS1 — the dialog offers the registered-user search and email paste, the suggested language, a pre-filled message and the role choice', () => {
  test.skip(true, NOT_PORTED);
  test('an organization admin who is not a platform admin sees all of them', async () => {});
});

// ─── US1-AS2 → AS4 → AS7 (chained on one address) ─────────────────────────

test.describe('US1-AS2 → AS4 → AS7 — invite an unknown address, repeat it, then revoke and re-invite', () => {
  test.skip(true, `${NOT_PORTED}; also ${DEFECT_2}`);
  test('US1-AS2: a pasted unknown address sent as Associate + Admin with a message and a language reads "Invitation sent", and the pending table shows an external row with the offered role, Revoke and Resend', async () => {});
  test('US1-AS4: inviting the same address again reads "Already invited" — no second row, no second email', async () => {});
  test('US1-AS7: Revoke (confirmed) removes the row and the record; re-inviting creates a fresh row and sends a new email', async () => {});
});

// ─── US1-AS5 (through the dialog) ─────────────────────────────────────────

test.describe('US1-AS5 — a mixed batch gives every chip its own outcome', () => {
  test.skip(true, `${NOT_PORTED}; also ${DEFECT_2}`);
  test('a picked user, a new address, a registered address and the picked user typed as an email: the picked user is invited once, the new address gets an email invitation, and no "role limit" outcome lands anywhere', async () => {});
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
  // EXTRA_ROLE_LIMIT_REACHED. Phoenix answers NOT_ALLOWED to any organization invitation that offers Admin or Owner,
  // by address or by actor: `invite(org, { emails: [<new address>], roles: ['associate', 'admin'] })` as the
  // organization's admin → outcome NOT_ALLOWED, no request (probed 2026-12-07); `credential_allowed_role` gives the
  // organization's admin and owner roles no `invite` entry mode, so the capacity outcome is unreachable.
  test.skip(true, 'PHOENIX DEFECT (DEFECT-2): an organization invitation offering Admin or Owner is refused NOT_ALLOWED');
  test('with six admins an email invitation offering Admin is created and emailed, while a registered user gets the role-limit outcome', async () => {});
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
