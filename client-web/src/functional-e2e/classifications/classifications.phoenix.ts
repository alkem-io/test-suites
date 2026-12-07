/**
 * Raw Phoenix reads the classification suites need and `@alkemio/tests-lib` does not carry.
 *
 * The lib's space read selects a classification's values as `{ id value }` only. The stable value id of workspace
 * spec 024 (FR-002c, FR-010c) is the choice key, served as `settings.key` on each value, so it is read here.
 */
import { postGraphql, resolveActorCookie, type TestUser } from '@alkemio/tests-lib';
import { EDITOR } from './classifications.fixture';

// eslint-disable-next-line no-restricted-syntax -- Phoenix port: the lib's space read does not select a classification value's settings (wanted lib addition)
const ENTRY_VALUE_KEYS = /* GraphQL */ `
  query ClassificationEntryValueKeys($space: UUID!) {
    node(id: $space) {
      id
      ... on Space {
        classifications {
          id
          values {
            id
            value
            settings
          }
        }
      }
    }
  }
`;

export type StableValue = { key: string; label: string };

type EntryValueKeysRead = {
  node: {
    classifications?:
      | { id: string; values: { id: string; value: string; settings?: { key?: string | null } | null }[] }[]
      | null;
  } | null;
};

/**
 * Per classification entry of a Space, its values as `{ key, label }` in stored order. The key is the stable value id
 * an entry copies verbatim from its template; a value stored without one answers to its own choice id.
 */
export async function entryValueKeys(
  spaceId: string,
  as: TestUser = EDITOR
): Promise<Record<string, StableValue[]>> {
  const result = await postGraphql<EntryValueKeysRead>(
    ENTRY_VALUE_KEYS,
    { space: spaceId },
    await resolveActorCookie(as)
  );
  if (result.error || !result.data?.node) {
    throw new Error(`entry value keys read failed: ${JSON.stringify(result.error?.errors ?? 'no node')}`);
  }
  return Object.fromEntries(
    (result.data.node.classifications ?? []).map(entry => [
      entry.id,
      entry.values.map(value => ({ key: value.settings?.key || value.id, label: value.value })),
    ])
  );
}
