 
import { PhoenixErrorCode, TestUser, UniqueIDGenerator } from '@alkemio/tests-lib';
import {
  createSubspaceOrFail,
  subspacesOf,
  updateSubspacePinned,
  updateSubspacesSortOrder,
} from './subspace.request.params';
import { SpaceSortMode, readSpaceNode, updateSpaceSettings } from '../space/space.request.params';
import { OrganizationWithSpaceModel, TestScenarioConfig, TestScenarioFactory } from '@alkemio/tests-lib/legacy/scenario';

// Phoenix: pinSubspace(id, pinned) (the parent is implied), reorderSubspaces(parent, ids), and the sort mode is the
// `sort_mode` key of the space's settings JSON ('alphabetical' | 'custom'). The subspace list is read with
// `spaces(filter: { parent })` (subspacesOf) because the inline `Space.subspaces` answers [] (see the params).
// PHOENIX GAP: spaces cannot be deleted, so nothing is torn down.
const settingsOf = async (id: string) => (await readSpaceNode(id))?.settings as Record<string, unknown> | undefined;

const uniqueId = UniqueIDGenerator.getID();

let baseScenario: OrganizationWithSpaceModel;
const scenarioConfig: TestScenarioConfig = {
  name: 'subspace-sort-pin',
  space: {
    collaboration: {
      addTutorialCallouts: false,
    },
    community: {
      admins: [TestUser.SPACE_ADMIN],
      members: [
        TestUser.SPACE_MEMBER,
        TestUser.SPACE_ADMIN,
        TestUser.SUBSPACE_ADMIN,
        TestUser.SUBSPACE_MEMBER,
      ],
    },
  },
};

beforeAll(async () => {
  baseScenario = await TestScenarioFactory.createBaseScenario(scenarioConfig);
});


describe('Subspace sorting and pinning', () => {
  let subspaceAId = '';
  let subspaceBId = '';
  let subspaceCId = '';

  beforeAll(async () => {
    subspaceAId = await createSubspaceOrFail(
      `alpha-${uniqueId}`,
      `alpha-${uniqueId}`,
      baseScenario.space.id
    );

    subspaceBId = await createSubspaceOrFail(
      `bravo-${uniqueId}`,
      `bravo-${uniqueId}`,
      baseScenario.space.id
    );

    subspaceCId = await createSubspaceOrFail(
      `charlie-${uniqueId}`,
      `charlie-${uniqueId}`,
      baseScenario.space.id
    );
  });


  describe('Pinning subspaces', () => {
    afterEach(async () => {
      // Reset all subspaces to unpinned
      await updateSubspacePinned(baseScenario.space.id, subspaceAId, false);
      await updateSubspacePinned(baseScenario.space.id, subspaceBId, false);
      await updateSubspacePinned(baseScenario.space.id, subspaceCId, false);
    });

    test('should pin a subspace', async () => {
      // Act
      const response = await updateSubspacePinned(
        baseScenario.space.id,
        subspaceAId,
        true
      );

      // Assert
      expect(response.error).toBeUndefined();
      expect(response.data?.pinSubspace.id).toEqual(subspaceAId);
      expect(response.data?.pinSubspace.pinned).toBe(true);
    });

    test('should unpin a subspace', async () => {
      // Arrange
      await updateSubspacePinned(baseScenario.space.id, subspaceAId, true);

      // Act
      const response = await updateSubspacePinned(
        baseScenario.space.id,
        subspaceAId,
        false
      );

      // Assert
      expect(response.error).toBeUndefined();
      expect(response.data?.pinSubspace.pinned).toBe(false);
    });

    test('should be idempotent when pinning an already pinned subspace', async () => {
      // Arrange
      await updateSubspacePinned(baseScenario.space.id, subspaceAId, true);

      // Act
      const response = await updateSubspacePinned(
        baseScenario.space.id,
        subspaceAId,
        true
      );

      // Assert
      expect(response.error).toBeUndefined();
      expect(response.data?.pinSubspace.pinned).toBe(true);
    });

    test('should be idempotent when unpinning an already unpinned subspace', async () => {
      // Act
      const response = await updateSubspacePinned(
        baseScenario.space.id,
        subspaceAId,
        false
      );

      // Assert
      expect(response.error).toBeUndefined();
      expect(response.data?.pinSubspace.pinned).toBe(false);
    });

    test('should pin multiple subspaces independently', async () => {
      // Act
      await updateSubspacePinned(baseScenario.space.id, subspaceAId, true);
      await updateSubspacePinned(baseScenario.space.id, subspaceCId, true);

      // Assert
      const subspaces: any[] = await subspacesOf(baseScenario.space.id);

      const subspaceA = subspaces.find((s: any) => s.id === subspaceAId);
      const subspaceB = subspaces.find((s: any) => s.id === subspaceBId);
      const subspaceC = subspaces.find((s: any) => s.id === subspaceCId);

      expect(subspaceA?.pinned).toBe(true);
      expect(subspaceB?.pinned).toBe(false);
      expect(subspaceC?.pinned).toBe(true);
    });

    test('should persist pinned state across queries', async () => {
      // Arrange
      await updateSubspacePinned(baseScenario.space.id, subspaceBId, true);

      // Act - query via different endpoint
      const subspaces: any[] = await subspacesOf(baseScenario.space.id, TestUser.SPACE_ADMIN);
      const subspaceB = subspaces.find((s: any) => s.id === subspaceBId);

      // Assert
      expect(subspaceB?.pinned).toBe(true);
    });

    // Legacy sent the parent with the request and refused an unknown one. On Phoenix `pinSubspace(id, pinned)` takes
    // no parent (schema space_writes.graphql) — the parent is the subspace's own, so a wrong parent cannot be sent. What
    // is left of the case: a space that has no parent (the top-level space) cannot be pinned.
    test('should return error when pinning a space that has no parent', async () => {
      // Act
      const response = await updateSubspacePinned(baseScenario.space.id, baseScenario.space.id, true);

      // Assert: refused (seen 2026-12-08: NOT_FOUND, the code an unknown subspace gets), and nothing is pinned.
      expect(response.data?.pinSubspace).toBeUndefined();
      expect([PhoenixErrorCode.NOT_FOUND, PhoenixErrorCode.VALIDATION]).toContain(response.error?.errors?.[0]?.code);
      // Control: the same request for a subspace of that space is carried out.
      const pinned = await updateSubspacePinned(baseScenario.space.id, subspaceAId, true);
      expect(pinned.error).toBeUndefined();
      expect(pinned.data?.pinSubspace.pinned).toBe(true);
    });

    test('should return error when pinning with invalid subspaceID', async () => {
      // Act
      const response = await updateSubspacePinned(
        baseScenario.space.id,
        '00000000-0000-0000-0000-000000000000',
        true
      );

      // Assert
      expect(response.data?.pinSubspace).toBeUndefined();
      expect(response.error?.errors?.[0]?.code).toEqual(PhoenixErrorCode.NOT_FOUND);
    });
  });

  describe('Pinning authorization', () => {
    afterEach(async () => {
      await updateSubspacePinned(baseScenario.space.id, subspaceAId, false);
    });

    test('should allow space admin to pin a subspace', async () => {
      // Act
      const response = await updateSubspacePinned(
        baseScenario.space.id,
        subspaceAId,
        true,
        TestUser.SPACE_ADMIN
      );

      // Assert
      expect(response.error).toBeUndefined();
      expect(response.data?.pinSubspace.pinned).toBe(true);
    });

    test('should allow global admin to pin a subspace', async () => {
      // Act
      const response = await updateSubspacePinned(
        baseScenario.space.id,
        subspaceAId,
        true,
        TestUser.GLOBAL_ADMIN
      );

      // Assert
      expect(response.error).toBeUndefined();
      expect(response.data?.pinSubspace.pinned).toBe(true);
    });

    test('should not allow space member to pin a subspace', async () => {
      // Act
      const response = await updateSubspacePinned(
        baseScenario.space.id,
        subspaceAId,
        true,
        TestUser.SPACE_MEMBER
      );

      // Assert
      expect(response.data?.pinSubspace).toBeUndefined();
      expect(response.error?.errors?.[0]?.code).toEqual(PhoenixErrorCode.FORBIDDEN);
    });

    test('should not allow non-space member to pin a subspace', async () => {
      // Act
      const response = await updateSubspacePinned(
        baseScenario.space.id,
        subspaceAId,
        true,
        TestUser.NON_SPACE_MEMBER
      );

      // Assert: the subspace is hidden from a non-member of the private space, so it reads as not found (FC-D36).
      expect(response.data?.pinSubspace).toBeUndefined();
      expect(response.error?.errors?.[0]?.code).toEqual(PhoenixErrorCode.NOT_FOUND);
    });
  });

  describe('Sort mode settings', () => {
    afterEach(async () => {
      // Reset to default
      await updateSpaceSettings(baseScenario.space.id, {
        sortMode: SpaceSortMode.Alphabetical,
      });
    });

    test('should default to ALPHABETICAL sort mode', async () => {
      // Act
      const settings = await settingsOf(baseScenario.space.id);

      // Assert (JRN-19): alphabetical is the default; a space that never set the key has none stored.
      expect(settings?.sort_mode ?? SpaceSortMode.Alphabetical).toEqual(SpaceSortMode.Alphabetical);
    });

    test('should update sort mode to CUSTOM', async () => {
      // Act
      const response = await updateSpaceSettings(baseScenario.space.id, {
        sortMode: SpaceSortMode.Custom,
      });

      // Assert
      expect(response.error).toBeUndefined();

      const settings = await settingsOf(baseScenario.space.id);
      expect(settings?.sort_mode).toEqual(SpaceSortMode.Custom);
    });

    test('should update sort mode back to ALPHABETICAL', async () => {
      // Arrange
      await updateSpaceSettings(baseScenario.space.id, {
        sortMode: SpaceSortMode.Custom,
      });

      // Act
      await updateSpaceSettings(baseScenario.space.id, {
        sortMode: SpaceSortMode.Alphabetical,
      });

      // Assert
      const settings = await settingsOf(baseScenario.space.id);
      expect(settings?.sort_mode).toEqual(SpaceSortMode.Alphabetical);
    });

    test('should preserve sort mode when updating other settings', async () => {
      // Arrange
      await updateSpaceSettings(baseScenario.space.id, {
        sortMode: SpaceSortMode.Custom,
      });

      // Act - update without sortMode
      await updateSpaceSettings(baseScenario.space.id, {
        collaboration: {
          allowMembersToCreateCallouts: true,
        },
      });

      // Assert
      const settings = await settingsOf(baseScenario.space.id);
      expect(settings?.sort_mode).toEqual(SpaceSortMode.Custom);
    });
  });

  describe('Subspaces sort order', () => {
    test('should update sort order of subspaces', async () => {
      // Act - reverse the order: C, B, A
      const response = await updateSubspacesSortOrder(
        baseScenario.space.id,
        [subspaceCId, subspaceBId, subspaceAId]
      );

      // Assert
      expect(response.error).toBeUndefined();
      // reorderSubspaces answers the parent; the children are read back.
      const sortedSubspaces = await subspacesOf(baseScenario.space.id);
      expect(sortedSubspaces).toHaveLength(3);

      // Verify sort order values are assigned in ascending order
      const subC = sortedSubspaces.find(
        (s: { id: string }) => s.id === subspaceCId
      );
      const subB = sortedSubspaces.find(
        (s: { id: string }) => s.id === subspaceBId
      );
      const subA = sortedSubspaces.find(
        (s: { id: string }) => s.id === subspaceAId
      );

      expect(subC?.sortOrder).toBeLessThan(subB?.sortOrder ?? 0);
      expect(subB?.sortOrder).toBeLessThan(subA?.sortOrder ?? 0);
    });

    test('should persist sort order across queries', async () => {
      // Arrange
      await updateSubspacesSortOrder(baseScenario.space.id, [
        subspaceCId,
        subspaceAId,
        subspaceBId,
      ]);

      // Act
      const subspaces: any[] = await subspacesOf(baseScenario.space.id);

      const subC = subspaces.find((s: any) => s.id === subspaceCId);
      const subA = subspaces.find((s: any) => s.id === subspaceAId);
      const subB = subspaces.find((s: any) => s.id === subspaceBId);

      // Assert
      expect(subC?.sortOrder).toBeLessThan(subA?.sortOrder ?? 0);
      expect(subA?.sortOrder).toBeLessThan(subB?.sortOrder ?? 0);
    });

    test('should allow space admin to update sort order', async () => {
      // Act
      const response = await updateSubspacesSortOrder(
        baseScenario.space.id,
        [subspaceAId, subspaceBId, subspaceCId],
        TestUser.SPACE_ADMIN
      );

      // Assert
      expect(response.error).toBeUndefined();
    });

    test('should not allow space member to update sort order', async () => {
      // Act
      const response = await updateSubspacesSortOrder(
        baseScenario.space.id,
        [subspaceAId, subspaceBId, subspaceCId],
        TestUser.SPACE_MEMBER
      );

      // Assert
      expect(response.data?.reorderSubspaces).toBeUndefined();
      expect(response.error?.errors?.[0]?.code).toEqual(PhoenixErrorCode.FORBIDDEN);
    });
  });

  describe('Default values on new subspaces', () => {
    let newSubspaceId = '';


    test('should create subspace with pinned=false by default', async () => {
      // Act — resilient to the ENV_FAILURE retry-after-commit race (see
      // createSubspaceOrFail); a throw here is a genuine create failure.
      newSubspaceId = await createSubspaceOrFail(
        `new-sub-${uniqueId}`,
        `new-sub-${uniqueId}`,
        baseScenario.space.id
      );

      // Assert
      const subspaces: any[] = await subspacesOf(baseScenario.space.id);
      const newSubspace = subspaces.find(
        (s: any) => s.id === newSubspaceId
      );

      expect(newSubspace?.pinned).toBe(false);
    });
  });

  describe('Combined pinning and sort order', () => {
    afterEach(async () => {
      await updateSubspacePinned(baseScenario.space.id, subspaceAId, false);
      await updateSubspacePinned(baseScenario.space.id, subspaceBId, false);
      await updateSubspacePinned(baseScenario.space.id, subspaceCId, false);
    });

    test('should maintain pinned state after sort order update', async () => {
      // Arrange - pin subspace B
      await updateSubspacePinned(baseScenario.space.id, subspaceBId, true);

      // Act - update sort order
      await updateSubspacesSortOrder(baseScenario.space.id, [
        subspaceCId,
        subspaceAId,
        subspaceBId,
      ]);

      // Assert - pinned state should be preserved
      const subspaces: any[] = await subspacesOf(baseScenario.space.id);

      const subB = subspaces.find((s: any) => s.id === subspaceBId);
      expect(subB?.pinned).toBe(true);
    });

    test('should maintain sort order after pinning', async () => {
      // Arrange - set custom order: C, A, B
      await updateSubspacesSortOrder(baseScenario.space.id, [
        subspaceCId,
        subspaceAId,
        subspaceBId,
      ]);

      // Act - pin subspace A
      await updateSubspacePinned(baseScenario.space.id, subspaceAId, true);

      // Assert - query and check sort orders are preserved
      const subspaces: any[] = await subspacesOf(baseScenario.space.id);

      const subC = subspaces.find((s: any) => s.id === subspaceCId);
      const subA = subspaces.find((s: any) => s.id === subspaceAId);
      const subB = subspaces.find((s: any) => s.id === subspaceBId);

      expect(subA?.pinned).toBe(true);
      expect(subC?.sortOrder).toBeLessThan(subA?.sortOrder ?? 0);
      expect(subA?.sortOrder).toBeLessThan(subB?.sortOrder ?? 0);
    });
  });
});
