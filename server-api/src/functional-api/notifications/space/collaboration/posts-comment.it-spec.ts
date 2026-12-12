/**
 * A comment on a post contribution tells the post's creator and nobody else (notifications knowledge NTF-48, NTF-15,
 * NTF-06).
 *
 * The rule: the creator of the post is told, once, when someone else comments on it; a comment of their own tells
 * nobody, and no other member, admin or outsider is told about either. A creator who switched the row off is not
 * told.
 *
 * Phoenix purpose: `space_collaboration_callout_post_contribution_comment` — in-app row naming the space, the post,
 * the commenter, the comment room and the message; e-mail
 * `<space> - New comment received on the Post "<post>", have a look!`. A post contribution is a text post under a
 * callout's post; a comment is a message in its Matrix room.
 *
 * Every describe makes its own post and sends two comments on it, the creator's own first and someone else's second.
 * "The creator's own comment tells nobody" is read only after the row of the second comment has reached the creator.
 *
 * The "unless the creator was mentioned in it" clause of NTF-48 (NTF-17) has no legacy case in this file.
 */
import { PostKind, type GraphqlActor } from '@alkemio/tests-lib';
import { createCallout, createResponse } from '../../../callout/phoenix-posts.helpers';
import { type SpaceRef } from '../../../journey/conversion/move.support';
import { mailText, type Recipient } from '../../notification.helpers';
import { mailsLike, mark, rowsAbout, toldByMail, toldInApp, type Mark, type Named } from '../../_support/observed';
import { ADMIN, adminChannels, buildTree, comment, label, others, switchRows, title, type Channels, type Tree } from './collaboration.support';

const POST_COMMENT = 'space_collaboration_callout_post_contribution_comment';
const subjectOf = (space: SpaceRef, post: string) => `${space.displayName} - New comment received on the Post "${post}", have a look!`;

type Post = { id: string; name: string; space: SpaceRef };
type Sent = { room: string; message: string };
type Who = { id: string; actor: GraphqlActor; firstName?: string };

let t: Tree;
let ga: Channels;
const collection: Record<string, string> = {};
let everyone: Recipient[];

beforeAll(async () => {
  t = await buildTree();
  await switchRows(t.seated, [POST_COMMENT], true);
  ga = await adminChannels(t.adminId, POST_COMMENT);
  // A callout that collects posts on every level, made without announcing it.
  for (const space of [t.l0, t.l1, t.l2]) {
    collection[space.id] = (await createCallout(space.id, { displayName: title('Collection'), responseKind: PostKind.TEXT, publish: true }, ADMIN)).id;
  }
  everyone = [...t.seated, ADMIN, t.outsider];
});

/** A post contribution by `creator` on the collection callout of `space`, made without announcing it. */
const postBy = async (space: SpaceRef, creator: GraphqlActor): Promise<Post> => {
  const name = title('Post');
  const created = await createResponse(collection[space.id], { displayName: name, notify: false }, creator);
  return { id: created.id, name, space };
};

/** The creator comments on their own post, then `other` does. */
const twoComments = async (post: Post, creator: Who, other: Who): Promise<{ since: Mark; own: Sent; theirs: Sent }> => {
  const since = mark();
  const own = await comment(post.id, creator.actor, `the creator's own comment on ${post.name}`);
  const theirs = await comment(post.id, other.actor, `someone else's comment on ${post.name}`);
  return { since, own, theirs };
};

/** The creator has exactly one row, about the other person's comment and naming them. */
const expectCreatorTold = async (post: Post, since: Mark, theirs: Sent, creator: Recipient, commenter: string) => {
  const [row] = await toldInApp(creator, since, POST_COMMENT, [post.space.id, post.id, theirs.room, theirs.message]);
  expect(row.payload?.refs?.actors).toEqual([commenter]);
  expect(await rowsAbout(creator, since, POST_COMMENT, post.id)).toHaveLength(1);
};

/** Nobody has a row about `message`. */
const expectNoRows = async (since: Mark, message: string, people: Recipient[]) => {
  for (const who of people) expect(await rowsAbout(who, since, POST_COMMENT, message), label(who)).toEqual([]);
};

/**
 * The creator has exactly one mail about the post, and it is about the other person's comment; nobody else has a mail
 * about the post. The creator's own comment was sent first, so a mail for it would be there with the other one.
 */
const expectMails = async (post: Post, since: Mark, creator: Named, commenter: Named) => {
  const [mail] = await toldByMail(creator, since, subjectOf(post.space, post.name));
  expect(mailText(mail)).toContain(commenter.firstName);
  expect(await mailsLike(creator, since, post.name)).toHaveLength(1);
  for (const who of everyone.filter(one => one !== creator)) expect(await mailsLike(who, since, post.name), label(who)).toEqual([]);
};

describe('Notifications - post comments', () => {
  describe('GA create post on space  ', () => {
    let post: Post;
    let since: Mark;
    let own: Sent;
    let theirs: Sent;
    beforeAll(async () => {
      // The creator is the platform admin persona, whose settings are read and never written: without its in-app
      // row there is nothing to observe in this describe.
      expect(ga.inapp, 'the platform admin persona has the in-app channel of the post comment row on').toBe(true);
      post = await postBy(t.l0, ADMIN);
      ({ since, own, theirs } = await twoComments(post, { id: t.adminId, actor: ADMIN }, t.l0Member));
    });

    test('GA create comment - GA(1) get notifications', async () => {
      await expectCreatorTold(post, since, theirs, ADMIN, t.l0Member.id);
      await expectNoRows(since, own.message, everyone);
    });

    test('HM create comment - GA(1) get notifications', async () => {
      await expectCreatorTold(post, since, theirs, ADMIN, t.l0Member.id);
      await expectNoRows(since, theirs.message, [...t.seated, t.outsider]);
    });

    // No e-mail case here: the persona has the e-mail channel of this row off (its default, NTF-03) and a shared
    // persona's settings are not written. The three describes below prove the e-mail with creators whose row this
    // file switched on.
  });

  describe('HM create post on space  ', () => {
    let post: Post;
    let since: Mark;
    let own: Sent;
    let theirs: Sent;
    beforeAll(async () => {
      post = await postBy(t.l0, t.l0Member.actor);
      ({ since, own, theirs } = await twoComments(post, t.l0Member, t.l0Admin));
    });

    test('HM create comment - HM(1) get notifications', async () => {
      await expectCreatorTold(post, since, theirs, t.l0Member, t.l0Admin.id);
      await expectNoRows(since, own.message, everyone);
    });

    test('HA create comment - HM(1) get notifications', async () => {
      await expectCreatorTold(post, since, theirs, t.l0Member, t.l0Admin.id);
      await expectNoRows(since, theirs.message, everyone.filter(who => who !== t.l0Member));
    });

    test('HM create post on space - one e-mail to HM for the comment of HA, none for their own, none to anyone else', async () => {
      await expectMails(post, since, t.l0Member, t.l0Admin);
    });
  });

  describe('CM create post on subspace  ', () => {
    let post: Post;
    let since: Mark;
    let own: Sent;
    let theirs: Sent;
    beforeAll(async () => {
      post = await postBy(t.l1, t.l1Member.actor);
      ({ since, own, theirs } = await twoComments(post, t.l1Member, t.l1Admin));
    });

    test('CM create comment - CM(1) get notifications', async () => {
      await expectCreatorTold(post, since, theirs, t.l1Member, t.l1Admin.id);
      await expectNoRows(since, own.message, everyone);
    });

    test('CA create comment - CM(1) get notifications', async () => {
      await expectCreatorTold(post, since, theirs, t.l1Member, t.l1Admin.id);
      await expectNoRows(since, theirs.message, everyone.filter(who => who !== t.l1Member));
    });

    test('CM create post on subspace - one e-mail to CM for the comment of CA, none for their own, none to anyone else', async () => {
      await expectMails(post, since, t.l1Member, t.l1Admin);
    });
  });

  describe('OM create post on subsubspace  ', () => {
    let post: Post;
    let since: Mark;
    let own: Sent;
    let theirs: Sent;
    beforeAll(async () => {
      post = await postBy(t.l2, t.l2Member.actor);
      // The admin of the subspace is not a member of the sub-subspace; it comments there as the admin of its parent.
      ({ since, own, theirs } = await twoComments(post, t.l2Member, t.l1Admin));
    });

    test('OM create comment - OM(1) get notifications', async () => {
      await expectCreatorTold(post, since, theirs, t.l2Member, t.l1Admin.id);
      await expectNoRows(since, own.message, everyone);
    });

    test('CA create comment - OM(1) get notifications', async () => {
      await expectCreatorTold(post, since, theirs, t.l2Member, t.l1Admin.id);
      await expectNoRows(since, theirs.message, everyone.filter(who => who !== t.l2Member));
    });

    test('OM create post on subsubspace - one e-mail to OM for the comment of CA, none for their own, none to anyone else', async () => {
      await expectMails(post, since, t.l2Member, t.l1Admin);
    });
  });

  /**
   * The legacy case had the admin of the sub-subspace comment on their own post with every row off, which tells
   * nobody whatever the rows say. Here someone else comments on it as well, so the silence is the row's doing; and
   * because the only possible recipient is the one who is muted, delivery is proven by a comment sent straight after
   * on a post of the witness, whose row is on.
   */
  describe('all roles with notifications disabled', () => {
    let muted: Named[];
    let post: Post;
    let control: Post;
    let since: Mark;
    let own: Sent;
    let theirs: Sent;
    let proof: Sent;
    beforeAll(async () => {
      muted = others(t.seated, t.witness);
      await switchRows(muted, [POST_COMMENT], false);
      post = await postBy(t.l2, t.l2Admin.actor);
      control = await postBy(t.l2, t.witness.actor);
      ({ since, own, theirs } = await twoComments(post, t.l2Admin, t.l2Member));
      proof = await comment(control.id, t.l2Member.actor, `a comment on ${control.name}`);
    });

    afterAll(async () => {
      await switchRows(muted, [POST_COMMENT], true);
    });

    test('OA create post on subsubspace and comment - 0 notifications - all roles with notifications disabled', async () => {
      await toldInApp(t.witness, since, POST_COMMENT, [t.l2.id, control.id, proof.message]);
      await expectNoRows(since, own.message, everyone);
      await expectNoRows(since, theirs.message, everyone);
    });

    test('OA create post on subsubspace and comment - no e-mail to anyone with notifications disabled', async () => {
      await toldByMail(t.witness, since, subjectOf(t.l2, control.name));
      for (const who of everyone) expect(await mailsLike(who, since, post.name), label(who)).toEqual([]);
    });
  });
});
