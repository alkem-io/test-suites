// spec: client-web/src/functional-e2e/space-join-invite/space-join-invite-test-plan.md
// W2 journey 2 (docs/qa/server-rebuild/plan.md § W2): invite an existing user
// to a Space → accept in the UI → open it.

import { test, expect } from '@playwright/test';
import { readRequests, TestUser, TestUserManager, UniqueIDGenerator } from '@alkemio/tests-lib';
import { must } from '../helpers/lib-actor.helper';
import {
  aboutDialog,
  baseUrl,
  calloutHeading,
  contentFeed,
  expectMutationAnswered,
  openPersonaPage,
  spaceTitle,
  teardownScenario,
  userIdsInRole,
  type PersonaPage,
} from '../helpers/space-access.helper';
import { applyFlowSettled, expectNoApplyControl } from '../applications/applications.helpers';
import { deleteFixtureUser, registerFixtureUser } from '../contributors-callout/cards-fixture';
import {
  decodeMailBody,
  MAIL_DELIVERY_TIMEOUT_MS,
  mailsTo,
  settledMailsTo,
} from '../organization-email-invitations/organization-email-invitations.helpers';
import { CommunityMembershipPolicy, SpacePrivacyMode, TestScenarioFactory, type OrganizationWithSpaceModel } from '../helpers/scenario.helper';

/**
 * A PRIVATE Space whose membership policy is INVITATIONS — no Join, no Apply —
 * so an invitation is the only way in, and the member-only callout proves the
 * acceptance landed.
 *
 *   admin     `space.admin`               — invites from Community settings
 *   invitee   disposable, registered here — receives, accepts, opens the Space
 *   bystander disposable, registered here — not invited (negative control)
 *
 * Both are fresh identities, so their mailboxes hold only this run's mail and
 * their notification settings are the platform defaults. The bystander is NOT
 * a harness persona on purpose: the server-api notification specs leave the
 * personas with email channels off (on test-alkem.io `non.space` has
 * "invitation received" email off), and a bystander the notifications service
 * would never mail makes "no mail to the bystander" true whatever the server
 * does. Mail is read by recipient and by this Space's run-unique subject; the
 * inbox is never pruned.
 */
const uid = UniqueIDGenerator.getID();
const scenarioName = `w2-inv-${uid}`;
const inviteeName = `W2 Invitee ${uid}`;
const bystanderName = `W2 Bystander ${uid}`;

let scenario: OrganizationWithSpaceModel | undefined;
let invitee: { id: string; email: string } | undefined;
let bystanderUser: { id: string; email: string } | undefined;
let admin: PersonaPage | undefined;
let inviteePage: PersonaPage | undefined;
let bystander: PersonaPage | undefined;

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ browser }) => {
  scenario = await TestScenarioFactory.createBaseScenario({
    name: scenarioName,
    space: {
      collaboration: { addPostCallout: true },
      community: { admins: [TestUser.SPACE_ADMIN], members: [TestUser.SPACE_ADMIN] },
      settings: {
        privacy: { mode: SpacePrivacyMode.Private },
        membership: { policy: CommunityMembershipPolicy.Invitations },
      },
    },
  });
  invitee = await registerFixtureUser(inviteeName);
  bystanderUser = await registerFixtureUser(bystanderName);
  admin = await openPersonaPage(browser, TestUserManager.users.spaceAdmin.email);
  bystander = await openPersonaPage(browser, bystanderUser.email);
});

// File level, so it also runs when a failure retires the worker mid-file.
test.afterAll(async () => {
  await admin?.close();
  await inviteePage?.close();
  await bystander?.close();
  try {
    await teardownScenario(scenario);
  } finally {
    scenario = undefined;
    const users = [invitee, bystanderUser].filter((u): u is { id: string; email: string } => !!u);
    invitee = undefined;
    bystanderUser = undefined;
    // Every disposable user is attempted, then any failure fails the hook.
    const failures: string[] = [];
    for (const user of users) {
      await deleteFixtureUser(user.id).catch((e: Error) => failures.push(`${user.id}: ${e.message}`));
    }
    if (failures.length > 0) throw new Error(`disposable users left behind: ${failures.join('; ')}`);
  }
});

const space = () => scenario!.space;
const spaceName = () => space().about.profile.displayName;
const calloutName = () => space().collaboration.calloutPostDisplayName;
/** The notifications template's subject for a Space invitation. */
const invitationSubject = () => `Invitation to join ${spaceName()}`;
const invitationsDialogUrl = () => `${baseUrl}/home?dialog=invitations`;
/** The space's membership requests (invitations and applications), read by its admin. */
const spaceRequests = async () =>
  must(await readRequests({ resource: space().id }, TestUser.SPACE_ADMIN), 'requests').requests.edges.map(e => e.node);
/** This Space's invitation mails to `address`, once the address's mail has stopped changing. */
const settledInvitationMails = async (address: string) =>
  (await settledMailsTo(address)).filter(m => m.subject === invitationSubject());

test.describe('W2 journey 2 — invite an existing user, accept in the UI, open the Space', () => {
  test('I2-1 the admin invites the user by name from Community settings; the pending list and the server both hold the invitation', async () => {
    const page = admin!.page;
    await page.goto(`${baseUrl}/${space().nameId}/settings/community`);
    await page.getByRole('button', { name: 'Invite', exact: true }).click();

    const dialog = page.getByRole('dialog', { name: `Invite others to join "${spaceName()}"` });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('textbox', { name: 'Search for users by name or email' }).fill(inviteeName);
    // The result's accessible name carries the avatar initials before the name; match the name text itself.
    await dialog.getByText(inviteeName, { exact: true }).click();

    const sent = expectMutationAnswered(page, 'inviteForEntryRoleOnRoleSet');
    await dialog.getByRole('button', { name: 'Send', exact: true }).click();
    await sent();
    const result = dialog.getByRole('listitem').filter({ hasText: inviteeName });
    await expect(result).toContainText('Invitation sent');
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(dialog).toBeHidden();

    // The admin's pending list — a row for the invitee, in state Invited.
    const row = page.getByRole('row').filter({ hasText: inviteeName });
    await expect(row).toContainText('Invited');
    // CLIENT GAP: the Revoke action is shown only when the invitation's events include the client's cancel event
    // name, which does not match Phoenix's lowercase `cancel` (same casing mismatch as Approve/Reject).

    const invitations = await spaceRequests();
    expect(invitations.filter(i => i.actor?.id === invitee!.id).map(i => i.state)).toEqual(['INVITED']);
    expect(invitations.some(i => i.actor?.id === bystanderUser!.id)).toBe(false);
  });

  // PHOENIX DEFECT (reproduced 2026-12-07, phoenix 78226a9): inviting an existing user to a RESTRICTED (private)
  // Space sends no invitation mail. Isolated over the API with fresh users whose `invitation_received.email` is on:
  // `invite(space, { actors: [user], roles: ['member'] })` as the Space admin answers SENT each time; on a PUBLIC
  // Space "Invitation to join <space>" reaches the invitee within 5 s, on the same Space set to RESTRICTED none
  // arrives in 20 s (membership policy `applications` or `invitations` makes no difference). This scenario's Space
  // is private, so the mail never comes; the in-app invitation works (I2-3).
  test.skip('I2-2 exactly one invitation mail reaches the invitee, pointing at the invitations dialog; the bystander gets none (PHOENIX DEFECT: no invitation mail for a private Space)', async () => {
    // The invitee's box also holds its sign-up mails, so wait for THIS
    // subject to arrive, then for the box to settle, then count.
    await expect
      .poll(
        async () => (await mailsTo(invitee!.email)).filter(m => m.subject === invitationSubject()).length,
        { timeout: MAIL_DELIVERY_TIMEOUT_MS, message: `"${invitationSubject()}" never reached the invitee` }
      )
      .toBeGreaterThan(0);
    const mails = await settledInvitationMails(invitee!.email);
    expect(mails, `mails "${invitationSubject()}" to the invitee`).toHaveLength(1);
    expect(decodeMailBody(mails[0].body)).toContain(`href="${invitationsDialogUrl()}"`);

    // Negative, after the positive above has arrived: nothing with this
    // Space's subject reached the persona who was not invited. It can only go
    // red if the bystander would be mailed an invitation at all, so its
    // "invitation received" email channel must be on (a fresh identity's
    // default) — otherwise this zero would hold whatever the server did.
    expect(await settledInvitationMails(bystanderUser!.email)).toHaveLength(0);
  });

  test('I2-3 the invitee sees the invitation, accepts it, becomes a MEMBER and opens the Space with its member-only callout', async ({ browser }) => {
    inviteePage = await openPersonaPage(browser, invitee!.email);
    const page = inviteePage.page;

    // Before accepting, the Space is closed to the invitee: About only, with
    // the pending invitation as its action.
    await page.goto(`${baseUrl}/${space().nameId}`);
    const about = aboutDialog(page, spaceName());
    // CLIENT GAP: the phoenix client's About dialog offers no "Accept invitation" action for a pending invitation
    // (Phoenix holds it as INVITED); the walk accepts it from the Invitations dialog below.
    await expect(about).toBeVisible();
    await expect(contentFeed(page)).toHaveCount(0);

    await page.goto(invitationsDialogUrl());
    const list = page.getByRole('dialog', { name: 'Pending Memberships' });
    // The card's name is avatar initial + Space + inviter + message; the Space name is run-unique.
    const card = list.getByRole('button', { name: new RegExp(spaceName()) });
    await expect(card).toBeVisible();
    await card.click();

    const detail = page.getByRole('dialog', { name: `My Pending Membership: ${spaceName()}` });
    await expect(detail).toContainText(`space admin invited you to ${spaceName()}`);
    const accepted = expectMutationAnswered(page, 'eventOnInvitation');
    await detail.getByRole('button', { name: `Accept invitation to ${spaceName()}`, exact: true }).click();
    await accepted();

    await expect.poll(() => userIdsInRole(space().community.roleSetId)).toContain(invitee!.id);
    expect((await spaceRequests()).find(i => i.actor?.id === invitee!.id)?.state).toBe('ACCEPTED');

    await page.goto(`${baseUrl}/${space().nameId}`);
    await expect(spaceTitle(page, spaceName())).toBeVisible();
    await expect(calloutHeading(page, calloutName())).toBeVisible();
  });

  test('I2-4 the persona who was not invited is not a member and cannot join or read the Space', async () => {
    // Positive control: the accepted invitee sees the callout on a fresh load.
    await inviteePage!.page.reload();
    await expect(calloutHeading(inviteePage!.page, calloutName())).toBeVisible();

    const page = bystander!.page;
    const flow = applyFlowSettled(page);
    try {
      await page.goto(`${baseUrl}/${space().nameId}`);
      const about = aboutDialog(page, spaceName());
      await expect(about.getByRole('heading', { name: spaceName(), level: 2 })).toBeVisible();
      // Read only once the membership action has resolved for this viewer.
      await flow.settled();
      // Invitation-only: none of the membership actions is offered to this viewer.
      await expectNoApplyControl(about);
    } finally {
      flow.dispose();
    }
    await expect(contentFeed(page)).toHaveCount(0);
    expect(await userIdsInRole(space().community.roleSetId)).not.toContain(bystanderUser!.id);
  });
});
