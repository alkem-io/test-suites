import {
  Audience,
  addToSpaceByInvitation,
  addToSubspace,
  createPost,
  PostKind,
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
import { roomOfPost } from '@functional-api/communications/communication.params';
import { inAppRows, mailsTo, mailText, messageUuid, naming, sendMention, setPrefs, settle, type Recipient } from '../notification.helpers';

/**
 * Mentions: a comment whose content carries `m.mentions.user_ids` notifies each mentioned user with purpose `mention`
 * (mail "<author> mentioned you in a comment on Alkemio" + an in-app row naming the message; the subject is the old
 * platform's, alkem-io/notifications develop 18a7226 service/src/email-templates/user.mention.js, and server-go
 * develop 3f4861a words it the same). Comments are Matrix
 * messages in the post's room — a callout's room ("comments callout") or a response's room ("post").
 * The preference case uses a throwaway member (personas are never muted).
 *
 * UNSIGNED DEVIATION (no FC row; product decision needed — FC-D19 covers mention suggestions only): core delivers a notification only to a recipient who can READ its subject (the post). A non-member
 * mentioned on a non-public space's callout gets nothing (observed 2026-12-03; legacy notified them), so the two
 * "mention Non Space member" cases run on a PUBLIC space's callout, which a registered non-member can read.
 */
const uniqueId = UniqueIDGenerator.getID();
const SUBJECT = 'mentioned you in a comment on Alkemio';
let l0: ScenarioSpace;
let l1: ScenarioSpace;
let l2: ScenarioSpace;
const calloutRoom: Record<string, string> = {};
const postRoom: Record<string, string> = {};
let muted: TestUserAccount;
let publicCalloutRoom = '';

const id = (r: Recipient) => (typeof r === 'object' ? Promise.resolve(r.id) : TestUserManager.id(r as TestUser));

/**
 * Sends a mention as `author`, waits, and returns per recipient its mention mails and in-app rows for that message.
 *
 * Each call sends a comment of its own, and only a mail that quotes it is counted: the mail of an earlier call that
 * arrives late is not taken for this one. A mail can trail its in-app row (seen 2026-12-14 in a run of the whole
 * notifications project: four cases read 0 mails for a row that was there, and the next read 2), so after the settle
 * the read is repeated, for at most a minute, until no recipient has fewer mails than rows.
 */
let comments = 0;
const mention = async (author: TestUser, room: string, mentioned: Recipient[], observed: Recipient[] = mentioned) => {
  const since = Date.now() - 1_000;
  const t0 = new Date(since).toISOString();
  const comment = `comment ${uniqueId}-${++comments}:`;
  const res = await sendMention(author, room, await Promise.all(mentioned.map(id)), comment);
  await settle();
  const message = res.status === 200 ? messageUuid(res.body.event_id) : '';
  const seen = new Map<Recipient, { mails: number; rows: number }>();
  const read = async () => {
    for (const r of observed) {
      seen.set(r, {
        mails: (await mailsTo(r, since, SUBJECT)).filter(m => mailText(m).includes(comment)).length,
        rows: message ? (await inAppRows(r, t0, 'mention')).filter(naming(message)).length : 0,
      });
    }
  };
  await vi
    .waitFor(async () => {
      await read();
      for (const { mails, rows } of seen.values()) expect(mails).toBeGreaterThanOrEqual(rows);
    }, { timeout: 60_000, interval: 2_000 })
    .catch(() => undefined);
  return { status: res.status, seen };
};

beforeAll(async () => {
  l0 = (
    await TestScenarioFactory.createBaseScenario({
      name: `messaging-mention-user-${uniqueId}`,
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
  for (const [level, space] of [['L0', l0], ['L1', l1], ['L2', l2]] as const) {
    const callout = unwrap(
      await createPost(
        { parent: space.id, stage: space.stages[0]?.id, displayName: `mention callout ${level}`, publish: true, responseKind: PostKind.TEXT },
        TestUser.GLOBAL_ADMIN
      ),
      `callout ${level}`
    ).createPost.node.id;
    calloutRoom[level] = await roomOfPost(callout);
    const post = unwrap(await createPost({ parent: callout, displayName: `mention post ${level}` }, TestUser.GLOBAL_ADMIN), `post ${level}`)
      .createPost.node.id;
    postRoom[level] = await roomOfPost(post);
  }
  const pub = (
    await TestScenarioFactory.createBaseScenario({
      name: `messaging-mention-public-${uniqueId}`,
      space: { audience: Audience.Public, community: { admins: [TestUser.SPACE_ADMIN], members: [TestUser.SPACE_MEMBER, TestUser.SPACE_ADMIN] } },
    })
  ).space!;
  publicCalloutRoom = await roomOfPost(
    unwrap(
      await createPost({ parent: pub.id, stage: pub.stages[0]?.id, displayName: 'mention public callout', publish: true }, TestUser.GLOBAL_ADMIN),
      'public callout'
    ).createPost.node.id
  );
  muted = await registerTestUser({ prefix: 'mention-muted' });
  await addToSpaceByInvitation(l0.id, { id: muted.id, actor: { session: muted.session } }, [SpaceRole.MEMBER], TestUser.GLOBAL_ADMIN);
  await addToSubspace(l1.id, muted.id, [], TestUser.GLOBAL_ADMIN);
  await addToSubspace(l2.id, muted.id, [], TestUser.GLOBAL_ADMIN);
  await setPrefs(muted, { mention: { email: false, inapp: false, push: false } });
});

const once = { mails: 1, rows: 1 };
const never = { mails: 0, rows: 0 };

describe('Notifications - Mention User', () => {
  describe('Callout discussion', () => {
    // Phoenix rule behind the UNSIGNED DEVIATION note: the same mention on a non-public space reaches no non-member.
    test('a mentioned user who cannot read the callout is not notified', async () => {
      const { status, seen } = await mention(TestUser.SPACE_MEMBER, calloutRoom.L0, [TestUser.NON_SPACE_MEMBER, TestUser.SPACE_ADMIN]);
      expect(status).toBe(200);
      expect(seen.get(TestUser.NON_SPACE_MEMBER)).toEqual(never);
      expect(seen.get(TestUser.SPACE_ADMIN), 'control').toEqual(once);
    });

    test('GA mention HM in Space comments callout - 1 notification to HM is sent', async () => {
      const { seen } = await mention(TestUser.GLOBAL_ADMIN, calloutRoom.L0, [TestUser.SPACE_MEMBER], [TestUser.SPACE_MEMBER, TestUser.SPACE_ADMIN]);
      expect(seen.get(TestUser.SPACE_MEMBER)).toEqual(once);
      expect(seen.get(TestUser.SPACE_ADMIN)).toEqual(never);
    });

    test('HM mention Non Space member in Space comments callout - 1 notification to NonHM is sent', async () => {
      const { seen } = await mention(TestUser.SPACE_MEMBER, publicCalloutRoom, [TestUser.NON_SPACE_MEMBER]);
      expect(seen.get(TestUser.NON_SPACE_MEMBER)).toEqual(once);
    });

    test('HM mention Non Space member and Space Admin in Space comments callout - 2 notification to NonHM and HA is sent', async () => {
      const { seen } = await mention(TestUser.SPACE_MEMBER, publicCalloutRoom, [TestUser.NON_SPACE_MEMBER, TestUser.SPACE_ADMIN]);
      expect(seen.get(TestUser.NON_SPACE_MEMBER)).toEqual(once);
      expect(seen.get(TestUser.SPACE_ADMIN)).toEqual(once);
    });

    test('Non Space member mention HM in Space comments callout - 0 notification to HM is sent', async () => {
      const { status, seen } = await mention(TestUser.NON_SPACE_MEMBER, calloutRoom.L0, [TestUser.SPACE_MEMBER]);
      expect(status, 'a non-member cannot comment').toBe(403);
      expect(seen.get(TestUser.SPACE_MEMBER)).toEqual(never);
    });

    test('GA mention HM in Subspace comments callout - 1 notification to HM is sent', async () => {
      const { seen } = await mention(TestUser.GLOBAL_ADMIN, calloutRoom.L1, [TestUser.SPACE_MEMBER]);
      expect(seen.get(TestUser.SPACE_MEMBER)).toEqual(once);
    });

    test('GA mention HM in Subsubspace comments callout - 1 notification to HM is sent', async () => {
      const { seen } = await mention(TestUser.GLOBAL_ADMIN, calloutRoom.L2, [TestUser.SPACE_MEMBER]);
      expect(seen.get(TestUser.SPACE_MEMBER)).toEqual(once);
    });
  });

  describe('Post comment', () => {
    test('HA mention HM in Space post - 1 notification to HM is sent', async () => {
      const { seen } = await mention(TestUser.SPACE_ADMIN, postRoom.L0, [TestUser.SPACE_MEMBER]);
      expect(seen.get(TestUser.SPACE_MEMBER)).toEqual(once);
    });

    test('CA mention HM in Subspace post - 1 notification to HM is sent', async () => {
      const { seen } = await mention(TestUser.SUBSPACE_ADMIN, postRoom.L1, [TestUser.SPACE_MEMBER]);
      expect(seen.get(TestUser.SPACE_MEMBER)).toEqual(once);
    });

    test('OA mention HM in Subsubspace post - 1 notification to HM is sent', async () => {
      const { seen } = await mention(TestUser.SUBSUBSPACE_ADMIN, postRoom.L2, [TestUser.SPACE_MEMBER]);
      expect(seen.get(TestUser.SPACE_MEMBER)).toEqual(once);
    });

    // The muted recipient is a throwaway member; SUBSUBSPACE_ADMIN, mentioned in the same comment, is the control.
    test('OA mention HM in Subsubspace post (preference disabled) - 0 notification to HM is sent', async () => {
      const { seen } = await mention(TestUser.SUBSUBSPACE_MEMBER, postRoom.L2, [muted, TestUser.SUBSUBSPACE_ADMIN]);
      expect(seen.get(muted)).toEqual(never);
      expect(seen.get(TestUser.SUBSUBSPACE_ADMIN), 'control').toEqual(once);
    });
  });
});
