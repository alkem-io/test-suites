import { listActors, registerTestUser, sendContactMessage, setSetting, TestUser, UniqueIDGenerator, unwrap, type TestUserAccount } from '@alkemio/tests-lib';
import { type Person } from '../../_support/platform-users';
import { newOrganization, personIn, type Org } from '../../roleset/_support/organizations';
import { inAppRows, mailsTo, setPrefs, settle } from '../notification.helpers';
import { mailsLike, mark, named, rowsAbout, toldByMail, toldInApp, type Mark, type Named } from '../_support/observed';

/**
 * A message to an organisation tells its admins, and the sender gets a confirmation (notifications knowledge NTF-61,
 * NTF-06; legacy user-to-organization.it-spec.ts).
 *
 * Phoenix: `sendContactMessage(actor: <organization>)` → `organization_message` to every admin of the organisation
 * (mail "<sender> sent a message to your organization") and `organization_message_sender` to the sender (mail "You
 * have sent a message to <organization>!"). Both in-app rows name the organisation and the sender.
 *
 * The first case uses the seeded organisation, whose one admin is the platform admin persona. The two cases with
 * three admins use an organisation made by a throwaway creator (its first admin) with two more admins, and a sender
 * of their own each, so a row or a subject cannot belong to another case. An admin's own "may be contacted" consent
 * (`email_contact`, legacy `allowOtherUsersToSendMessages`) is about messages to them as a person: it plays no part
 * in a message to their organisation.
 *
 * Not asserted: an owner of the organisation who is not an admin (NTF-61 names "admin or owner", finding F4; no
 * legacy case names an owner), and an admin who messages their own organisation (finding F5).
 */
const uniqueId = UniqueIDGenerator.getID();
let sender: TestUserAccount;
let orgId = '';
let orgName = '';

beforeAll(async () => {
  sender = await registerTestUser({ prefix: 'u2o', name: { first: 'OrgSender', last: uniqueId } });
  const org = unwrap(await listActors({ types: ['organization'] }, TestUser.GLOBAL_ADMIN), 'organizations').actors.edges[0]
    ?.node as { id: string; about: { displayName: string } } | undefined;
  if (!org) throw new Error('no organization on the stack');
  orgId = org.id;
  orgName = org.about.displayName;
});

describe('Notifications - user to organization messages', () => {
  test("User 'A' sends message to Organization(both admins ORGANIZATION_MESSAGE:true) (3 admins) - 3 messages are sent", async () => {
    const since = Date.now() - 1_000;
    const t0 = new Date(since).toISOString();

    unwrap(await sendContactMessage(orgId, 'Test message', { session: sender.session }), 'contact organization');
    await settle();

    expect(await mailsTo(TestUser.GLOBAL_ADMIN, since, `OrgSender ${uniqueId} sent a message to your organization`)).toHaveLength(1);
    expect(await mailsTo(sender, since, `You have sent a message to ${orgName}!`)).toHaveLength(1);
    expect(await inAppRows(sender, t0, 'organization_message_sender')).toHaveLength(1);
  });

});

describe('Notifications - user to organization messages - an organisation with three admins', () => {
  const TO_ADMINS = 'organization_message';
  const TO_SENDER = 'organization_message_sender';
  type Sent = { sender: Named; since: Mark };

  let org: Org;
  let admins: Person[];

  const send = async (first: string): Promise<Sent> => {
    const from = await named(first);
    const since = mark();
    const res = await sendContactMessage(org.id, 'Test message', from.actor);
    expect(res.error, JSON.stringify(res.error)).toBeUndefined();
    return { sender: from, since };
  };
  const toAdmins = (sent: Sent) => `${sent.sender.displayName} sent a message to your organization`;
  const toSender = () => `You have sent a message to ${org.name}!`;

  /** In-app: one row for each of `told`, none for `notTold`; the sender has the confirmation and not the admins' row. */
  const expectRows = async (sent: Sent, told: Person[], notTold: Person[]) => {
    for (const admin of told) expect(await toldInApp(admin, sent.since, TO_ADMINS, [org.id, sent.sender.id]), admin.email).toHaveLength(1);
    for (const admin of notTold) expect(await rowsAbout(admin, sent.since, TO_ADMINS, org.id, sent.sender.id), admin.email).toEqual([]);
    expect(await toldInApp(sent.sender, sent.since, TO_SENDER, [org.id, sent.sender.id])).toHaveLength(1);
    expect(await rowsAbout(sent.sender, sent.since, TO_ADMINS, org.id)).toEqual([]);
    for (const admin of admins) expect(await rowsAbout(admin, sent.since, TO_SENDER, org.id, sent.sender.id), admin.email).toEqual([]);
  };

  /** By e-mail: one mail for each of `told`, none for `notTold`; the sender has the confirmation only. */
  const expectMails = async (sent: Sent, told: Person[], notTold: Person[]) => {
    for (const admin of told) expect(await toldByMail(admin, sent.since, toAdmins(sent)), admin.email).toHaveLength(1);
    for (const admin of notTold) expect(await mailsLike(admin, sent.since, toAdmins(sent)), admin.email).toEqual([]);
    expect(await toldByMail(sent.sender, sent.since, toSender())).toHaveLength(1);
    expect(await mailsLike(sent.sender, sent.since, toAdmins(sent))).toEqual([]);
  };

  beforeAll(async () => {
    org = await newOrganization();
    admins = [org.admin, await personIn(org, 'ntf-u2o-admin2', ['associate', 'admin']), await personIn(org, 'ntf-u2o-admin3', ['associate', 'admin'])];
  });

  describe('one admin has the row switched off', () => {
    let sent: Sent;
    beforeAll(async () => {
      await setPrefs(admins[2], { [TO_ADMINS]: { email: false, inapp: false, push: false } });
      sent = await send('Sender');
    });

    afterAll(async () => {
      await setPrefs(admins[2], { [TO_ADMINS]: { email: true, inapp: true, push: true } });
    });

    // The two admins whose row is on prove the message was delivered before the third one's silence is read (NTF-06).
    test("User 'A' sends message to Organization (3 admins, one admin has ORGANIZATION_MESSAGE:false) - 2 messages are sent", async () => {
      await expectRows(sent, admins.slice(0, 2), [admins[2]]);
    });

    test('one admin has ORGANIZATION_MESSAGE:false — the two other admins are e-mailed, the sender gets the confirmation', async () => {
      await expectMails(sent, admins.slice(0, 2), [admins[2]]);
    });
  });

  describe('one admin does not accept messages to themselves', () => {
    let sent: Sent;
    beforeAll(async () => {
      // Two admins accept contact as a person, the third explicitly does not; all three have the organisation row on.
      for (const [i, admin] of admins.entries()) unwrap(await setSetting(admin.id, 'core', 'email_contact', i < 2, admin.actor), 'email_contact');
      sent = await send('Othersender');
    });

    test("User 'A' sends message to Organization (3 admins, one admin has ORGANIZATION_MESSAGE:true and COMMUNICATION_MESSAGE:false) - 3 messages are sent", async () => {
      await expectRows(sent, admins, []);
    });

    test('one admin has COMMUNICATION_MESSAGE:false — all three admins are e-mailed, the sender gets the confirmation', async () => {
      await expectMails(sent, admins, []);
    });
  });
});
