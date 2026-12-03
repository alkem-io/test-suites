import {
  addToSpaceByInvitation,
  addToSubspace,
  readMembers,
  registerTestUser,
  SpaceRole,
  TestScenarioFactory,
  TestUser,
  TestUserManager,
  UniqueIDGenerator,
  unwrap,
  type ScenarioSpace,
  type TestUserAccount,
} from '@alkemio/tests-lib';
import { sendMessage, updatesRoomOf } from '@functional-api/communications/communication.params';
import { inAppRows, mailsTo, setPrefs, settle } from '../../notification.helpers';

/**
 * Community updates notify the community: `space_communication_updates` goes to every member, admin and lead of the
 * space whose UPDATES room got the message, except its author (core notification_chat.go "updates" audience) — mail
 * "<space> - New update, have a look!" plus an in-app row naming the space.
 *
 * UNSIGNED DEVIATION (no FC row; product decision needed): legacy also mailed GLOBAL_ADMIN as a platform admin ("GA(1)"); Phoenix tells only the space's own
 * community, so the expected recipients are read from the space's members (`readMembers`) minus the author.
 */
const uniqueId = UniqueIDGenerator.getID();
const name = `notifications-updates-${uniqueId}`;
const PERSONAS = [
  TestUser.GLOBAL_ADMIN,
  TestUser.SPACE_ADMIN,
  TestUser.SPACE_MEMBER,
  TestUser.SUBSPACE_ADMIN,
  TestUser.SUBSPACE_MEMBER,
  TestUser.SUBSUBSPACE_ADMIN,
  TestUser.SUBSUBSPACE_MEMBER,
  TestUser.NON_SPACE_MEMBER,
];
let l0: ScenarioSpace;
let l1: ScenarioSpace;
let l2: ScenarioSpace;
let muted: TestUserAccount;

beforeAll(async () => {
  l0 = (
    await TestScenarioFactory.createBaseScenario({
      name,
      space: {
        community: {
          admins: [TestUser.SPACE_ADMIN],
          members: [
            TestUser.SPACE_MEMBER,
            TestUser.SPACE_ADMIN,
            TestUser.SUBSPACE_MEMBER,
            TestUser.SUBSPACE_ADMIN,
            TestUser.SUBSUBSPACE_MEMBER,
            TestUser.SUBSUBSPACE_ADMIN,
          ],
        },
        subspace: {
          community: {
            admins: [TestUser.SUBSPACE_ADMIN],
            members: [TestUser.SUBSPACE_MEMBER, TestUser.SUBSPACE_ADMIN, TestUser.SUBSUBSPACE_MEMBER, TestUser.SUBSUBSPACE_ADMIN],
          },
          subspace: {
            community: { admins: [TestUser.SUBSUBSPACE_ADMIN], members: [TestUser.SUBSUBSPACE_MEMBER, TestUser.SUBSUBSPACE_ADMIN] },
          },
        },
      },
    })
  ).space!;
  l1 = l0.subspace!;
  l2 = l1.subspace!;
  // A throwaway member of every level whose updates channels are all off (personas are never muted).
  muted = await registerTestUser({ prefix: 'updates-muted' });
  await addToSpaceByInvitation(l0.id, { id: muted.id, actor: { session: muted.session } }, [SpaceRole.MEMBER], TestUser.GLOBAL_ADMIN);
  await addToSubspace(l1.id, muted.id, [], TestUser.GLOBAL_ADMIN);
  await addToSubspace(l2.id, muted.id, [], TestUser.GLOBAL_ADMIN);
  await setPrefs(muted, { space_communication_updates: { email: false, inapp: false, push: false } });
});

const memberIds = async (space: ScenarioSpace) =>
  unwrap(await readMembers(space.id, TestUser.GLOBAL_ADMIN), 'members').members.edges.map(e => e.node.actor.id);

/** Posts an update on `space` as `author`, then checks every persona: one mail iff a member and not the author. */
const expectUpdateNotified = async (space: ScenarioSpace, level: string, author: TestUser) => {
  const since = Date.now() - 1_000;
  const t0 = new Date(since).toISOString();
  const room = await updatesRoomOf(space, `${name} ${level}`);
  await sendMessage(author, room, `update ${uniqueId}`);
  await settle();

  const members = await memberIds(space);
  const subject = `${name} ${level} - New update, have a look!`;
  let notified = 0;
  for (const persona of PERSONAS) {
    const expected = persona !== author && members.includes(await TestUserManager.id(persona)) ? 1 : 0;
    notified += expected;
    expect(await mailsTo(persona, since, subject), `${persona} mails`).toHaveLength(expected);
  }
  expect(notified, 'at least one community member is told').toBeGreaterThan(0);
  return { since, t0, subject };
};

describe('Notifications - updates', () => {
  test('GA create space update - GA(1), HA (1), HM(6) get notifications', async () => {
    const { t0 } = await expectUpdateNotified(l0, 'L0', TestUser.GLOBAL_ADMIN);
    const rows = await inAppRows(TestUser.SPACE_MEMBER, t0, 'space_communication_updates');
    expect(rows.filter(r => r.payload?.refs?.spaces?.includes(l0.id))).toHaveLength(1);
  });

  test('HA create space update - GA(1), HA (1), HM(6) get notifications', async () => {
    await expectUpdateNotified(l0, 'L0', TestUser.SPACE_ADMIN);
  });

  test('CA create subspace update - GA(1), HA (1), CA(1), CM(3),  get notifications', async () => {
    await expectUpdateNotified(l1, 'L1', TestUser.SUBSPACE_ADMIN);
  });

  test('OA create subsubspace update - GA(1), HA(1), CA(1), OA(1), OM(1), get notifications', async () => {
    await expectUpdateNotified(l2, 'L2', TestUser.SUBSUBSPACE_ADMIN);
  });

  test('OA create subsubspace update - 0 notifications - all roles with notifications disabled', async () => {
    const t0 = new Date(Date.now() - 1_000).toISOString();
    const { since, subject } = await expectUpdateNotified(l2, 'L2', TestUser.SUBSUBSPACE_ADMIN);

    expect(await mailsTo(muted, since, subject)).toEqual([]);
    expect(await inAppRows(muted, t0, 'space_communication_updates')).toEqual([]);
  });
});
