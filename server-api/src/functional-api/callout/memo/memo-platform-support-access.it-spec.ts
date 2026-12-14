/**
 * Platform Support on a memo (memos knowledge, rights table rows W2, W3, W6, W7 and footnote 3; product ruling P19).
 *
 * PRODUCT RULING P19 (confirmed 2026-12-14): "Only where the space allows 'platform support as admin'. Elsewhere the
 * Support role gives no rights (a Support person who is also a member keeps their member rights)." Not chosen:
 * "Support always has access".
 *
 * Phoenix: the setting is the space's `allow_platform_support_as_admin`; what a caller may do with a memo is read as
 * the memo post's `can { update delete }` and its document's `can { read edit }`. A post the caller may not read
 * answers `post: null`. Each block works on a private space of its own and a Support user of its own.
 */
import { execute, PlatformRole, TestUser, TestUserManager, updateSpaceSettings, type GraphqlActor } from '@alkemio/tests-lib';
import { plainUser, platformUser, type Person } from '../../_support/platform-users';
import { newSpace, seat, type SpaceRef } from '../../journey/conversion/move.support';
import { createDocumentPost } from '../phoenix-posts.helpers';

const ADMIN = TestUser.GLOBAL_ADMIN;

type Rights = { read: boolean; edit: boolean; update: boolean; delete: boolean };
const NOTHING: Rights = { read: false, edit: false, update: false, delete: false };

/** What `actor` may do with the memo post; all false when the post is not shown to them at all. */
const rightsOn = async (postId: string, actor: GraphqlActor): Promise<Rights> => {
  const res = await execute<any, any>(
    `query MemoRights($post: UUID!) {
      post(id: $post) {
        id
        can { update delete }
        content { ... on DocumentContent { document { id can { read edit } } } }
      }
    }` as any,
    { post: postId },
    actor
  );
  expect(res.error, JSON.stringify(res.error)).toBeUndefined();
  const post = res.data?.post;
  if (!post) return NOTHING;
  const document = post.content?.document;
  return { read: !!document?.can?.read, edit: !!document?.can?.edit, update: !!post.can?.update, delete: !!post.can?.delete };
};

const supportAsAdmin = async (space: SpaceRef, allowed: boolean) =>
  expect((await updateSpaceSettings(space.id, { allow_platform_support_as_admin: allowed }, ADMIN)).error).toBeUndefined();

describe('Platform Support on a memo in a private space (ruling P19)', () => {
  let space: SpaceRef;
  let memoPost: string;
  let support: Person;
  let member: Person;
  let outsider: Person;

  beforeAll(async () => {
    space = await newSpace({ account: (await TestUserManager.user(ADMIN)).accountId }, 'RESTRICTED');
    memoPost = (await createDocumentPost(space.id, 'memo for support', 'richtext', ADMIN)).id;
    support = await platformUser('memo-support', PlatformRole.SUPPORT);
    member = await plainUser('memo-member');
    outsider = await plainUser('memo-outsider');
    await seat(member, [space]);
    await supportAsAdmin(space, false);
  });

  // Controls: the space is closed to an outsider, and the memo is really there for those inside. Without them an
  // all-false answer for Support below could mean "nothing to read".
  test('control: an outsider is shown nothing; a member reads and edits but does not manage; the admin manages', async () => {
    expect(await rightsOn(memoPost, outsider.actor)).toEqual(NOTHING);
    expect(await rightsOn(memoPost, member.actor)).toEqual({ read: true, edit: true, update: false, delete: false });
    expect(await rightsOn(memoPost, ADMIN)).toEqual({ read: true, edit: true, update: true, delete: true });
  });

  // "Elsewhere the Support role gives no rights."
  test('with "platform support as admin" off, Platform Support is shown nothing of the memo', async () => {
    expect(await rightsOn(memoPost, support.actor)).toEqual(NOTHING);
  });

  // "Only where the space allows 'platform support as admin'": W2, W3, W6, W7 — Y³.
  test('with the setting on, Platform Support reads, edits, updates and deletes the memo; turning it off takes all of it away', async () => {
    await supportAsAdmin(space, true);
    try {
      expect(await rightsOn(memoPost, support.actor)).toEqual({ read: true, edit: true, update: true, delete: true });
    } finally {
      await supportAsAdmin(space, false);
    }
    expect(await rightsOn(memoPost, support.actor)).toEqual(NOTHING);
  });

  // "A Support person who is also a member keeps their member rights" — and gets nothing on top of them.
  test('with the setting off, a Support person who is a member holds exactly the member rights', async () => {
    const supportMember = await platformUser('memo-support-member', PlatformRole.SUPPORT);
    await seat(supportMember, [space]);

    expect(await rightsOn(memoPost, supportMember.actor)).toEqual(await rightsOn(memoPost, member.actor));
    expect(await rightsOn(memoPost, supportMember.actor)).toEqual({ read: true, edit: true, update: false, delete: false });
  });
});
