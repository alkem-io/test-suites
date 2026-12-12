/**
 * Someone becomes a member of a space: its admins are told "joined" and the new member gets the welcome
 * (notifications knowledge NTF-31, NTF-12, NTF-15, NTF-16, NTF-06; product ruling P17; legacy join-community.it-spec.ts,
 * mails `User "<name>" joined <space>` and "<space> - Welcome to the Community!").
 *
 * The rule: every admin of the exact space is told that the person joined, by e-mail and in-app; an admin of the
 * parent space only and an admin of a subspace only are not (NTF-12). The new member gets the welcome for that space,
 * although they acted themselves (NTF-16), and is never told "joined" about themselves. Whoever switched a row off
 * gets nothing of that row (NTF-06).
 *
 * PRODUCT RULING P17 (provisional, 2026-12-09): "Nobody is notified about their own action [...] 'Joined' goes to
 * admins only, not leads." So the lead of the space who is not its admin is expected NOT to be told, and neither is
 * an admin who adds the member themselves (that last one is a case of its own).
 *
 * Phoenix purposes: `member_joined` (to the admins) and `user_membership_space_community_joined` (the welcome). Both
 * in-app rows name the space and the new member. A user joins with `joinSpace` on a space whose `membership_policy` is
 * `open`. Nobody — not the space admin, not the platform admin — can add a user to a TOP-LEVEL space directly
 * (`setRoles` and `joinSpace` for someone else answer FORBIDDEN, read 2026-12-10 on develop 8483734; the invitation is
 * the way in, and its notifications are in invitations.it-spec.ts and user-invitation-outcomes.it-spec.ts). A direct
 * add exists below the top level only, so the legacy "admin adds user" case runs on the subspace.
 *
 * The world is the tree of collaboration.support.ts (L0 ─ L1 ─ L2 with throwaway people) with a second admin on L0
 * and on L1 (the witnesses of the muted case and of the admin-adds case) and a lead of L0 who is not its admin. The
 * platform admin persona made the spaces, so it is admin of each: its settings are read, never written, and it is
 * expected to be told on the channels it has on.
 */
import { joinSpace, setRoles, updateSpaceSettings } from '@alkemio/tests-lib';
import { seat, type SpaceRef } from '../../../journey/conversion/move.support';
import { setPrefs, type Recipient } from '../../notification.helpers';
import { mailsLike, mark, named, rowsAbout, toldByMail, toldInApp, type Mark, type Named } from '../../_support/observed';
import { ADMIN, adminChannels, buildTree, label, switchRows, withAdmin, type Channels, type Tree } from '../collaboration/collaboration.support';

const JOINED = 'member_joined';
const WELCOME = 'user_membership_space_community_joined';

type Joining = { space: SpaceRef; member: Named; since: Mark };

let t: Tree;
let l0Witness: Named;
let l1Witness: Named;
let l0Lead: Named;
let ga: Channels;
/** Everyone who holds a role somewhere in the tree. */
let everyone: Named[];

const joinedSubject = (j: Joining) => `User "${j.member.displayName}" joined ${j.space.displayName}`;
const welcomeSubject = (j: Joining) => `${j.space.displayName} - Welcome to the Community!`;

/** `member` joins `space` themselves. */
const join = async (space: SpaceRef, member: Named): Promise<Joining> => {
  const since = mark();
  const res = await joinSpace(space.id, member.id, member.actor);
  expect(res.error, JSON.stringify(res.error)).toBeUndefined();
  return { space, member, since };
};

/** Who must be told "joined" and who must not; `apart` are judged in a case of their own. */
const split = (j: Joining, admins: Named[], channel: keyof Channels, apart: Named[] = []): [Recipient[], Recipient[]] =>
  withAdmin(ga[channel], admins, [...everyone.filter(who => !admins.includes(who) && !apart.includes(who)), t.outsider, j.member]);

/**
 * In-app: one "joined" row for exactly `admins`, naming the space and the new member, and nobody else has one; the new
 * member has one welcome for the space when `welcomed`, none otherwise; nobody else has a welcome about this joining.
 */
const expectRows = async (j: Joining, admins: Named[], options: { apart?: Named[]; welcomed?: boolean } = {}) => {
  const [told, notTold] = split(j, admins, 'inapp', options.apart);
  for (const who of told) expect(await toldInApp(who, j.since, JOINED, [j.space.id, j.member.id]), label(who)).toHaveLength(1);
  for (const who of notTold) expect(await rowsAbout(who, j.since, JOINED, j.space.id, j.member.id), label(who)).toEqual([]);
  if (options.welcomed ?? true) expect(await toldInApp(j.member, j.since, WELCOME, [j.space.id, j.member.id])).toHaveLength(1);
  else expect(await rowsAbout(j.member, j.since, WELCOME, j.space.id)).toEqual([]);
  for (const who of [...told, ...notTold].filter(who => who !== j.member)) {
    expect(await rowsAbout(who, j.since, WELCOME, j.space.id, j.member.id), `welcome to ${label(who)}`).toEqual([]);
  }
};

/** By e-mail: "joined" to exactly `admins`; the welcome to the new member when `welcomed`, none otherwise. */
const expectMails = async (j: Joining, admins: Named[], options: { apart?: Named[]; welcomed?: boolean } = {}) => {
  const [told, notTold] = split(j, admins, 'email', options.apart);
  for (const who of told) expect(await toldByMail(who, j.since, joinedSubject(j)), label(who)).toHaveLength(1);
  for (const who of notTold) expect(await mailsLike(who, j.since, joinedSubject(j)), label(who)).toEqual([]);
  if (options.welcomed ?? true) expect(await toldByMail(j.member, j.since, welcomeSubject(j))).toHaveLength(1);
  else expect(await mailsLike(j.member, j.since, welcomeSubject(j))).toEqual([]);
};

beforeAll(async () => {
  t = await buildTree();
  [l0Witness, l1Witness, l0Lead] = await Promise.all(['Hubwitness', 'Subwitness', 'Hublead'].map(named));
  await seat(l0Witness, [t.l0], ['admin']);
  await seat(l1Witness, [t.l0, t.l1], ['admin']);
  await seat(l0Lead, [t.l0], ['lead']);
  everyone = [...t.seated, l0Witness, l1Witness, l0Lead];
  await switchRows(everyone, [JOINED, WELCOME], true);
  ga = await adminChannels(t.adminId, JOINED);
  for (const space of [t.l0, t.l1]) {
    expect((await updateSpaceSettings(space.id, { membership_policy: 'open' }, ADMIN)).error).toBeUndefined();
  }
});

describe('Notifications - member join community', () => {
  describe('a user who is in no space joins the top-level space', () => {
    let j: Joining;
    beforeAll(async () => {
      j = await join(t.l0, await named('Joiner'));
    });

    // The lead who is not admin is among those who are not told (ruling P17).
    test('Non-space member join a Space - GA, HA and Joiner receive notifications', async () => {
      await expectRows(j, [t.l0Admin, l0Witness]);
    });

    test('join a Space - "joined" is e-mailed to the admins of the space, the welcome to the new member', async () => {
      await expectMails(j, [t.l0Admin, l0Witness]);
    });
  });

  describe('a member of the top-level space joins the subspace', () => {
    let j: Joining;
    beforeAll(async () => {
      const member = await named('Subjoiner');
      await seat(member, [t.l0]);
      j = await join(t.l1, member);
    });

    // The legacy title names HA, the legacy assertions did not: the admin of the parent space is not told about the
    // subspace (NTF-12). The welcome is about the subspace.
    test('Non-space member join a Subspace - GA, HA, CA and Joiner receive notifications', async () => {
      await expectRows(j, [t.l1Admin, l1Witness]);
    });

    test('join a Subspace - "joined" is e-mailed to the admins of the subspace and not to the admin of the parent space, the welcome to the new member', async () => {
      await expectMails(j, [t.l1Admin, l1Witness]);
    });
  });

  // A direct add exists below the top level only (header): the admin of the subspace adds a member of its parent.
  describe('the admin of the subspace adds a member of the parent space', () => {
    let j: Joining;
    beforeAll(async () => {
      const member = await named('Added');
      await seat(member, [t.l0]);
      const since = mark();
      const res = await setRoles(t.l1.id, member.id, ['member'], t.l1Admin.actor);
      expect(res.error, JSON.stringify(res.error)).toBeUndefined();
      j = { space: t.l1, member, since };
    });

    // The admin who added the member is judged in the case below, so a red here means the others.
    test('Admin adds user to Space community - GA, HA and Joiner receive notifications', async () => {
      await expectRows(j, [l1Witness], { apart: [t.l1Admin] });
    });

    test('Admin adds user - "joined" is e-mailed to the other admin of the space, the welcome to the new member', async () => {
      await expectMails(j, [l1Witness], { apart: [t.l1Admin] });
    });

    // Ruling P17 / NTF-15: "Nobody is notified about their own action".
    // Reported fixed by server-go #46 (PHX-81) (CTO verdicts, 2026-12-11): the skip is off since that date. What was seen before:
    // PHOENIX DEFECT against the ruling (seen 2026-12-10 on develop 8483734): the admin who added the member gets the
    // `member_joined` notification about the member they just added, in-app and by e-mail, exactly like the other
    // admin of the subspace (whose row and mail are the control read first). Expected: the other admins only.
    // Server: `member_joined` in internal/kind/notification_membership.go takes every admin of the space and leaves
    // nobody out but the new member's push. The same audience as PHX-81 (the admin who approves an application is told
    // "joined" about their own approval); the direct add itself is new, not in the register.
    test('the admin who added the member is not told "joined" about their own action', async () => {
      expect(await toldInApp(l1Witness, j.since, JOINED, [j.space.id, j.member.id])).toHaveLength(1);
      expect(await rowsAbout(t.l1Admin, j.since, JOINED, j.space.id, j.member.id)).toEqual([]);
      expect(await toldByMail(l1Witness, j.since, joinedSubject(j))).toHaveLength(1);
      expect(await mailsLike(t.l1Admin, j.since, joinedSubject(j))).toEqual([]);
    });
  });

  describe('the admins but one have "joined" switched off, the new member has the welcome switched off', () => {
    let j: Joining;
    let muted: Named[];
    beforeAll(async () => {
      const member = await named('Quietjoiner');
      await setPrefs(member, { [WELCOME]: { email: false, inapp: false, push: false } });
      muted = [t.l0Admin, l0Lead, t.l1Admin];
      await switchRows(muted, [JOINED], false);
      j = await join(t.l0, member);
    });

    afterAll(async () => {
      await switchRows(muted, [JOINED], true);
    });

    // The second admin of the space, whose row is on, proves the joining was delivered (NTF-06).
    test('no notification when Non-space member cannot join a Space - GA, EA and Joiner', async () => {
      await expectRows(j, [l0Witness], { welcomed: false });
    });

    test('joining with the rows switched off - no e-mail to the admin who switched "joined" off, no welcome e-mail to the member who switched it off', async () => {
      await expectMails(j, [l0Witness], { welcomed: false });
    });
  });
});
