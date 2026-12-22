/**
 * Platform forum discussions on Phoenix (plan: ./forum-discussions-test-plan.md).
 *
 * Mapping: the forum is `config.pointers.forumSpace`, a read-only `Forum` node whose `categories` are fixed nodes
 * with a handle. The forum lists three: releases, tips-and-tricks and help. The other five (newsletter,
 * platform-functionalities, community-building, challenge-centric, other) are archived since server-go#364 / #369
 * (alkem-io/client-web#10932): the forum leaves them out of its list, so these cases use the listed ones only.
 * A discussion is a post in a category (`createPost(parent: <category>)`), updated by
 * `updatePost`, deleted by `deletePost`, recategorised by `movePost(parent: <other category>)`; its comments are the
 * post's Matrix room (communication.params.ts). The legacy enum `RELEASES` is the handle `releases`, etc.
 * Refusals are GraphQL code FORBIDDEN (legacy FORBIDDEN_POLICY / neutral refusal) and Matrix 403 M_FORBIDDEN.
 * A discussion title must be unique in the forum, so every title here is run-unique.
 */
import { movePost, TestUser, UniqueIDGenerator, unwrap, updatePost, readPost } from '@alkemio/tests-lib';
import {
  categoryDiscussions,
  categoryId,
  createDiscussion,
  deleteDiscussion,
  forumCategories,
  removeMessage,
  roomOfPost,
  sendMessage,
  visibleMessages,
} from '../communication.params';

const run = UniqueIDGenerator.getID();
const title = (name: string) => `${name}-${run}-${Math.random().toString(36).slice(2, 7)}`;

/** The categories the forum lists, in display order (alkem-io/client-web#10932). */
const LISTED = ['releases', 'tips-and-tricks', 'help'];
/** Archived since server-go#364 / #369: seeded, kept with their discussions and links, never listed. */
const ARCHIVED = ['newsletter', 'platform-functionalities', 'community-building', 'challenge-centric', 'other'];

const created: string[] = [];
const create = async (name: string, actor: TestUser = TestUser.GLOBAL_ADMIN, category = 'help') => {
  const res = await createDiscussion(title(name), actor, category);
  const id = res.error ? undefined : res.data.createPost.node.id;
  if (id) created.push(id);
  return { res, id: id ?? '' };
};
const categoryOf = async (postId: string) => {
  for (const handle of LISTED) {
    if ((await categoryDiscussions(handle)).some(p => p.id === postId)) return handle;
  }
  return undefined;
};
const allDiscussionIds = async () => (await Promise.all(LISTED.map(h => categoryDiscussions(h)))).flat().map(p => p.id);
type About = { about: { displayName: string; description?: string | null } };
const aboutOf = (node: unknown) => (node as About).about;
const expectRefused = (res: { error?: { errors: { code?: string }[] } }) => {
  expect(res.error?.errors?.[0]?.code).toBe('FORBIDDEN');
};

afterAll(async () => {
  for (const id of created) await deleteDiscussion(id);
});

describe('Platform discussions - CRUD operations', () => {
  test('Create discussion', async () => {
    const before = await allDiscussionIds();
    const { id } = await create('test');
    const after = await allDiscussionIds();

    // The forum is shared with other files, which add and delete discussions meanwhile: the oracle is this
    // discussion's own presence, once, not the size of the list.
    expect(before).not.toContain(id);
    expect(after.filter(listed => listed === id)).toEqual([id]);
  });

  test('Delete discussion', async () => {
    const { id } = await create('test');
    const listed = await allDiscussionIds();

    const del = await deleteDiscussion(id);
    const after = await allDiscussionIds();

    // As above: this discussion was listed and is not any more; the list's size belongs to every file.
    expect(listed).toContain(id);
    expect(unwrap(del, 'delete').deletePost.deletedId).toEqual(id);
    expect(after).not.toContain(id);
  });

  test('Update discussion', async () => {
    const { id } = await create('test', TestUser.GLOBAL_ADMIN, 'tips-and-tricks');
    const updated = title('Updated');

    const update = await updatePost(id, { about: { displayName: updated, description: 'Test' } }, TestUser.GLOBAL_ADMIN);
    unwrap(await movePost(id, { parent: await categoryId('help') }, TestUser.GLOBAL_ADMIN), 'recategorise');

    expect(aboutOf(unwrap(update, 'update').updatePost.node).displayName).toBe(updated);
    const read = aboutOf(unwrap(await readPost(id, TestUser.QA_USER), 'read').post);
    expect(read.displayName).toBe(updated);
    expect(read.description).toBe('Test');
    expect(await categoryOf(id)).toBe('help');
  });
});

describe('Discussion messages', () => {
  let room = '';
  beforeAll(async () => {
    room = await roomOfPost((await create('test')).id);
  });

  test('Send message to discussion', async () => {
    const messageId = await sendMessage(TestUser.GLOBAL_ADMIN, room, 'Test message');

    const messages = await visibleMessages(TestUser.QA_USER, room);
    expect(messages.find(m => m.eventId === messageId)?.body).toBe('Test message');
    await removeMessage(TestUser.GLOBAL_ADMIN, room, messageId);
  });

  test('Create multiple messages in one discussion', async () => {
    const first = await sendMessage(TestUser.GLOBAL_ADMIN, room, 'message1');
    const second = await sendMessage(TestUser.GLOBAL_ADMIN, room, 'message2');

    const messages = (await visibleMessages(TestUser.GLOBAL_ADMIN, room)).map(m => m.eventId);
    expect(messages).toEqual([first, second]);

    await removeMessage(TestUser.GLOBAL_ADMIN, room, first);
    await removeMessage(TestUser.GLOBAL_ADMIN, room, second);
  });

  test('Delete message from discussion', async () => {
    const messageId = await sendMessage(TestUser.GLOBAL_ADMIN, room);
    const before = await visibleMessages(TestUser.GLOBAL_ADMIN, room);

    expect((await removeMessage(TestUser.GLOBAL_ADMIN, room, messageId)).status).toBe(200);

    expect(before).toHaveLength(1);
    expect(await visibleMessages(TestUser.GLOBAL_ADMIN, room)).toHaveLength(0);
  });
});

describe('Authorization - Discussion / Messages', () => {
  describe('Discussions', () => {
    describe('DDT user privileges to create / update platform discussions', () => {
      test.each`
        userRoleCreate           | userRoleUpdate           | messageUpdate
        ${TestUser.GLOBAL_ADMIN} | ${TestUser.GLOBAL_ADMIN} | ${'Updated1'}
        ${TestUser.QA_USER}      | ${TestUser.GLOBAL_ADMIN} | ${'Updated2'}
      `(
        'User: "$userRoleUpdate" get message: "$messageUpdate", who intend to update discussion created from "$userRoleCreate',
        async ({ userRoleCreate, userRoleUpdate, messageUpdate }) => {
          const { id } = await create('test', userRoleCreate);
          const name = title(messageUpdate);

          const update = await updatePost(id, { about: { displayName: name } }, userRoleUpdate);

          expect(aboutOf(unwrap(update, 'update').updatePost.node).displayName).toContain(messageUpdate);
        }
      );

      // FORUM-MANAGE: updating a discussion needs PLATFORM_FORUM_MANAGE — its own author is refused too (legacy 027 A15).
      test.each`
        userRoleCreate           | userRoleUpdate
        ${TestUser.QA_USER}      | ${TestUser.QA_USER}
        ${TestUser.GLOBAL_ADMIN} | ${TestUser.QA_USER}
      `(
        'User: "$userRoleUpdate" is refused, who intend to update discussion created from "$userRoleCreate',
        async ({ userRoleCreate, userRoleUpdate }) => {
          const { id } = await create('test', userRoleCreate);

          const update = await updatePost(id, { about: { displayName: title('Updated') } }, userRoleUpdate);

          expectRefused(update);
        }
      );
    });

    describe('DDT user privileges to create / delete platform discussions', () => {
      test.each`
        userRoleCreate           | userRoleDelete
        ${TestUser.GLOBAL_ADMIN} | ${TestUser.GLOBAL_ADMIN}
        ${TestUser.QA_USER}      | ${TestUser.GLOBAL_ADMIN}
      `(
        'User: "$userRoleUpdate" get message: "$messageDelete", who intend to delete discussion created from "$userRoleCreate',
        async ({ userRoleCreate, userRoleDelete }) => {
          const { id } = await create('test', userRoleCreate);

          const del = await deleteDiscussion(id, userRoleDelete);

          expect(unwrap(del, 'delete').deletePost.deletedId).toEqual(id);
        }
      );

      test.each`
        userRoleCreate           | userRoleDelete
        ${TestUser.QA_USER}      | ${TestUser.QA_USER}
        ${TestUser.GLOBAL_ADMIN} | ${TestUser.QA_USER}
      `(
        'User: "$userRoleDelete" is refused, who intend to delete discussion created from "$userRoleCreate',
        async ({ userRoleCreate, userRoleDelete }) => {
          const { id } = await create('test', userRoleCreate);

          const del = await deleteDiscussion(id, userRoleDelete);

          expectRefused(del);
          expect(await allDiscussionIds()).toContain(id);
        }
      );
    });
  });

  describe('Comments', () => {
    for (const [describeTitle, discussionAuthor] of [
      ['DDT user privileges to create / delete comments on discussion created from GA', TestUser.GLOBAL_ADMIN],
      ['DDT user privileges to create / delete comments on discussion created from registered user', TestUser.QA_USER],
    ] as const) {
      describe(describeTitle, () => {
        test.each`
          userRoleCreate           | userRoleDelete
          ${TestUser.GLOBAL_ADMIN} | ${TestUser.GLOBAL_ADMIN}
          ${TestUser.QA_USER}      | ${TestUser.GLOBAL_ADMIN}
          ${TestUser.QA_USER}      | ${TestUser.QA_USER}
        `(
          'User: "$userRoleDelete" get message: "$messageDelete", who intend to delete message created from "$userRoleCreate',
          async ({ userRoleCreate, userRoleDelete }) => {
            const room = await roomOfPost((await create('test', discussionAuthor)).id);
            const messageId = await sendMessage(userRoleCreate, room, 'Test message');

            const del = await removeMessage(userRoleDelete, room, messageId);

            expect(del.status).toBe(200);
            expect((await visibleMessages(TestUser.GLOBAL_ADMIN, room)).map(m => m.eventId)).not.toContain(messageId);
          }
        );

        test.each`
          userRoleCreate           | userRoleDelete
          ${TestUser.GLOBAL_ADMIN} | ${TestUser.QA_USER}
        `(
          'User: "$userRoleDelete" is refused, who intend to delete message created from "$userRoleCreate',
          async ({ userRoleCreate, userRoleDelete }) => {
            const room = await roomOfPost((await create('test', discussionAuthor)).id);
            const messageId = await sendMessage(userRoleCreate, room, 'Test message');

            const del = await removeMessage(userRoleDelete, room, messageId);

            expect(del.status).toBe(403);
            expect(del.errcode).toBe('M_FORBIDDEN');
            expect((await visibleMessages(TestUser.GLOBAL_ADMIN, room)).map(m => m.eventId)).toContain(messageId);
          }
        );
      });
    }
  });
});

describe('Forum category reorganisation - new categories + admin-only gate', () => {
  // Newsletter is archived (alkem-io/client-web#10580, #10932), so Releases is the one gated category left.
  test('Admin creates a discussion in the Releases category', async () => {
    const { id } = await create('category-reorg-releases', TestUser.GLOBAL_ADMIN, 'releases');
    expect(await categoryOf(id)).toEqual('releases');
  });

  test('Admin creates a discussion in the Tips & Tricks category', async () => {
    const { id } = await create('category-reorg-tips-and-tricks-admin', TestUser.GLOBAL_ADMIN, 'tips-and-tricks');
    expect(await categoryOf(id)).toEqual('tips-and-tricks');
  });

  test('Non-admin creating into Releases is refused (gate is now set-driven, not a single literal)', async () => {
    const { res, id } = await create('category-reorg-releases-denied', TestUser.QA_USER, 'releases');
    expect(id).toBe('');
    expectRefused(res);
  });

  test('Non-admin creates a discussion in the Tips & Tricks category (public category)', async () => {
    const { id } = await create('category-reorg-tips-and-tricks-public', TestUser.QA_USER, 'tips-and-tricks');
    expect(await categoryOf(id)).toEqual('tips-and-tricks');
  });

  test('The forum lists Releases, Tips & Tricks and Q&A in that order, and none of the archived categories', async () => {
    const categories = await forumCategories(TestUser.QA_USER);
    const list = categories.map(c => c.handle);

    expect(list).toEqual(LISTED);
    for (const handle of ARCHIVED) expect(list, handle).not.toContain(handle);
    expect(categories.filter(c => c.archived)).toEqual([]);
    // The create gate is visible per category: only releases lacks CREATE for a registered user.
    const creatable = categories.filter(c => c.can.privileges.includes('CREATE')).map(c => c.handle);
    expect(creatable).toEqual(['tips-and-tricks', 'help']);
  });
});

describe('Forum category reorganisation - recategorise an existing post', () => {
  test('Admin moves a post from Q&A to Tips & Tricks and the move round-trips', async () => {
    const { id } = await create('category-reorg-recategorise', TestUser.GLOBAL_ADMIN, 'help');

    unwrap(await movePost(id, { parent: await categoryId('tips-and-tricks') }, TestUser.GLOBAL_ADMIN), 'move');

    expect(await categoryOf(id)).toEqual('tips-and-tricks');
  });

  test('Non-admin cannot recategorise a post (unchanged UPDATE privilege)', async () => {
    const { id } = await create('category-reorg-recategorise-denied', TestUser.GLOBAL_ADMIN, 'help');

    const moved = await movePost(id, { parent: await categoryId('tips-and-tricks') }, TestUser.QA_USER);

    expectRefused(moved);
    expect(await categoryOf(id)).toEqual('help');
  });

  test('Platform Support (holder of PLATFORM_FORUM_MANAGE) moves a post into Releases', async () => {
    const { id } = await create('category-reorg-recategorise-releases', TestUser.GLOBAL_ADMIN, 'help');

    unwrap(await movePost(id, { parent: await categoryId('releases') }, TestUser.GLOBAL_SUPPORT_ADMIN), 'move');

    expect(await categoryOf(id)).toEqual('releases');
  });

  test('Recategorising a post keeps its comments and permalink (US2-AS7)', async () => {
    const { id } = await create('category-reorg-keeps-comments', TestUser.GLOBAL_ADMIN, 'help');
    const room = await roomOfPost(id);
    await sendMessage(TestUser.GLOBAL_ADMIN, room, 'kept message');
    const before = unwrap(await readPost(id, TestUser.GLOBAL_ADMIN), 'before').post!;
    expect(before.room?.messageCount).toEqual(1);

    unwrap(await movePost(id, { parent: await categoryId('tips-and-tricks') }, TestUser.GLOBAL_ADMIN), 'move');
    const after = unwrap(await readPost(id, TestUser.GLOBAL_ADMIN), 'after').post!;

    expect(await categoryOf(id)).toEqual('tips-and-tricks');
    expect(after.handle).toEqual(before.handle);
    expect(after.url).toEqual(before.url);
    expect(after.room?.id).toEqual(before.room?.id);
    expect(after.room?.messageCount).toEqual(1);
  });
});

// PHOENIX GAP: there is no remove-category mutation — the forum and its categories are fixed, read-only nodes
// (schema forums.graphql: Forum / ForumCategory with no write field; no adminForumRemoveDiscussionCategory).
// Verified 2026-12-08 on develop 78226a9: `adminForumRemoveDiscussionCategory` sent as the platform admin answers
// HTTP 422 VALIDATION (unknown field); the schema has no mutation that removes or archives a category.
// Re-checked 2026-12-14 on develop 3f4861a: still open and signed — FC-FORUM-ALL-CATEGORIES: "All eight categories are
// active, with no active/retired state". The mutation still answers HTTP 422 VALIDATION as the platform admin.
describe('Forum category reorganisation - remove-mutation safe negatives only', () => {
  test.skip('Non-admin cannot call the remove-category mutation, and the active list is unchanged', () => {});
  test.skip('Admin cannot remove a category that still holds a post; the count is in the error and the category stays active', () => {});
});

// The create half is proved; PHOENIX GAP (remove half): no remove-category mutation (see above).
describe('Forum-manage gate for legacy personas after 027 (N-3)', () => {
  test.each`
    persona                          | releasesExpected | removeExpected
    ${TestUser.GLOBAL_SUPPORT_ADMIN} | ${'allowed'}     | ${'FORUM_DISCUSSION_CATEGORY_NOT_EMPTY'}
    ${TestUser.GLOBAL_LICENSE_ADMIN} | ${'FORBIDDEN'}   | ${'FORBIDDEN_POLICY'}
  `(
    '$persona — create RELEASES=$releasesExpected, TIPS_AND_TRICKS=allowed, remove HELP=$removeExpected',
    async ({ persona, releasesExpected }) => {
      for (const [category, expected] of [
        ['releases', releasesExpected],
        ['tips-and-tricks', 'allowed'],
      ]) {
        const { res, id } = await create(`category-reorg-n3-${category}`, persona, category);
        if (expected === 'allowed') expect(await categoryOf(id), category).toEqual(category);
        else expect(res.error?.errors?.[0]?.code, category).toEqual(expected);
      }
    }
  );
});

// Issue: alkem-io/server-go#370 (open 2026-12-22). Five categories are archived, but a discussion can still be
// created in one or moved into one by its id: no rule reads the archived state yet. The forum no longer lists an
// archived category, so this case also needs a way to learn its id before it can be switched on.
describe('Archived category is refused on create and move (N-4)', () => {
  test.skip('create and move into an archived category are refused; a listed category still accepts', () => {});
});

// PHOENIX GAP: categories are fixed nodes with ids, not a stored enum list on a forum row; there is no free-text
// category column to plant an unknown value into (legacy `forum."discussionCategories"` / discussion `category`).
// Still so on 2026-12-08 (develop 78226a9): a post's category is its parent node (`movePost` into a ForumCategory id).
// The legacy cases also wrote to the database, which these specs may not do.
// Re-checked 2026-12-14 on develop 3f4861a: still open; forums.graphql still has only the fixed Forum / ForumCategory
// nodes, and FC-FORUM-ALL-CATEGORIES signs that there is no stored active list.
describe('Forum category drift — unknown stored values (N-5, N-6, local Postgres)', () => {
  test.skip('N-5: an unknown value appended to the active-list column is filtered from every read', () => {});
  test.skip('N-6: a discussion row with an unrecognised stored category reads as OTHER, and can still be recategorised', () => {});
});

// PHOENIX GAP (seen 2026-12-08 on develop 78226a9): no remove-category mutation, hence no audit row for it.
// Re-checked 2026-12-14 on develop 3f4861a: still open (422 VALIDATION; FC-FORUM-ALL-CATEGORIES).
describe('Audit rows for the remove-category mutation (N-9, local Postgres)', () => {
  test.skip('GA removing a non-empty category writes one operation_failed row naming the category', () => {});
  test.skip('QA denied remove-category writes zero audit rows', () => {});
});

// PHOENIX GAP (seen 2026-12-08 on develop 78226a9): no reconcile mutation and no remove-category mutation (the two
// halves this case exercises).
// Re-checked 2026-12-14 on develop 3f4861a: still open; both mutation names answer 422 VALIDATION.
describe('PLATFORM_OPERATIONS_ADMIN persona (N-13, local)', () => {
  test.skip('POA can reconcile but is not a forum manager (FR-012)', () => {});
});
