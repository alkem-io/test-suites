// spec: client-web/src/functional-e2e/contact-leads/contact-leads-test-plan.md
// W2 journey 10 (docs/qa/server-rebuild/plan.md § W2; audit row F3): a member uses "Contact Leads" on a Space. Since
// client-web's CRD sidebar the message goes to each lead as a private 1:1 chat, so the oracle is each lead's own
// conversation read-back plus the direct-message digest mail; a member who is not a lead gets neither.
//
// The whole walk is `@local-stack`: the chat runs on Matrix, which fails on the shared test cluster for environmental
// reasons, and the digest mail waits on the direct-message email debounce (server-go, platform config: quiet 300 s, max
// 1800 s, db/schema.sql:5841).
//
// Ported to server-go (test-suites#799; triaged in, not an organisation case): the blocker has cleared, the client's
// `ContactLeadsDialogConnector.tsx:48` now sends through `matrix.sendEvent`. Leads are set by invitation (the invitation
// carries `lead`), conversations are read through the lib's Matrix client, and the direct-message email opt-in is the
// `user_conversation_message_direct` purpose of `notificationPrefs`. The pre-port file is in git history
// (git show d0a79b7:client-web/src/functional-e2e/contact-leads/us3-contact-space-leads.spec.ts).

import { test, expect } from '@playwright/test';
import {
  addToSpaceByInvitation,
  listMails,
  matrixClient,
  matrixUserId,
  readMembers,
  readUserSettings,
  setRoles,
  SpaceRole,
  TestUser,
  TestUserManager,
  uuidOf,
  delay,
} from '@alkemio/tests-lib';
import { disposableActor } from '../contributors-crud/contributors-crud.helpers';
import { must } from '../helpers/lib-actor.helper';
import { writeNotificationPrefs } from '../helpers/notification-settings.helper';
import { spaceTitle, teardownScenario } from '../helpers/space-access.helper';
import { TestScenarioFactory, type OrganizationWithSpaceModel } from '../helpers/scenario.helper';
import { digestWindow } from '../messaging-notifications/messaging.helpers';
import {
  awaitMailSince,
  contactLeadsButton,
  contactLeadsDialog,
  contactLeadsRecipients,
  deleteDisposableUser,
  directDigestSubject,
  mailsSince,
  markMailboxOf,
  openCommunityTab,
  openPersonaPage,
  registerDisposableUser,
  runCleanup,
  uid,
  type DisposableUser,
  type MailboxMark,
  type PersonaPage,
} from './contact-leads.helpers';

/**
 *   sender   disposable — a member; sends from the Space sidebar
 *   leadA/B  disposable — members holding LEAD; the Space's only user leads
 *   member   disposable — a member, NOT a lead (negative control)
 *
 * Direct-message email is off by default; leadA, leadB AND member opt in through the lib on their own disposable
 * accounts, so the member's "no mail" would go red if the server messaged it.
 */
const id = uid();
const text = `W2 J10 hello leads ${id}`;
const directEmail = digestWindow('email', 'direct');
const DIRECT_PURPOSE = 'user_conversation_message_direct';

let scenario: OrganizationWithSpaceModel | undefined;
let sender: DisposableUser | undefined;
let leadA: DisposableUser | undefined;
let leadB: DisposableUser | undefined;
let member: DisposableUser | undefined;
let senderPage: PersonaPage | undefined;
/** The leads' and the member's mailboxes, marked right before C3-1's send. */
let marks: Record<'leadA' | 'leadB' | 'member', MailboxMark> | undefined;

/**
 * The 1:1 conversations `user` holds with `counterpart`, read through the native Matrix API core serves (one sync as that
 * user, then each joined room's members and messages). A failed read throws, so an error can never read as "none".
 */
const conversationsWith = async (user: DisposableUser, counterpart: string) => {
  const client = matrixClient(disposableActor(user));
  const counterpartMatrixId = await matrixUserId(counterpart);
  const found: { memberIds: string[]; messages: string[] }[] = [];
  for (const roomId of await client.joinedRooms()) {
    const memberIds = (await client.members(roomId)).chunk
      .filter(e => e.type === 'm.room.member' && e.content?.membership === 'join')
      .map(e => e.state_key ?? '');
    if (!memberIds.includes(counterpartMatrixId)) continue;
    found.push({
      memberIds: memberIds.map(uuidOf),
      messages: (await client.textMessages(roomId)).map(m => m.body),
    });
  }
  return found;
};

test.describe.configure({ mode: 'serial' });

test.describe('W2 journey 10 — contact the leads of a Space', { tag: '@local-stack' }, () => {
  test.beforeAll(async ({ browser }) => {
    test.setTimeout(240_000);
    await TestUserManager.ensure();
    scenario = await TestScenarioFactory.createBaseScenario({
      name: `w2-leads-${id}`,
      space: { collaboration: { addTutorialCallouts: false } },
    });
    expect(scenario.scenarioSetupSucceeded, 'Space scenario set up').toBe(true);
    sender = await registerDisposableUser(`j10u${id}`);
    leadA = await registerDisposableUser(`j10l${id}`);
    leadB = await registerDisposableUser(`j10n${id}`);
    member = await registerDisposableUser(`j10v${id}`);
    const spaceId = scenario.space.id;
    // A top-level Space admits a user only by invitation; the Lead role is then set on a member.
    for (const user of [sender, member, leadA, leadB]) {
      await addToSpaceByInvitation(spaceId, { id: user.id, actor: disposableActor(user) }, [SpaceRole.MEMBER], TestUser.GLOBAL_ADMIN);
    }
    // The creating platform admin is a Lead of its own Space and a Space allows two user leads: free that place first, so
    // the recipients are exactly the two run-owned leads.
    const holders = must(await readMembers(spaceId, TestUser.GLOBAL_ADMIN, { actorType: 'user' }), 'members').members.edges;
    for (const holder of holders) {
      if (holder.node.roles.includes(SpaceRole.LEAD)) {
        must(
          await setRoles(spaceId, holder.node.actor.id, holder.node.roles.filter(r => r !== SpaceRole.LEAD), TestUser.GLOBAL_ADMIN),
          `drop LEAD of ${holder.node.actor.id}`
        );
      }
    }
    for (const lead of [leadA, leadB]) {
      must(await setRoles(spaceId, lead.id, [SpaceRole.MEMBER, SpaceRole.LEAD], TestUser.GLOBAL_ADMIN), `LEAD ${lead.displayName}`);
    }
    const leads = must(await readMembers(spaceId, TestUser.GLOBAL_ADMIN, { role: SpaceRole.LEAD, actorType: 'user' }), 'leads').members.edges;
    expect(leads.map(e => e.node.actor.id).sort()).toEqual([leadA.id, leadB.id].sort());
    for (const user of [leadA, leadB, member]) {
      await writeNotificationPrefs(user.id, { [DIRECT_PURPOSE]: { email: true } });
    }
    senderPage = await openPersonaPage(browser, sender.email);
  });

  test.afterAll(async () => {
    await senderPage?.close();
    await runCleanup([
      ['Space', () => teardownScenario(scenario)],
      ['sender', () => deleteDisposableUser(sender)],
      ['lead A', () => deleteDisposableUser(leadA)],
      ['lead B', () => deleteDisposableUser(leadB)],
      ['member', () => deleteDisposableUser(member)],
    ]);
  });

  const subject = () => directDigestSubject(sender!.displayName);

  test('C3-1 the member sends from "Contact Leads"; each lead holds exactly one 1:1 conversation with the sender carrying the text, the non-lead member none', async () => {
    test.setTimeout(180_000);
    const page = senderPage!.page;
    const spaceName = scenario!.space.about.profile.displayName;
    await openCommunityTab(page, scenario!.space.nameId);
    await expect(spaceTitle(page, spaceName)).toBeVisible();
    await contactLeadsButton(page).click();

    const dialog = contactLeadsDialog(page);
    await expect(dialog).toBeVisible();
    // Exactly the two leads; their order is the server's, not a contract.
    await expect(contactLeadsRecipients(dialog)).toHaveCount(2);
    expect(// A chip is the avatar's initial, then the name: the name is its last line.
    (await contactLeadsRecipients(dialog).allInnerTexts()).map(t => t.trim().split('\n').pop()!.trim()).sort()).toEqual(
      [leadA!.displayName, leadB!.displayName].sort()
    );
    await dialog.getByRole('textbox', { name: 'Message', exact: true }).fill(text);
    marks = {
      leadA: await markMailboxOf(leadA!.email),
      leadB: await markMailboxOf(leadB!.email),
      member: await markMailboxOf(member!.email),
    };
    // The dialog sends through the Matrix client: one PUT .../send/m.room.message per lead's room.
    const sent = page.waitForResponse(
      r => r.request().method() === 'PUT' && r.url().includes('/_matrix/client/') && r.url().includes('/send/'),
      { timeout: 60_000 }
    );
    await dialog.getByRole('button', { name: 'Send', exact: true }).click();
    expect((await sent).ok(), 'the Matrix send was accepted').toBe(true);

    const confirmation = page.getByRole('dialog', { name: 'Message sent', exact: true });
    await expect(confirmation.getByText('Your message has been sent as a private chat.', { exact: true })).toBeVisible();
    await expect(confirmation.getByText('Not reached', { exact: true })).toHaveCount(0);

    for (const lead of [leadA!, leadB!]) {
      const conversations = await expect
        .poll(async () => (await conversationsWith(lead, sender!.id)).length, { timeout: 30_000 })
        .toBe(1)
        .then(() => conversationsWith(lead, sender!.id));
      expect(conversations, `${lead.displayName}'s conversations with the sender`).toHaveLength(1);
      expect([...conversations[0].memberIds].sort(), 'a 1:1, not a group').toEqual([lead.id, sender!.id].sort());
      expect(conversations[0].messages).toEqual([text]);
    }
    expect(await conversationsWith(member!, sender!.id), 'the non-lead member').toHaveLength(0);
  });

  test('C3-2 each lead gets exactly one direct-message digest mail naming the sender; the non-lead member gets none', async () => {
    test.setTimeout(directEmail.maxDelayGraceMs + directEmail.quietGraceMs + 300_000);
    for (const user of [leadA!, leadB!, member!]) {
      // Opt-in held: the member's negative is falsifiable.
      const prefs = must(await readUserSettings(user.id, TestUser.GLOBAL_ADMIN), 'readUserSettings').user?.notificationPrefs as Record<string, { email?: boolean }> | undefined;
      expect(prefs?.[DIRECT_PURPOSE]?.email, `${user.displayName} direct-message email`).toBe(true);
    }
    const m = marks!;
    await awaitMailSince(m.leadA, subject(), 'lead A', directEmail.quietGraceMs);
    await awaitMailSince(m.leadB, subject(), 'lead B', directEmail.quietGraceMs);
    // eslint-disable-next-line no-restricted-syntax -- negative settle window at the email:direct MAX-DELAY bound (digestWindow constant)
    await delay(directEmail.maxDelayGraceMs);
    expect(await mailsSince(m.leadA, subject()), 'digests to lead A').toHaveLength(1);
    expect(await mailsSince(m.leadB, subject()), 'digests to lead B').toHaveLength(1);
    expect(
      (await listMails({ to: m.member.email, since: m.member.since }, 250)).filter(mail =>
        (mail.subject ?? '').startsWith(sender!.displayName)
      ),
      'mail about the sender to the non-lead member'
    ).toHaveLength(0);
  });
});
