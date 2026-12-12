/**
 * Mentioning an organisation in a comment tells the organisation's admins (notifications knowledge NTF-50, NTF-15,
 * NTF-06; legacy mention-organization.it-spec.ts, mail "<author> mentioned <organisation> in a comment on Alkemio").
 * The legacy suite was switched off on 2025-08-22 with the note "disabled, not migrated to user settings" (finding F6 /
 * open question OQ2 of the knowledge document); Phoenix sends the notification, so the cases run again.
 *
 * The rule: every admin of the mentioned organisation is told once, by e-mail and in-app, wherever the comment is — on
 * a callout or on a post, in a space, a subspace or a sub-subspace; the person who wrote the comment, a plain
 * associate of the organisation and the people of the space are not told about the organisation's mention; an admin
 * who switched the row off gets nothing. Mentioning a user tells that user and not the organisation.
 *
 * Phoenix: purpose `organization_mention`. A comment is a Matrix message in the post's room; the organisation is
 * mentioned with its actor id in `m.mentions.user_ids`, like a user. The in-app row names the author, the post the
 * room belongs to and the message — not the organisation — so a row is matched on the message and the post. The
 * subject does not name the comment, so a mail is tied to its comment by the comment's text in the body.
 *
 * UNSIGNED DEVIATION (the same as in user/mention-user.it-spec.ts; product decision needed): Phoenix delivers a
 * notification only to a recipient who can READ what it is about. On a space that is not PUBLIC the organisation's
 * admins, who are not members of the space, were told nothing about a mention there (read 2026-12-10 on develop
 * 8483734: the comment was accepted, no `organization_mention` row or mail for either admin), where legacy told them.
 * So the tree of this file is PUBLIC, which lets every registered user read its callouts and posts.
 *
 * Not asserted: an owner of the organisation who is not an admin. Legacy told admins and owners (finding F4: "stays
 * as today"), Phoenix tells admins only; no legacy case names an owner.
 *
 * The world is the tree of collaboration.support.ts made PUBLIC, and an organisation made by a throwaway creator (its
 * first admin) with a second admin and a plain associate, none of them in any space.
 */
import { PostKind, setSpaceAudience, type GraphqlActor } from '@alkemio/tests-lib';
import { type Person } from '../../_support/platform-users';
import { createCallout, createResponse } from '../../callout/phoenix-posts.helpers';
import { roomOfPost } from '../../communications/communication.params';
import { type SpaceRef } from '../../journey/conversion/move.support';
import { newOrganization, personIn, type Org } from '../../roleset/_support/organizations';
import { mailText, messageUuid, sendMention, setPrefs, type Recipient } from '../notification.helpers';
import { eventually, mailsLike, mark, MAIL_WAIT_MS, rowsAbout, toldByMail, toldInApp, type Mark } from '../_support/observed';
import { ADMIN, buildTree, label, title, type Tree } from '../space/collaboration/collaboration.support';

const PURPOSE = 'organization_mention';
const USER_MENTION = 'mention';
const OFF = { [PURPOSE]: { email: false, inapp: false, push: false } };
const ON = { [PURPOSE]: { email: true, inapp: true, push: true } };

type Author = { id: string; displayName?: string };
type Mention = { post: string; message: string; text: string; by: Author; since: Mark };

let t: Tree;
let org: Org;
let secondAdmin: Person;
let associate: Person;
let admins: Person[];
let GA: Author;
/** The comments callout of each space, and a post under it. */
const callout: Record<string, string> = {};
const post: Record<string, string> = {};

const subjectTail = () => ` mentioned ${org.name} in a comment on Alkemio`;

/** `actor` comments on `postId` (a callout or a post) and mentions `mentioned` (actor ids) in it. */
const mention = async (postId: string, actor: GraphqlActor, by: Author, mentioned: string[]): Promise<Mention> => {
  const room = await roomOfPost(postId);
  const text = title('Comment');
  const since = mark();
  const res = await sendMention(actor, room, mentioned, text);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return { post: postId, message: messageUuid(res.body.event_id), text, by, since };
};

/** The organisation-mention mails to `who` about this very comment. */
const mailsAbout = async (who: Recipient, m: Mention) =>
  (await mailsLike(who, m.since, subjectTail())).filter(mail => mailText(mail).includes(m.text));

/** One in-app row for exactly `told`, naming the author, the post and the message; nobody in `notTold` has one. */
const expectRows = async (m: Mention, told: Person[], notTold: Recipient[]) => {
  for (const who of told) {
    const rows = await toldInApp(who, m.since, PURPOSE, [m.message, m.post]);
    expect(rows, label(who)).toHaveLength(1);
    expect(rows[0].payload?.refs?.actors, label(who)).toEqual([m.by.id]);
  }
  for (const who of notTold) expect(await rowsAbout(who, m.since, PURPOSE, m.message), label(who)).toEqual([]);
};

/** One e-mail for exactly `told`, with the author and the organisation in the subject; nobody in `notTold` has one. */
const expectMails = async (m: Mention, told: Person[], notTold: Recipient[]) => {
  for (const who of told) {
    await eventually(async () => (await mailsAbout(who, m)).length, 1, MAIL_WAIT_MS, 2_000);
    const [mail] = await mailsAbout(who, m);
    if (m.by.displayName) expect(mail.subject).toBe(`${m.by.displayName}${subjectTail()}`);
    else expect(mail.subject.endsWith(subjectTail()) && mail.subject.length > subjectTail().length, mail.subject).toBe(true);
  }
  for (const who of notTold) expect(await mailsAbout(who, m), label(who)).toEqual([]);
};

/**
 * The people who are never told about a mention of the organisation: its plain associate and the people of the tree,
 * the author among them (NTF-15; no author of this file is an admin of the organisation).
 */
const bystanders = (): Recipient[] => [associate, ...t.seated, t.outsider, ADMIN];

/** A mention of the organisation by `actor` on `postId`, with its in-app case under the legacy title and its e-mail case. */
const organisationMentioned = (legacyTitle: string, where: () => string, who: () => { actor: GraphqlActor; by: Author }) => {
  describe(legacyTitle, () => {
    let m: Mention;
    beforeAll(async () => {
      const { actor, by } = who();
      m = await mention(where(), actor, by, [org.id]);
    });

    test(legacyTitle, async () => {
      await expectRows(m, admins, bystanders());
    });

    test(`${legacyTitle} — the e-mails`, async () => {
      await expectMails(m, admins, bystanders());
    });
  });
};

beforeAll(async () => {
  t = await buildTree();
  const made = await setSpaceAudience(t.l0.id, 'PUBLIC' as never, ADMIN);
  expect(made.error, JSON.stringify(made.error)).toBeUndefined();
  GA = { id: t.adminId };
  org = await newOrganization();
  secondAdmin = await personIn(org, 'ntf-orgm-admin2', ['associate', 'admin']);
  associate = await personIn(org, 'ntf-orgm-assoc');
  admins = [org.admin, secondAdmin];
  for (const space of [t.l0, t.l1, t.l2] as SpaceRef[]) {
    callout[space.id] = (await createCallout(space.id, { displayName: title('Callout'), responseKind: PostKind.TEXT, publish: true }, ADMIN)).id;
  }
  // The posts are made without announcing them: their contribution notifications are not this file's subject.
  for (const space of [t.l0, t.l2]) post[space.id] = (await createResponse(callout[space.id], { displayName: title('Post'), notify: false }, ADMIN)).id;
});

describe('Notifications - Mention Organization', () => {
  describe('Callout discussion', () => {
    organisationMentioned(
      'HM mention Organization in Space comments callout - 2 notification to Organization admins are sent',
      () => callout[t.l0.id],
      () => ({ actor: t.l0Member.actor, by: t.l0Member })
    );

    organisationMentioned(
      'GA mention Organization in Subspace comments callout - 2 notification to Organization admins are sent',
      () => callout[t.l1.id],
      () => ({ actor: ADMIN, by: GA })
    );

    organisationMentioned(
      'GA mention Organization in Subsubspace comments callout - 2 notification to Organization admins are sent',
      () => callout[t.l2.id],
      () => ({ actor: ADMIN, by: GA })
    );
  });

  describe('Post comment', () => {
    organisationMentioned(
      'HA mention Organization in Space post - 2 notification to Organization admins are sent',
      () => post[t.l0.id],
      () => ({ actor: t.l0Admin.actor, by: t.l0Admin })
    );

    // The legacy title says "2 notification", the legacy assertions said none: both admins had the preference off.
    // Here the two admins have the row off and a third admin, added for this case, has it on: its row and mail prove
    // the mention was delivered before the silence of the other two is read (NTF-06).
    describe('both admins have the row switched off', () => {
      let m: Mention;
      let witness: Person;
      beforeAll(async () => {
        witness = await personIn(org, 'ntf-orgm-witness', ['associate', 'admin']);
        for (const admin of admins) await setPrefs(admin, OFF);
        m = await mention(post[t.l2.id], t.l0Admin.actor, t.l0Admin, [org.id]);
      });

      afterAll(async () => {
        for (const admin of admins) await setPrefs(admin, ON);
      });

      test('HA mention Organization in Subsubspace post (preference disabled) - 2 notification to Organization admins are sent', async () => {
        await expectRows(m, [witness], [...admins, ...bystanders()]);
      });

      test('HA mention Organization in Subsubspace post (preference disabled) — no e-mail to the admins who switched the row off', async () => {
        await expectMails(m, [witness], [...admins, ...bystanders()]);
      });
    });

    // Legacy placeholder (never implemented: "add timeline comments mentions, when implemented"). The mentioned user is
    // a member of the top-level space only; they can read the post because the tree is PUBLIC (header).
    describe('the admin of the sub-subspace mentions a member of the top-level space', () => {
      let m: Mention;
      beforeAll(async () => {
        m = await mention(post[t.l2.id], t.l2Admin.actor, t.l2Admin, [t.l0Member.id]);
      });

      test('OA mention HM in Subsubspace post - 1 notification to HM is sent', async () => {
        const rows = await toldInApp(t.l0Member, m.since, USER_MENTION, [m.message, m.post]);
        expect(rows).toHaveLength(1);
        expect(rows[0].payload?.refs?.actors).toEqual([m.by.id]);
        // Nobody else is told of the mention, and the organisation, which was not mentioned, is not told at all.
        for (const who of [t.l2Admin, t.l2Member, t.witness, ...admins]) {
          expect(await rowsAbout(who, m.since, USER_MENTION, m.message), label(who)).toEqual([]);
          expect(await rowsAbout(who, m.since, PURPOSE, m.message), label(who)).toEqual([]);
        }
      });

      test('OA mention HM in Subsubspace post — one e-mail, to HM', async () => {
        const subject = `${t.l2Admin.displayName} mentioned you in a comment on Alkemio`;
        expect(await toldByMail(t.l0Member, m.since, subject)).toHaveLength(1);
        for (const who of [t.l2Admin, t.l2Member, t.witness, ...admins]) expect(await mailsLike(who, m.since, subject), label(who)).toEqual([]);
      });
    });
  });
});
