/**
 * The card-variant setting of a Subspaces (SPACES) collection callout (contract graphql-spaces-card-variant, S1–S5;
 * callout knowledge CAL-12 partial settings change, CAL-14 settings fit their kind, CAL-16 "shows compact cards
 * unless it is set to expanded; only the Space's admins can change this; members can see which one is set").
 *
 * Phoenix: a SPACES callout is a `spaces` post. Its settings `{ card_variant, selection: { mode } }` are written by
 * `updatePost(settings)` under the post's UPDATE and read back as `post.content.settings` (served since develop
 * 78226a9); a settings key the kind does not declare is refused with VALIDATION. The spaces of a CUSTOM selection
 * are not settings but the post's ordered `item` references (`setReferences`), read back as the rendered collection
 * `content.spaces` (spaces-collection.request.params.ts).
 *
 * Legacy inputs and their Phoenix form in case 4:
 *   settings.framing.spaces: null          → an update that carries no settings at all
 *   settings.framing.selection: null       → an update of `card_variant` that names no selection
 *   selection: { selectedIds: null }       → an update that names the selection mode again, with no spaces
 */
import { errorCode, PhoenixErrorCode, PostKind, TestUser, TestUserManager, updatePost, type GraphqlActor } from '@alkemio/tests-lib';
import { plainUser, type Person } from '../../_support/platform-users';
import { newSpace, seat, type SpaceRef } from '../../journey/conversion/move.support';
import { createdId, must, spacePostsOf } from '../phoenix-posts.helpers';
import {
  createSpacesCollectionPost,
  readSpacesCollection,
  selectSpaces,
  SpaceCollectionCardVariant,
  updateCalloutSpacesSettings,
} from './spaces-collection.request.params';

const ADMIN = TestUser.GLOBAL_ADMIN;
const { Compact, Expanded } = SpaceCollectionCardVariant;

let space: SpaceRef;
let subspaceA: SpaceRef;
let subspaceB: SpaceRef;
let spaceAdmin: Person;
let member: Person;
let nonMember: Person;
let n = 0;

/** A published SPACES callout in the space; its id. */
const newCollection = async (settings: Record<string, unknown> | undefined, actor: GraphqlActor = ADMIN) => {
  const created = await createSpacesCollectionPost(space.id, `spaces-variant-${++n}-${space.handle}`, settings, actor);
  const id = createdId(created);
  if (!id) throw new Error(`create spaces collection: ${JSON.stringify(created.error)}`);
  return id;
};

beforeAll(async () => {
  space = await newSpace({ account: (await TestUserManager.user(ADMIN)).accountId }, 'PUBLIC');
  subspaceA = await newSpace({ parent: space.id });
  subspaceB = await newSpace({ parent: space.id });
  [spaceAdmin, member, nonMember] = await Promise.all(['scv-admin', 'scv-member', 'scv-outsider'].map(p => plainUser(p)));
  await seat(spaceAdmin, [space], ['admin']);
  await seat(member, [space]);
}, 300_000);

describe('US2 — card-variant setting round-trips through the public API', () => {
  test('case 1 — create EXPANDED (S5): read back EXPANDED; selection is {mode: AUTO, selectedIds: []}', async () => {
    const id = await newCollection({ card_variant: Expanded });

    const read = await readSpacesCollection(id);
    expect(read?.cardVariant).toBe(Expanded);
    expect(read?.mode).toBe('auto');
    // AUTO renders the space's direct subspaces; nothing is hidden from the platform admin.
    expect([...read!.spaces].sort()).toEqual([subspaceA.id, subspaceB.id].sort());
    expect(read?.hasHiddenSpaces).toBe(false);
  });

  test('case 2 — default (S1): SPACES callout created with no spaces settings reads back COMPACT', async () => {
    const id = await newCollection(undefined);

    const read = await readSpacesCollection(id);
    expect(read?.cardVariant).toBe(Compact);
    expect(read?.mode).toBe('auto');
  });

  describe('case 3 — partial update (S4)', () => {
    test('updating only commentsEnabled leaves cardVariant EXPANDED', async () => {
      const id = await newCollection({ card_variant: Expanded });

      must(await updatePost(id, { commentsEnabled: false }, ADMIN), 'comments off');

      expect((await readSpacesCollection(id))?.cardVariant).toBe(Expanded);
    });

    test('updating with spaces: {} leaves cardVariant EXPANDED and carries no GraphQL error (S2 / R-9)', async () => {
      const id = await newCollection({ card_variant: Expanded });

      const updated = await updateCalloutSpacesSettings(id, {});

      expect(updated.error, JSON.stringify(updated.error)).toBeUndefined();
      expect((await readSpacesCollection(id))?.cardVariant).toBe(Expanded);
    });
  });

  describe('case 4 — variant-only writes preserve a stored CUSTOM selection (S5)', () => {
    // An AUTO selection is what a missing block reads as, so "unchanged" against it cannot tell a preserved
    // selection from a wiped one. Every case seeds a CUSTOM selection over the two subspaces in the reverse of
    // their creation order (AUTO would give another order or, once one is deselected, another list) and asserts the
    // rendered list comes back identical IN ORDER.
    const seeded = () => [subspaceB.id, subspaceA.id];

    /** An EXPANDED callout with the CUSTOM selection [B, A], checked before the case acts on it. */
    const newExpandedCustom = async () => {
      const id = await newCollection({ card_variant: Expanded, selection: { mode: 'custom' } });
      must(await selectSpaces(id, seeded()), 'select [B, A]');
      expect(await readSpacesCollection(id)).toMatchObject({ cardVariant: Expanded, mode: 'custom', spaces: seeded() });
      return id;
    };

    test('toggle: EXPANDED updated to COMPACT reads back COMPACT; CUSTOM selection kept in order', async () => {
      const id = await newExpandedCustom();

      must(await updateCalloutSpacesSettings(id, { card_variant: Compact }), 'toggle');

      expect(await readSpacesCollection(id)).toMatchObject({ cardVariant: Compact, mode: 'custom', spaces: seeded() });
    });

    test('settings.framing.spaces: null leaves cardVariant EXPANDED and the CUSTOM selection intact', async () => {
      const id = await newExpandedCustom();

      must(await updatePost(id, { about: { description: 'an update that carries no settings' } }, ADMIN), 'update without settings');

      expect(await readSpacesCollection(id)).toMatchObject({ cardVariant: Expanded, mode: 'custom', spaces: seeded() });
    });

    test('settings.framing.selection: null leaves the CUSTOM selection intact', async () => {
      const id = await newExpandedCustom();

      must(await updateCalloutSpacesSettings(id, { card_variant: Expanded }), 'variant without selection');

      expect(await readSpacesCollection(id)).toMatchObject({ cardVariant: Expanded, mode: 'custom', spaces: seeded() });
    });

    test('selection: { selectedIds: null } with a variant change succeeds and keeps the stored list', async () => {
      const id = await newExpandedCustom();

      const updated = await updateCalloutSpacesSettings(id, { card_variant: Compact, selection: { mode: 'custom' } });

      expect(updated.error, JSON.stringify(updated.error)).toBeUndefined();
      expect(await readSpacesCollection(id)).toMatchObject({ cardVariant: Compact, mode: 'custom', spaces: seeded() });
    });

    // CAL-15: "switching back to automatic keeps the list" (spec 025 FR-018/019).
    test('switching to AUTO and back to CUSTOM gives the same list again', async () => {
      const id = await newExpandedCustom();

      must(await updateCalloutSpacesSettings(id, { selection: { mode: 'auto' } }), 'auto');
      const auto = await readSpacesCollection(id);
      expect(auto?.mode).toBe('auto');
      expect([...auto!.spaces].sort()).toEqual([subspaceA.id, subspaceB.id].sort());
      must(await updateCalloutSpacesSettings(id, { selection: { mode: 'custom' } }), 'custom again');

      expect(await readSpacesCollection(id)).toMatchObject({ cardVariant: Expanded, mode: 'custom', spaces: seeded() });
    });
  });

  describe('case 6 — who may change the card variant', () => {
    // The cases share one callout and run in order: refusals first (stored stays COMPACT), then the admin's change.
    let calloutId = '';

    beforeAll(async () => {
      calloutId = await newCollection({ card_variant: Compact });
    });

    test.each([
      { who: 'a space member', actor: () => member.actor },
      { who: 'a signed-in non-member', actor: () => nonMember.actor },
    ])('$who is refused and the stored variant stays COMPACT', async ({ actor }) => {
      const res = await updateCalloutSpacesSettings(calloutId, { card_variant: Expanded }, actor());

      expect(['FORBIDDEN', 'NOT_FOUND']).toContain(errorCode(res));
      expect((await readSpacesCollection(calloutId))?.cardVariant).toBe(Compact);
    });

    test('the space admin changes it and a fresh read shows EXPANDED', async () => {
      const res = await updateCalloutSpacesSettings(calloutId, { card_variant: Expanded }, spaceAdmin.actor);

      expect(res.error, JSON.stringify(res.error)).toBeUndefined();
      expect((await readSpacesCollection(calloutId))?.cardVariant).toBe(Expanded);
    });

    // Depends on the admin's change above: the member reads what the admin set, not the creation value.
    test('a member can still read the variant they cannot change', async () => {
      expect((await readSpacesCollection(calloutId, member.actor))?.cardVariant).toBe(Expanded);
    });
  });

  describe('case 5 — rejected off-kind (S3)', () => {
    /** Refused with VALIDATION (the kind's setting schema has no card_variant) and nothing listed under the name. */
    const expectRejectedAndAbsent = async (res: Awaited<ReturnType<typeof createSpacesCollectionPost>>, displayName: string) => {
      expect(errorCode(res)).toBe(PhoenixErrorCode.VALIDATION);
      const names = (await spacePostsOf(space.id, ADMIN)).map(p => p.about.displayName);
      expect(names).not.toContain(displayName);
    };

    test('create NONE callout supplying spaces is rejected; no callout created', async () => {
      const displayName = `spaces-none-reject-${space.handle}`;
      const res = await createSpacesCollectionPost(space.id, displayName, { card_variant: Expanded }, ADMIN, PostKind.TEXT);
      await expectRejectedAndAbsent(res, displayName);
    });

    test('create CONTRIBUTORS callout (with a valid contributors block) supplying spaces is rejected; no callout created', async () => {
      const displayName = `spaces-contributors-reject-${space.handle}`;
      const res = await createSpacesCollectionPost(space.id, displayName, { types: ['user'], card_variant: Expanded }, ADMIN, PostKind.CONTRIBUTORS);
      await expectRejectedAndAbsent(res, displayName);
    });

    // Control of the two refusals above: the same create calls without the foreign key succeed.
    test('positive control: the same NONE and CONTRIBUTORS callouts are created without the spaces setting', async () => {
      const plain = await createSpacesCollectionPost(space.id, `spaces-none-ok-${space.handle}`, undefined, ADMIN, PostKind.TEXT);
      const contributors = await createSpacesCollectionPost(space.id, `spaces-contributors-ok-${space.handle}`, { types: ['user'] }, ADMIN, PostKind.CONTRIBUTORS);

      expect(createdId(plain), JSON.stringify(plain.error)).toBeDefined();
      expect(createdId(contributors), JSON.stringify(contributors.error)).toBeDefined();
    });

    test('update an existing NONE callout with spaces is rejected; re-read shows settings.framing.spaces null/undefined', async () => {
      const created = await createSpacesCollectionPost(space.id, `spaces-none-update-reject-${space.handle}`, undefined, ADMIN, PostKind.TEXT);
      const id = createdId(created)!;
      expect(id, JSON.stringify(created.error)).toBeDefined();

      const updated = await updateCalloutSpacesSettings(id, { card_variant: Expanded });

      expect(errorCode(updated)).toBe(PhoenixErrorCode.VALIDATION);
      // A text post has no spaces content at all.
      expect(await readSpacesCollection(id)).toBeNull();
    });
  });
});
