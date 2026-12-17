import { execute, TestUser, type GraphqlActor, type GraphqlResult } from '@alkemio/tests-lib';

/**
 * Phoenix pages every list as a forward-only Relay connection (`first`, `after`; no `last`/`before`). The legacy
 * `usersPaginated` / `organizationsPaginated` are the `actors` directory narrowed by type
 * (`actors(filter: { types: ["user"] })`): `terms` matches display name and a user's first and last name, any
 * other key (`email`, `platformRole`, …) is the admin listing under its own privilege (actors.graphql ActorFilter).
 */
export type ActorPageFilter = {
  types?: string[];
  terms?: string;
  email?: string;
  ids?: string[];
};

export type PagedUser = {
  id: string;
  email?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  handle?: string | null;
  about?: { displayName: string } | null;
};

export type ActorPage = {
  actors: {
    totalCount?: number | null;
    pageInfo: { hasNextPage: boolean; hasPreviousPage: boolean; startCursor?: string | null; endCursor?: string | null };
    edges: { cursor: string; node: PagedUser }[];
  };
};

const USER_FIELDS = 'id ... on User { email firstName lastName handle about { displayName } }';

export type PagedOrganization = {
  id: string;
  handle?: string | null;
  url?: string | null;
  about?: { displayName: string } | null;
  legalName?: string | null;
  domain?: string | null;
  website?: string | null;
  contactEmail?: string | null;
};

export type OrganizationPage = {
  actors: {
    pageInfo: ActorPage['actors']['pageInfo'];
    edges: { cursor: string; node: PagedOrganization }[];
  };
};

/** The organisation fields the legacy `organizationsPaginated` item carried (PAG-09's fields among them). */
const ORGANIZATION_FIELDS = 'id ... on Organization { handle url about { displayName } legalName domain website contactEmail }';

/**
 * One page of actors. Only the arguments given are written into the document, so a legacy argument Phoenix does
 * not declare (`last`, `before`) is sent as such and refused by GraphQL validation.
 */
export const paginatedActors = (
  options: {
    first?: number;
    last?: number;
    before?: string;
    after?: string;
    filter?: ActorPageFilter;
  },
  actor: GraphqlActor = TestUser.GLOBAL_ADMIN,
  fields: string = USER_FIELDS
) => {
  const args = (['first', 'last', 'before', 'after'] as const).filter(k => options[k] !== undefined);
  const types: Record<string, string> = { first: 'Int', last: 'Int', before: 'String', after: 'String' };
  const varDefs = ['$filter: ActorFilter', ...args.map(a => `$${a}: ${types[a]}`)].join(', ');
  const callArgs = ['filter: $filter', ...args.map(a => `${a}: $${a}`)].join(', ');
  const query = `query ActorsPage(${varDefs}) {
    actors(${callArgs}) {
      totalCount
      pageInfo { hasNextPage hasPreviousPage startCursor endCursor }
      edges { cursor node { ${fields} } }
    }
  }`;
  const variables: Record<string, unknown> = { filter: options.filter };
  for (const a of args) variables[a] = options[a];
  return execute<ActorPage, Record<string, unknown>>(query, variables, actor);
};

/** The legacy `usersPaginated`: the actors directory narrowed to users. */
export const paginatedUser = (
  options: { first?: number; last?: number; before?: string; after?: string; filter?: Omit<ActorPageFilter, 'types'> },
  actor: GraphqlActor = TestUser.GLOBAL_ADMIN
) => paginatedActors({ ...options, filter: { ...options.filter, types: ['user'] } }, actor);

/** The legacy `organizationsPaginated`: the actors directory narrowed to organizations. */
export const paginatedOrganization = (
  options: { first?: number; last?: number; before?: string; after?: string; filter?: Omit<ActorPageFilter, 'types'> },
  actor: GraphqlActor = TestUser.GLOBAL_ADMIN
) =>
  paginatedActors(
    { ...options, filter: { ...options.filter, types: ['organization'] } },
    actor,
    ORGANIZATION_FIELDS
  ) as unknown as Promise<GraphqlResult<OrganizationPage>>;

/** One organisation read on its own (`node(id)`), with the same selection as a page item. */
export const organizationAlone = (id: string, actor: GraphqlActor = TestUser.GLOBAL_ADMIN) =>
  execute<{ node: PagedOrganization | null }, { id: string }>(
    `query OrganizationAlone($id: UUID!) { node(id: $id) { ${ORGANIZATION_FIELDS} } }`,
    { id },
    actor
  );

/** One user read on its own (`node(id)`), with the same selection as a page item. */
export const userAlone = (id: string, actor: GraphqlActor = TestUser.GLOBAL_ADMIN) =>
  execute<{ node: PagedUser | null }, { id: string }>(
    `query UserAlone($id: UUID!) { node(id: $id) { ${USER_FIELDS} } }`,
    { id },
    actor
  );
