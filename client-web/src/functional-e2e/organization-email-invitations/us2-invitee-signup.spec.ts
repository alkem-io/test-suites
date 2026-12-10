// User Story 2: "The invitee receives a dedicated email, signs up and responds"
// (priority 1).
//
// server-api coverage (registration precedence, conversion, deletion):
//   server-api/src/functional-api/roleset/associates/organization-email-invitation-registration.it-spec.ts
//   server-api/src/functional-api/notifications/organization/associate-email-invitation.it-spec.ts
//
// @forge-acceptance
//
// Not runnable on server-go today (re-checked on the local stack, 2026-12-07 — Phoenix 78226a9, client 60a2f211f;
// ported in full and kept skipped under test-suites#799 against server-go 8483734 + client-web 65fec90).
// Organizations can be created now and `invite(organization, { emails: [<address>] })` answers SENT with a request
// carrying the address, but the story starts from the email, and three defects stand in its way:
//
// PHOENIX DEFECT (DEFECT-11): an organization email invitation sends no email. Probed twice: an address invited to
// an organization got no mail in 12 s (nor later), while an address invited to a Space in the same run got
// "Invitation to join <Space>" with its /home?dialog=invitations link; `resendInvitation` on the organization
// invitation answers without error and mails nothing either. In Phoenix the invitation mail is drafted only for a
// Space (internal/adapter/postgres/queries/notification_intake.sql, PendingNotificationInvitation joins `space` on
// the request's parent; internal/kind/notification_invitation.go builds "Invitation to join <space>" only).
//
// PHOENIX DEFECT (DEFECT-2): every invitation of this story offers "Associate + Admin", and an organization
// invitation offering Admin or Owner is refused NOT_ALLOWED, by address as well as by actor.
//
// (DEFECT-1, the organization pages showing the error page, is fixed since server-go 802cf14: the Associates tab
// renders.) Every case below is ported with its full body and skipped at its first statement, so a set-up that threw
// would turn a skip into a red: the invitations are therefore created inside the cases that need them, never in
// `beforeAll`.
//
// What is behind them (probed through the API with an Associate-only invitation, 2026-12-07): registering the
// invited address converts the invitation — the email row goes ARCHIVED and an INVITED request for the new user
// appears with the same roles, message, language and inviter, listed in the user's `viewer.pendingInvitations`
// with accept / reject; resending the consumed email row answers VALIDATION.
//
// The pre-port file is in git history
// (git show d0a79b7:client-web/src/functional-e2e/organization-email-invitations/us2-invitee-signup.spec.ts).

import {
  expect,
  test as baseTest,
  type BrowserContext,
  type Page,
} from '@playwright/test';
import { TestUser, testConfig } from '@alkemio/tests-lib';
import { fillUpSignInPageElements, pressSignInButtonSignInPage } from '../identity-flows/signin-page-objects';
import { DEFECT_11, DEFECT_2, alsoBlockedBy } from '../helpers/organization-skip-reasons';
import { addOrganizationAssociate, OrganizationRole, type TestOrganization } from '../helpers/organization.helper';
import { openPersonaPage } from '../helpers/space-access.helper';
import {
  getUserIdsInRole,
  organizationRolesOf,
  tearDownWalk,
} from '../organization-user-associates/organization-user-associates.helpers';
import {
  baseUrl,
  createDomainJoinOrganization,
  decodeMailBody,
  escapeRegExp,
  inviteRaw,
  invitationLinkFromMail,
  listInvitations,
  listOpenEmailInvitations,
  openEmailAddresses,
  organizationInvitationSubject,
  readEligibleLanguage,
  registerUserAtAddress,
  runSuffix,
  settledMailsTo,
} from './organization-email-invitations.helpers';

baseTest.describe.configure({ mode: 'serial' });

const DUTCH = 'nl';
const DUTCH_SKIP_REASON = `the stack does not list '${DUTCH}' as an eligible language, so the invitation cannot seed the Dutch interface`;

// The walk is language-agnostic: when the invitation seeds Dutch the dialog labels are Dutch, otherwise the
// platform default (English) applies. Only the dedicated language assertion needs Dutch.
const labelsFor = (dutch: boolean) =>
  dutch
    ? {
        // Dutch copy as of client-web#10435 ("betrokkene" replaced "geassocieerde").
        section: 'Uitnodigingen als betrokkene',
        offeredRole: 'Betrokkene + Beheerder',
        detailTitle: (organization: string) => `Uitnodiging om betrokkene te worden bij ${organization}`,
        invitedBy: (name: string) => `Uitgenodigd door ${name}`,
        associate: 'Betrokkene',
        admin: 'Beheerder',
      }
    : {
        section: 'Associate Invitations',
        offeredRole: 'Associate + Admin',
        detailTitle: (organization: string) => `Invitation to associate with ${organization}`,
        invitedBy: (name: string) => `Invited by ${name}`,
        associate: 'Associate',
        admin: 'Admin',
      };

const domain = `inv081${runSuffix}.example.com`.toLowerCase();
const secretPhrase = `secret-phrase-${runSuffix}`;
const welcomeMessage = `<b>hi</b> ${secretPhrase}`;

const adminEmail = `us081b-admin-${runSuffix}@${testConfig.personaEmailDomain}`;
const invitee1Email = `new1-${runSuffix}@${domain}`; // AS1, AS2, AS3 — the full walk
const invitee4Email = `new4-${runSuffix}@${domain}`; // AS4, AS6 — same-domain precedence
const controlEmail = `control-${runSuffix}@${domain}`; // AS4 — no invitation, still auto-joined

type Account = Awaited<ReturnType<typeof registerUserAtAddress>>;
let org: TestOrganization | undefined;
let admin: Account | undefined;
let eligibleLanguage: string | undefined;
let invitationLink: string | undefined;
let invitee1: Account | undefined;
let invitee4: Account | undefined;
let control: Account | undefined;

let inviteeContext: BrowserContext | undefined;
let inviteePage: Page | undefined;

const labels = () => labelsFor(eligibleLanguage === DUTCH);

/**
 * Creates the organisation, its admin and the two email invitations (invitee 1 offered Associate + Admin with markup
 * in the message, invitee 4 offered Admin), once, from the first case that runs. Both invitations are created while
 * neither address has an account. In the set-up of a skipped-today case this would throw (DEFECT-2).
 */
let seeded = false;
const seed = async () => {
  if (seeded) return;
  seeded = true;
  org = await createDomainJoinOrganization('SignupOrg', domain);
  admin = await registerUserAtAddress(adminEmail, `Us081BAdmin${runSuffix}`);
  await addOrganizationAssociate(
    org.id,
    { id: admin.id, actor: { session: admin.session } },
    [OrganizationRole.ADMIN]
  );
  // The suggested language is pinned to Dutch when the stack offers it, so the Dutch-language assertion can run;
  // otherwise no language is seeded, the walk runs on English labels and only that one assertion skips.
  const { all } = await readEligibleLanguage();
  eligibleLanguage = all.includes(DUTCH) ? DUTCH : undefined;
  for (const [email, message] of [
    [invitee1Email, welcomeMessage],
    [invitee4Email, `US2 AS4 ${runSuffix}`],
  ] as const) {
    const res = await inviteRaw(org.id, adminEmail, {
      emails: [email],
      roles: [OrganizationRole.ADMIN],
      message,
      language: eligibleLanguage,
    });
    if (res.errors.length > 0 || res.data?.invite[0]?.outcome !== 'SENT') {
      throw new Error(`invitation for ${email} was not created: ${res.raw}`);
    }
  }
};

baseTest.afterAll(async () => {
  await inviteeContext?.close().catch(() => undefined);
  await tearDownWalk({ organizations: [org], users: [admin, invitee1, invitee4, control] });
});

// ─── US2-AS1 / US2-AS7 — the email ────────────────────────────────────────

baseTest.describe('US2-AS1 / US2-AS7 — one dedicated email, message escaped and out of the subject', () => {
  baseTest(
    'exactly one mail reaches the address: organization subject, inviter, organization, offered role, the escaped message and a link to the invitations entry point',
    async () => {
      baseTest.skip(true, alsoBlockedBy(DEFECT_11, DEFECT_2));
      baseTest.setTimeout(300_000);
      await seed();
      // Exactly one: read once the count has settled, so a late second mail still fails it.
      const mails = await settledMailsTo(invitee1Email, 1);
      expect(mails).toHaveLength(1);
      const mail = mails[0];

      // The organization template — never the Space external-invitation one.
      expect(mail.subject).toEqual(organizationInvitationSubject(org!.displayName));
      expect(mail.subject).not.toContain(secretPhrase);

      const body = decodeMailBody(mail.body);
      expect(body).toContain(`Us081BAdmin${runSuffix}`);
      expect(body).toContain(org!.displayName);
      expect(body).toContain('Associate + Admin');
      expect(body).toContain(secretPhrase);

      // US2-AS7: markup in the message is shown, never interpreted.
      expect(body).toContain('&lt;b&gt;hi&lt;/b&gt;');
      expect(body).not.toContain('<b>hi</b>');

      // The call to action targets the invitations dialog (the Space mail's /home?dialog=invitations today:
      // confirm it when DEFECT-11 is fixed).
      invitationLink = invitationLinkFromMail(mail.body);
      expect(invitationLink, 'the email carries a call-to-action link to the invitations dialog').toBeTruthy();
      expect(invitationLink).toMatch(/dialog=invitations/);
    }
  );
});

// ─── US2-AS2 → US2-AS3 — follow the link, sign up, answer ─────────────────

baseTest.describe('US2-AS2 → US2-AS3 — follow the link, register, find the invitation, accept it', () => {
  baseTest(
    'US2-AS2: a logged-out invitee following the link is sent to sign-up; after registering with the invited address the pending dialog lists the organization invitation with the role, the inviter and the message',
    async ({ browser }) => {
      baseTest.skip(true, alsoBlockedBy(DEFECT_11, DEFECT_2));
      baseTest.setTimeout(300_000);
      await seed();
      expect(invitationLink).toBeTruthy();
      inviteeContext = await browser.newContext();
      inviteePage = await inviteeContext.newPage();
      const page = inviteePage;

      // Logged out: the invitations link is handed to sign-up with the URL kept as the return URL.
      await page.goto(invitationLink!);
      await expect(page).toHaveURL(/sign_up/, { timeout: 30_000 });
      await expect(page).toHaveURL(/returnUrl=/);

      // Register the invited address. The user is created on first authenticated contact, which is where the open
      // invitation is converted.
      invitee1 = await registerUserAtAddress(invitee1Email, `New1${runSuffix}`);

      // Sign in from the sign-up page; the dashboard consumes `?dialog=invitations` as it opens the dialog, so the
      // URL is not a stable signal: assert the dialog itself.
      await page.getByRole('link', { name: /sign in/i }).first().click();
      await fillUpSignInPageElements(invitee1Email, testConfig.password, page);
      await pressSignInButtonSignInPage(page);

      // The interface language is seeded from the invitation's suggested language (Dutch when the stack offers it,
      // otherwise the platform default), so the labels follow `labels()`.
      const text = labels();
      const list = page.getByRole('dialog');
      const card = list.getByRole('button', { name: new RegExp(escapeRegExp(org!.displayName)) });
      await expect(card).toBeVisible({ timeout: 45_000 });
      await expect(list).toContainText(text.section);
      await expect(card).toContainText(text.offeredRole);

      await card.click();
      const detail = page.getByRole('dialog');
      await expect(detail).toContainText(text.detailTitle(org!.displayName), { timeout: 15_000 });
      await expect(detail).toContainText(text.offeredRole);
      await expect(detail).toContainText(text.invitedBy(`Us081BAdmin${runSuffix} E2E`));
      await expect(detail).toContainText(secretPhrase);
    }
  );

  baseTest("US2-AS2: the invitation dialog opens in the invitation's suggested language (Dutch)", async () => {
    baseTest.skip(true, alsoBlockedBy(DEFECT_11, DEFECT_2));
    baseTest.skip(eligibleLanguage !== DUTCH, DUTCH_SKIP_REASON);
    const detail = inviteePage!.getByRole('dialog');
    await expect(detail).toContainText(`Uitnodiging om betrokkene te worden bij ${org!.displayName}`);
    await expect(detail).toContainText('Betrokkene + Beheerder');
  });

  baseTest('US2-AS3: accepting makes the invitee an associate and an admin, and the Associates tab badges both', async () => {
    baseTest.skip(true, DEFECT_2);
    baseTest.setTimeout(300_000);
    const text = labels();
    const page = inviteePage!;
    // 'Accept' / 'Accepteren': one button on the invitation dialog in either language.
    await page.getByRole('dialog').getByRole('button', { name: /accept/i }).click();

    // Accepting returns to the list (no navigation to a Space) and the card is gone.
    await expect(page.getByRole('dialog')).not.toContainText(text.detailTitle(org!.displayName), {
      timeout: 20_000,
    });

    await expect.poll(async () => getUserIdsInRole(org!.id, OrganizationRole.ASSOCIATE), { timeout: 20_000 }).toContain(
      invitee1!.id
    );
    expect(await getUserIdsInRole(org!.id, OrganizationRole.ADMIN)).toContain(invitee1!.id);
    expect(await organizationRolesOf(org!.id, invitee1!.id)).toEqual([OrganizationRole.ADMIN, OrganizationRole.ASSOCIATE]);

    // Now an admin, the invitee opens the Associates tab and sees their own row with both badges.
    await page.goto(`${baseUrl}/organization/${org!.nameID}/settings/associates`);
    const ownRow = page.getByRole('listitem').filter({
      hasText: new RegExp(escapeRegExp(`New1${runSuffix}`), 'i'),
    });
    await expect(ownRow).toBeVisible({ timeout: 20_000 });
    await expect(ownRow.getByText(text.associate, { exact: true })).toBeVisible();
    await expect(ownRow.getByText(text.admin, { exact: true })).toBeVisible();
  });
});

// ─── US2-AS4 — the invitation wins over the domain auto-join ──────────────

baseTest.describe('US2-AS4 — a same-domain address with an open invitation is asked, not auto-joined', () => {
  baseTest(
    'registering succeeds, the user is not an associate, exactly one Admin invitation is pending with the original inviter; the control address with no invitation is auto-joined',
    async () => {
      baseTest.skip(true, DEFECT_2);
      baseTest.setTimeout(300_000);
      await seed();
      // Registration must not fail mid-finalize on the colliding domain join.
      invitee4 = await registerUserAtAddress(invitee4Email, `New4${runSuffix}`);
      control = await registerUserAtAddress(controlEmail, `Control${runSuffix}`);

      const associates = await getUserIdsInRole(org!.id, OrganizationRole.ASSOCIATE);
      expect(associates).not.toContain(invitee4.id);

      const pending = (await listInvitations(org!.id, TestUser.GLOBAL_ADMIN)).filter(i => i.actor?.id === invitee4!.id);
      expect(pending).toHaveLength(1);
      expect(pending[0].state).toEqual('INVITED');
      expect(pending[0].roles).toEqual(expect.arrayContaining([OrganizationRole.ADMIN]));
      expect(pending[0].createdBy?.id).toEqual(admin!.id);
      expect(pending[0].message).toEqual(`US2 AS4 ${runSuffix}`);
      if (eligibleLanguage) expect(pending[0].language).toEqual(eligibleLanguage);

      // Control: no invitation, same domain — unchanged behaviour.
      expect(associates).toContain(control.id);
    }
  );
});

// ─── US2-AS6 — what the admin sees while the invitee has not answered ─────

baseTest.describe('US2-AS6 — the email row is gone and the converted invitation is listed under the invitee', () => {
  baseTest(
    'the pending table shows the invitee by name with the offered role and Revoke, and no external row for their address',
    async ({ browser }) => {
      baseTest.skip(true, DEFECT_2);
      baseTest.setTimeout(300_000);
      const ui = await openPersonaPage(browser, adminEmail);
      try {
        const page = ui.page;
        await page.goto(`${baseUrl}/organization/${org!.nameID}/settings/associates`);

        const converted = page.getByRole('row', { name: new RegExp(escapeRegExp(`New4${runSuffix}`)) });
        await expect(converted).toBeVisible({ timeout: 20_000 });
        await expect(converted).toContainText('Associate + Admin');
        await expect(converted.getByRole('button', { name: 'Revoke invitation' })).toBeVisible();
        // A converted invitation is a regular one: there is nothing to resend.
        await expect(converted.getByRole('button', { name: 'Resend invitation email' })).toHaveCount(0);

        await expect(page.getByRole('row').filter({ hasText: 'Invited (external)' })).toHaveCount(0);
        const open = await openEmailAddresses(org!.id, adminEmail);
        expect(open).not.toContain(invitee4Email);
        expect(open).not.toContain(invitee1Email);
        // The converted request is an actor row, not an email row.
        expect((await listOpenEmailInvitations(org!.id, adminEmail)).data?.lookup.roleSet.platformInvitations ?? []).toEqual(
          []
        );
      } finally {
        await ui.close();
      }
    }
  );
});
