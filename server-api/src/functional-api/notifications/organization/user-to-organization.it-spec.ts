import { listActors, registerTestUser, sendContactMessage, TestUser, UniqueIDGenerator, unwrap, type TestUserAccount } from '@alkemio/tests-lib';
import { inAppRows, mailsTo, settle } from '../notification.helpers';

/**
 * User-to-organization contact messages: `sendContactMessage(actor: <organization>)` → `organization_message` to every
 * admin of the organization (mail "<sender> sent a message to your organization") and `organization_message_sender`
 * to the sender (mail "You have sent a message to <organization>!").
 *
 * Phoenix limits: no organization can be created (lib actors.ts) and the one seeded organization, Eco1 Host, has a
 * single admin (GLOBAL_ADMIN) who cannot be joined by others — an invitation to it answers NOT_ALLOWED and setRoles is
 * FORBIDDEN (2026-12-03). So the rule is proved with that one admin and a throwaway sender; the cases that mute one
 * of several admins cannot be built (and muting GLOBAL_ADMIN would change a shared persona).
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

  // COULD NOT MAKE WORK: needs a second and third organization admin to mute one of them (see header).
  test.skip("User 'A' sends message to Organization (3 admins, one admin has ORGANIZATION_MESSAGE:false) - 2 messages are sent", () => {});

  // COULD NOT MAKE WORK: as above.
  test.skip("User 'A' sends message to Organization (3 admins, one admin has ORGANIZATION_MESSAGE:true and COMMUNICATION_MESSAGE:false) - 3 messages are sent", () => {});
});
