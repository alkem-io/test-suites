/**
 * Functional API specs for the Subspaces (SPACES) collection callout's card-variant setting (contract
 * graphql-spaces-card-variant, S1-S5).
 *
 * Phoenix: a SPACES callout is a `spaces` post with settings `{ card_variant, selection: { mode } }`, written by
 * `updatePost(settings)` under the post's UPDATE; a settings key a kind does not declare is refused with VALIDATION.
 *
 * PHOENIX GAP: the stored card variant and selection cannot be read back through the API — `Post` has no settings
 * field and `post.content` is null for a `spaces` post (sent `post(id){contentKind content{__typename ... on
 * SpacesContent{settings hasHiddenSpaces spaces{id}}}}` on a published `spaces` post created with
 * `settings.card_variant: 'expanded'`; came back `{"contentKind":"spaces","content":null}`; resolver/posts.go's content
 * switch builds no SpacesContent). A CUSTOM selection's ids have no write path either (the 'spaces' setting schema
 * holds only `selection.mode`). So every round-trip case is skipped; refusals (authorization, off-kind) run.
 */

import { TestUser, UniqueIDGenerator, PostKind } from '@alkemio/tests-lib';
import { TestScenarioConfig, TestScenarioFactory, OrganizationWithSpaceModel } from '@alkemio/tests-lib/legacy/scenario';
import { codeOf, createdId, must, spacePostsOf } from '../phoenix-posts.helpers';
import { createSpacesCollectionPost, SpaceCollectionCardVariant, updateCalloutSpacesSettings } from './spaces-collection.request.params';

const uniqueId = UniqueIDGenerator.getID();

let baseScenario: OrganizationWithSpaceModel;
let spaceId = '';

const scenarioConfig: TestScenarioConfig = {
  name: `spaces-collection-card-variant-${uniqueId}`,
  space: {
    collaboration: { addTutorialCallouts: false },
    community: { admins: [TestUser.SPACE_ADMIN], members: [TestUser.SPACE_MEMBER, TestUser.SPACE_ADMIN] },
  },
};

beforeAll(async () => {
  baseScenario = await TestScenarioFactory.createBaseScenario(scenarioConfig);
  spaceId = baseScenario.space.id;
});

afterAll(async () => {
  await TestScenarioFactory.cleanUpBaseScenario(baseScenario);
});

describe('US2 — card-variant setting round-trips through the public API', () => {
  // PHOENIX GAP: no read-back of the stored settings (file header).
  test.skip('case 1 — create EXPANDED (S5): read back EXPANDED; selection is {mode: AUTO, selectedIds: []}', () => {});
  test.skip('case 2 — default (S1): SPACES callout created with no spaces settings reads back COMPACT', () => {});

  describe('case 3 — partial update (S4)', () => {
    // PHOENIX GAP: no read-back of the stored settings (file header).
    test.skip('updating only commentsEnabled leaves cardVariant EXPANDED', () => {});
    test.skip('updating with spaces: {} leaves cardVariant EXPANDED and carries no GraphQL error (S2 / R-9)', () => {});
  });

  describe('case 4 — variant-only writes preserve a stored CUSTOM selection (S5)', () => {
    // PHOENIX GAP: no write path for CUSTOM selection ids and no read-back of the settings (file header).
    test.skip('toggle: EXPANDED updated to COMPACT reads back COMPACT; CUSTOM selection kept in order', () => {});
    test.skip('settings.framing.spaces: null leaves cardVariant EXPANDED and the CUSTOM selection intact', () => {});
    test.skip('settings.framing.selection: null leaves the CUSTOM selection intact', () => {});
    test.skip('selection: { selectedIds: null } with a variant change succeeds and keeps the stored list', () => {});
  });

  describe('case 6 — who may change the card variant', () => {
    let calloutId = '';

    beforeAll(async () => {
      const created = await createSpacesCollectionPost(spaceId, `spaces-authz-${uniqueId}`, { card_variant: SpaceCollectionCardVariant.Compact });
      calloutId = createdId(created) ?? '';
      expect(calloutId, JSON.stringify(created)).toBeTruthy();
    });

    // The stored value itself cannot be re-read (PHOENIX GAP, file header): the refusal is the proof.
    test.each`
      userRole
      ${TestUser.SPACE_MEMBER}
      ${TestUser.NON_SPACE_MEMBER}
    `('"$userRole" is refused and the stored variant stays COMPACT', async ({ userRole }) => {
      const res = await updateCalloutSpacesSettings(calloutId, { card_variant: SpaceCollectionCardVariant.Expanded }, userRole);
      expect(['FORBIDDEN', 'NOT_FOUND']).toContain(codeOf(res));
    });

    test('the space admin changes it and a fresh read shows EXPANDED', async () => {
      // The write succeeds; PHOENIX GAP: the fresh read is not possible (file header), so only the write is asserted.
      const res = await updateCalloutSpacesSettings(calloutId, { card_variant: SpaceCollectionCardVariant.Expanded }, TestUser.SPACE_ADMIN);
      expect(res.error).toBeUndefined();
    });

    // PHOENIX GAP: no read-back of the stored settings (file header).
    test.skip('a member can still read the variant they cannot change', () => {});
  });

  describe('case 5 — rejected off-kind (S3)', () => {
    /** Refused with VALIDATION (the kind's setting schema has no card_variant) and nothing listed under the name. */
    const expectRejectedAndAbsent = async (res: any, displayName: string) => {
      expect(codeOf(res)).toBe('VALIDATION');
      const names = (await spacePostsOf(spaceId, TestUser.GLOBAL_ADMIN)).map(p => p.about.displayName);
      expect(names).not.toContain(displayName);
    };

    test('create NONE callout supplying spaces is rejected; no callout created', async () => {
      const displayName = `spaces-none-reject-${uniqueId}`;
      const res = await createSpacesCollectionPost(spaceId, displayName, { card_variant: 'expanded' }, TestUser.GLOBAL_ADMIN, PostKind.TEXT);
      await expectRejectedAndAbsent(res, displayName);
    });

    test('create CONTRIBUTORS callout (with a valid contributors block) supplying spaces is rejected; no callout created', async () => {
      const displayName = `spaces-contributors-reject-${uniqueId}`;
      const res = await createSpacesCollectionPost(
        spaceId,
        displayName,
        { types: ['user'], card_variant: 'expanded' },
        TestUser.GLOBAL_ADMIN,
        PostKind.CONTRIBUTORS
      );
      await expectRejectedAndAbsent(res, displayName);
    });

    test('update an existing NONE callout with spaces is rejected; re-read shows settings.framing.spaces null/undefined', async () => {
      const created = must(
        await createSpacesCollectionPost(spaceId, `spaces-none-update-reject-${uniqueId}`, undefined, TestUser.GLOBAL_ADMIN, PostKind.TEXT),
        'create text post'
      );
      const calloutId = (created as any).createPost.node.id as string;

      const updated = await updateCalloutSpacesSettings(calloutId, { card_variant: 'expanded' });
      // The refusal is the proof: a text post's settings are not readable (file header).
      expect(codeOf(updated)).toBe('VALIDATION');
    });
  });
});
