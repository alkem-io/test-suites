import { execute, TestUser, type GraphqlActor } from '@alkemio/tests-lib';

/**
 * Reads for the GraphQL-guard specs (graphql-guard.md GQL-10..GQL-17), against Phoenix.
 *
 * Legacy → Phoenix:
 * - `lookup.space(id)` → `node(id) { ... on Space }`; a space the caller may not see (or that does not exist) reads
 *   as `node: null` (FC-D36: hidden targets read as not-found, indistinguishable from a missing one).
 * - `authorization.myPrivileges` → `can.privileges` (the caller's privileges on that space).
 * - `READ_ABOUT` → `READ_META` (the About card / face); a space's `community` and `collaboration` are the space
 *   itself (one id), so the legacy nested-id checks collapse onto the space id.
 * - A field the caller may not read (`settings`, `subspaces` on a private space for a non-member) answers null,
 *   without an error, while the rest of the request is served.
 * - PHOENIX DEFECT: `Space.subspaces` answers `[]` for a space that has subspaces — for the global admin too — while
 *   `subtree(root, types:["space"])` and `spaces(filter:{parent})` list them. The nested hierarchy is therefore read
 *   in the same single request through `subtree` (`readGuardHierarchy`), and the defect is pinned by a skipped case.
 * - PHOENIX DEFECT: `spaces(filter:{ids:[…]})` answers UNAVAILABLE "unavailable" (also with `depths:[0]`); a listed
 *   space is found by paging the list instead (`findListedSpace`).
 */

export type GuardSubspace = {
  id: string;
  handle: string;
  depth: number;
  about: { displayName: string };
  can: { privileges: string[] };
  subspaces?: GuardSubspace[] | null;
};

export type GuardSpace = GuardSubspace & {
  audience?: string | null;
  isContentPublic?: boolean;
  settings?: Record<string, unknown> | null;
  parent?: { id: string } | null;
};

const SPACE_FACE = 'id handle depth about { displayName } can { privileges }';

const SPACE_DEEP = `query GuardSpace($id: UUID!) {
  node(id: $id) {
    id
    ... on Space {
      ${SPACE_FACE}
      audience
      isContentPublic
      settings
      parent { id }
      subspaces { ${SPACE_FACE} subspaces { ${SPACE_FACE} } }
    }
  }
}`;

/** A space with its two nested levels of subspaces, as `actor` sees it. */
export const readGuardSpace = (id: string, actor: GraphqlActor = TestUser.GLOBAL_ADMIN) =>
  execute<{ node: GuardSpace | null }, { id: string }>(SPACE_DEEP, { id }, actor);

const HIERARCHY = `query GuardHierarchy($id: UUID!) {
  node(id: $id) {
    id
    ... on Space { ${SPACE_FACE} audience isContentPublic settings parent { id } }
  }
  subtree(root: $id, maxDepth: 2, types: ["space"]) {
    edges { node { id ... on Space { ${SPACE_FACE} parent { id } } } }
  }
}`;

type HierarchyData = {
  node: GuardSpace | null;
  subtree: { edges: { node: GuardSubspace & { parent?: { id: string } | null } }[] } | null;
};

/**
 * A space and its two levels of subspaces, in ONE request (`node` + `subtree`), as `actor` sees it. The returned
 * space's `subspaces` (and theirs) are rebuilt from the subtree by parent id.
 */
export const readGuardHierarchy = async (id: string, actor: GraphqlActor = TestUser.GLOBAL_ADMIN) => {
  const res = await execute<HierarchyData, { id: string }>(HIERARCHY, { id }, actor);
  if (res.error || !res.data.node) return { error: res.error, space: res.data?.node ?? null };
  const nodes = res.data.subtree?.edges.map(e => e.node) ?? [];
  const childrenOf = (parent: string): GuardSubspace[] =>
    nodes.filter(n => n.parent?.id === parent).map(n => ({ ...n, subspaces: childrenOf(n.id) }));
  return { error: undefined, space: { ...res.data.node, subspaces: childrenOf(id) } as GuardSpace };
};

/** The caller's privileges on a space, sorted; `null` when the space reads as not found. */
export const privilegesOn = async (id: string, actor: GraphqlActor): Promise<string[] | null> => {
  const res = await readGuardSpace(id, actor);
  if (res.error) throw new Error(`read ${id} as ${String(actor)}: ${JSON.stringify(res.error)}`);
  return res.data.node ? [...res.data.node.can.privileges].sort() : null;
};

const SPACES_LIST = `query GuardSpaces($filter: SpaceFilter, $first: Int) {
  spaces(filter: $filter, first: $first) {
    totalCount
    edges { node { ${SPACE_FACE} } }
  }
}`;

/** The top-level spaces list (legacy `spaces`), optionally narrowed to ids. */
export const listGuardSpaces = (actor: GraphqlActor, filter?: { ids?: string[] }, first = 100) =>
  execute<
    { spaces: { totalCount: number | null; edges: { node: GuardSubspace }[] } },
    { filter?: { ids?: string[] }; first: number }
  >(SPACES_LIST, { filter, first }, actor);

const SPACES_PAGE = `query GuardSpacesPage($after: String) {
  spaces(first: 100, after: $after) {
    pageInfo { hasNextPage endCursor }
    edges { node { ${SPACE_FACE} } }
  }
}`;

/** Pages the top-level spaces list as `actor` until `id` is found (`undefined` when it is not listed). */
export const findListedSpace = async (id: string, actor: GraphqlActor): Promise<GuardSubspace | undefined> => {
  let after: string | undefined;
  for (let page = 0; page < 50; page++) {
    const res = await execute<
      { spaces: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; edges: { node: GuardSubspace }[] } },
      { after?: string }
    >(SPACES_PAGE, { after }, actor);
    if (res.error) throw new Error(`spaces page as ${String(actor)}: ${JSON.stringify(res.error)}`);
    const hit = res.data.spaces.edges.find(e => e.node.id === id);
    if (hit) return hit.node;
    if (!res.data.spaces.pageInfo.hasNextPage || !res.data.spaces.pageInfo.endCursor) return undefined;
    after = res.data.spaces.pageInfo.endCursor;
  }
  return undefined;
};

/** A tag write on a space: a field that needs UPDATE (used to provoke a refusal). */
export const tagSpace = (id: string, actor: GraphqlActor) =>
  execute<{ updateSpace: { id: string } }, { id: string }>(
    'mutation GuardTagSpace($id: UUID!) { updateSpace(id: $id, tags: ["graphql-guard"]) { id } }',
    { id },
    actor
  );

// Privilege sets observed on Phoenix (sorted). Members and outsiders are pinned exactly; admins by the privileges
// that make them admins, because their full sets also carry many content-level privileges.
export const MEMBER_PRIVILEGES = ['APPLY', 'CONTRIBUTE', 'FILE_UPLOAD', 'READ', 'READ_LICENSE', 'READ_META', 'SELF_LEAVE'];
export const PUBLIC_NON_MEMBER_PRIVILEGES = ['APPLY', 'READ', 'READ_LICENSE', 'READ_META'];
export const PUBLIC_ANONYMOUS_PRIVILEGES = ['READ', 'READ_LICENSE', 'READ_META'];
/** A private space's face: the About card (READ_META) and the application door (APPLY). */
export const PRIVATE_NON_MEMBER_PRIVILEGES = ['APPLY', 'READ_META'];
export const PRIVATE_ANONYMOUS_PRIVILEGES = ['READ_META'];
export const ADMIN_PRIVILEGES = ['CREATE', 'CREATE_SUBSPACE', 'DELETE', 'GRANT', 'READ', 'READ_LICENSE', 'READ_META', 'UPDATE'];
/** What only a platform-wide admin adds on any space. */
export const PLATFORM_ADMIN_PRIVILEGES = ['ACCOUNT_LICENSE_MANAGE', 'PLATFORM_CONTENT_FULL_ACCESS'];

/** A random, well-formed id no node has. */
export const MISSING_ID = '00000000-0000-7000-8000-000000000000';
