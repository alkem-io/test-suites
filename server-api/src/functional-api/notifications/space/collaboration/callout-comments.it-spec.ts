/**
 * A comment on a published callout tells the members of that exact space (notifications knowledge NTF-47, NTF-11,
 * NTF-15, NTF-06).
 *
 * The rule: every member of the space the callout is in is told, each once, except the commenter; a member of the
 * parent space who is not a member of the subspace is not, and neither is someone outside the space or a recipient
 * who switched the row off.
 *
 * Phoenix purpose: `space_collaboration_callout_comment` — in-app row naming the space, the callout, the commenter,
 * the comment room and the message; e-mail
 * `<space> - New comment received on the Post "<callout>" by <commenter's first name>, have a look!`.
 * A comment is a message in the Matrix room of the callout's post.
 *
 * The "anyone mentioned in it is told by the mention only" clause of NTF-47 (NTF-17) has no legacy case in this file.
 */
import { type GraphqlActor } from '@alkemio/tests-lib';
import { createCallout } from '../../../callout/phoenix-posts.helpers';
import { type SpaceRef } from '../../../journey/conversion/move.support';
import { type Recipient } from '../../notification.helpers';
import { mailsLike, mark, rowsAbout, toldByMail, toldByMailLike, toldInApp, type Mark, type Named } from '../../_support/observed';
import { ADMIN, adminChannels, buildTree, comment, label, others, switchRows, title, withAdmin, type Channels, type Tree } from './collaboration.support';

const COMMENT = 'space_collaboration_callout_comment';
const subjectOf = (space: SpaceRef, callout: string, firstName: string) =>
  `${space.displayName} - New comment received on the Post "${callout}" by ${firstName}, have a look!`;

/** The platform admin persona's first name is not known to this file; its mail case reads it from the mail. */
type Commenter = { id: string; firstName?: string };
type Callout = { id: string; name: string; space: SpaceRef };
type Comment = { callout: Callout; since: Mark; room: string; message: string; by: Commenter };

let t: Tree;
/** The platform admin persona made the spaces, so it is a member of each: told on the channels it has on. */
let ga: Channels;

/** A published callout in `space`, made without announcing it. */
const callout = async (space: SpaceRef): Promise<Callout> => {
  const name = title('Discussion');
  const created = await createCallout(space.id, { displayName: name, publish: true }, ADMIN);
  return { id: created.id, name, space };
};

beforeAll(async () => {
  t = await buildTree();
  await switchRows(t.seated, [COMMENT], true);
  ga = await adminChannels(t.adminId, COMMENT);
});

/**
 * `actor` comments on a callout of `space` made for this one comment, so a mail about the callout is a mail about this
 * comment and a late mail of an earlier case cannot be taken for it.
 */
const commentOn = async (space: SpaceRef, actor: GraphqlActor, by: Commenter): Promise<Comment> => {
  const on = await callout(space);
  const since = mark();
  const sent = await comment(on.id, actor, `a comment on ${on.name}`);
  return { callout: on, since, ...sent, by };
};

/** Each of `told` has exactly one row about the comment, naming the commenter; none of `notTold` has one. */
const expectRows = async (c: Comment, told: Recipient[], notTold: Recipient[]) => {
  for (const who of told) {
    const [row] = await toldInApp(who, c.since, COMMENT, [c.callout.space.id, c.callout.id, c.room, c.message]);
    expect(row.payload?.refs?.actors, label(who)).toEqual([c.by.id]);
  }
  for (const who of notTold) expect(await rowsAbout(who, c.since, COMMENT, c.message), label(who)).toEqual([]);
};

/** Each of `told` has exactly one mail with the comment subject; none of `notTold` has a mail about the callout. */
const expectMails = async (c: Comment, told: Recipient[], notTold: Recipient[]) => {
  if (!c.by.firstName) throw new Error('expectMails needs the first name of the commenter');
  for (const who of told) await toldByMail(who, c.since, subjectOf(c.callout.space, c.callout.name, c.by.firstName));
  for (const who of notTold) expect(await mailsLike(who, c.since, c.callout.name), label(who)).toEqual([]);
};

describe('Notifications - callout comments', () => {
  describe('GA create space callout comment', () => {
    let c: Comment;
    beforeAll(async () => {
      c = await commentOn(t.l0, ADMIN, { id: t.adminId });
    });

    test('GA create space callout comment - HM(7) get notifications', async () => {
      await expectRows(c, t.seated, [ADMIN, t.outsider]);
    });

    // The subject carries the commenter's first name; the platform admin's is read from the mail, not assumed.
    test('GA create space callout comment - the members are e-mailed, the commenter and a non-member are not', async () => {
      const fixed = `${t.l0.displayName} - New comment received on the Post "${c.callout.name}" by `;
      for (const who of t.seated) {
        const mails = await toldByMailLike(who, c.since, [fixed]);
        expect(mails[0].subject).toMatch(/ by \S+, have a look!$/);
      }
      for (const who of [ADMIN, t.outsider]) expect(await mailsLike(who, c.since, c.callout.name), label(who)).toEqual([]);
    });
  });

  describe('HA create space callout comment', () => {
    let c: Comment;
    beforeAll(async () => {
      c = await commentOn(t.l0, t.l0Admin.actor, t.l0Admin);
    });

    test('HA create space callout comment - HM(7) get notifications', async () => {
      await expectRows(c, ...withAdmin(ga.inapp, others(t.seated, t.l0Admin), [t.l0Admin, t.outsider]));
    });

    test('HA create space callout comment - the members are e-mailed, the commenter is not', async () => {
      await expectMails(c, ...withAdmin(ga.email, others(t.seated, t.l0Admin), [t.l0Admin, t.outsider]));
    });
  });

  describe('HA create subspace callout comment', () => {
    let c: Comment;
    let members: Named[];
    beforeAll(async () => {
      c = await commentOn(t.l1, t.l0Admin.actor, t.l0Admin);
      members = [t.l1Admin, t.l1Member, t.l2Admin, t.l2Member, t.witness];
    });

    // The commenter and the member of the parent space are not members of the subspace.
    test('HA create subspace callout comment - HM(5),  get notifications', async () => {
      await expectRows(c, ...withAdmin(ga.inapp, members, [t.l0Admin, t.l0Member, t.outsider]));
    });

    test('HA create subspace callout comment - the subspace members are e-mailed, a member of the parent space only is not', async () => {
      await expectMails(c, ...withAdmin(ga.email, members, [t.l0Admin, t.l0Member, t.outsider]));
    });
  });

  describe('OM create subsubspace callout comment', () => {
    let c: Comment;
    let notTold: Named[];
    beforeAll(async () => {
      c = await commentOn(t.l2, t.l2Member.actor, t.l2Member);
      notTold = [t.l2Member, t.l1Admin, t.l1Member, t.l0Admin, t.l0Member, t.outsider];
    });

    test('OM create subsubspace callout comment - HM(3), get notifications', async () => {
      await expectRows(c, ...withAdmin(ga.inapp, [t.l2Admin, t.witness], notTold));
    });

    test('OM create subsubspace callout comment - the sub-subspace members are e-mailed, members of the spaces above are not', async () => {
      await expectMails(c, ...withAdmin(ga.email, [t.l2Admin, t.witness], notTold));
    });
  });

  describe('all roles with notifications disabled', () => {
    let c: Comment;
    let muted: Named[];
    beforeAll(async () => {
      muted = others(t.seated, t.witness);
      await switchRows(muted, [COMMENT], false);
      c = await commentOn(t.l2, t.l2Admin.actor, t.l2Admin);
    });

    afterAll(async () => {
      await switchRows(muted, [COMMENT], true);
    });

    // The witness, a member whose row is on, proves the comment was delivered.
    test('OA create subsubspace callout comment - 0 notifications - all roles with notifications disabled', async () => {
      await expectRows(c, ...withAdmin(ga.inapp, [t.witness], muted));
    });

    test('OA create subsubspace callout comment - no e-mail to anyone with notifications disabled', async () => {
      await expectMails(c, ...withAdmin(ga.email, [t.witness], muted));
    });
  });
});
