/**
 * Hand-written documents against the rebuilt server's schema
 * (alkem-io/phoenix, internal/adapter/graphql/schema/*.graphql). Introspection is off on dev,
 * so the types below are written by hand; with the schema files a codegen step can replace them.
 */
import type { Account } from './config';
import { graphql, graphqlOk, type GraphqlResult } from './graphql';

export type Stage = { id: string; name: string; description: string | null; sortOrder: number };

export type Viewer = {
  id: string;
  session: { authenticated: boolean; authMethods: string[] };
  actor: { id: string; actorType: string; about: { displayName: string | null } | null } | null;
};

export type SpaceStages = {
  id: string;
  handle: string;
  can: { read: boolean; manageStages: boolean };
  membership: { roles: string[] } | null;
  stages: Stage[] | null;
  currentStage: { id: string; name: string } | null;
};

const VIEWER = /* GraphQL */ `
  query ApiNextViewer {
    viewer {
      id
      session { authenticated authMethods }
      actor { id actorType about { displayName } }
    }
  }
`;

const SPACE_STAGES = /* GraphQL */ `
  query ApiNextSpaceStages($url: String!) {
    resolve(url: $url) {
      state
      space {
        id
        handle
        can { read manageStages }
        membership { roles }
        stages { id name description sortOrder }
        currentStage { id name }
      }
    }
  }
`;

const UPSERT_STAGE = /* GraphQL */ `
  mutation ApiNextUpsertStage($owner: UUID!, $input: StageInput!) {
    upsertStage(owner: $owner, input: $input) {
      id
      ... on Space { stages { id name description sortOrder } }
    }
  }
`;

const DELETE_STAGE = /* GraphQL */ `
  mutation ApiNextDeleteStage($id: UUID!) {
    deleteStage(id: $id) {
      id
      ... on Space { stages { id name description sortOrder } }
    }
  }
`;

type StageWriteData<K extends string> = Record<K, { id: string; stages?: Stage[] | null }>;

export const getViewer = async (account: Account | 'anonymous'): Promise<Viewer> =>
  (await graphqlOk<{ viewer: Viewer }>(account, VIEWER)).viewer;

export const getSpaceStages = async (account: Account, url: string): Promise<SpaceStages> => {
  const { resolve } = await graphqlOk<{ resolve: { state: string; space: SpaceStages | null } }>(
    account,
    SPACE_STAGES,
    { url }
  );
  if (resolve.state !== 'OK' || !resolve.space) throw new Error(`resolve(${url}) as ${account}: ${resolve.state}`);
  return resolve.space;
};

export const upsertStage = (
  account: Account,
  owner: string,
  input: { id?: string; name: string; description?: string }
): Promise<GraphqlResult<StageWriteData<'upsertStage'>>> => graphql(account, UPSERT_STAGE, { owner, input });

export const deleteStage = (account: Account, id: string): Promise<GraphqlResult<StageWriteData<'deleteStage'>>> =>
  graphql(account, DELETE_STAGE, { id });

// ── organisations ───────────────────────────────────────────────────────────────────────────

export type OrganizationDetails = {
  id: string;
  handle: string;
  about: { displayName: string | null; tagline: string | null; description: string | null };
  legalName: string | null;
  domain: string | null;
  website: string | null;
  contactEmail: string | null;
  verification: 'NOT_VERIFIED' | 'PENDING' | 'VERIFIED' | 'REJECTED' | 'ARCHIVED' | null;
  can: { privileges: string[] };
  membership: { roles: string[] } | null;
};

/** The four detail fields `updateActor(fields:)` declares writable on an organisation. */
export type OrganizationFields = Partial<Record<'legalName' | 'domain' | 'website' | 'contactEmail', string>>;

/** `core.org_settings` (snake_case, as the server's settings schema declares it). */
export type OrganizationSettings = {
  allow_domain_join?: boolean;
  allow_applications?: boolean;
  contribution_roles_publicly_visible?: boolean;
  membership?: { allow_space_invitations?: boolean };
};

// `settings` is NOT part of this selection: on dev it makes the whole node read answer UNAVAILABLE.
const ORGANIZATION_DETAILS = /* GraphQL */ `
  fragment ApiNextOrganizationDetails on Organization {
    id
    handle
    about { displayName tagline description }
    legalName
    domain
    website
    contactEmail
    verification
    can { privileges }
    membership { roles }
  }
`;

const MY_ORGANIZATIONS = /* GraphQL */ `
  query ApiNextMyOrganizations {
    viewer { actor { ... on User { organizations { roles organization { id handle } } } } }
  }
`;

const ORGANIZATION = /* GraphQL */ `
  query ApiNextOrganization($id: UUID!) {
    node(id: $id) { ...ApiNextOrganizationDetails }
  }
  ${ORGANIZATION_DETAILS}
`;

const ORGANIZATION_SETTINGS = /* GraphQL */ `
  query ApiNextOrganizationSettings($id: UUID!) {
    node(id: $id) { ... on Organization { id settings } }
  }
`;

const UPDATE_ORGANIZATION = /* GraphQL */ `
  mutation ApiNextUpdateOrganization($id: UUID!, $about: UpdateAboutInput, $fields: JSON) {
    updateActor(id: $id, about: $about, fields: $fields) { ...ApiNextOrganizationDetails }
  }
  ${ORGANIZATION_DETAILS}
`;

const SET_ORGANIZATION_SETTINGS = /* GraphQL */ `
  mutation ApiNextSetOrganizationSettings($id: UUID!, $value: JSON!) {
    setSettings(id: $id, namespace: "core", name: "org_settings", value: $value) { id }
  }
`;

type MyOrganizations = {
  viewer: { actor: { organizations?: { roles: string[]; organization: { id: string; handle: string } }[] } | null };
};

/** The id of an organisation the account holds a role in, found by handle (there is no lookup-by-handle root field). */
export const findMyOrganizationId = async (account: Account, handle: string): Promise<string> => {
  const data = await graphqlOk<MyOrganizations>(account, MY_ORGANIZATIONS);
  const match = data.viewer.actor?.organizations?.find(entry => entry.organization.handle === handle);
  if (!match) throw new Error(`${account} holds no role in an organisation with handle ${handle}`);
  return match.organization.id;
};

export const getOrganization = async (account: Account | 'anonymous', id: string): Promise<OrganizationDetails> => {
  const { node } = await graphqlOk<{ node: OrganizationDetails | null }>(account, ORGANIZATION, { id });
  if (!node) throw new Error(`organisation ${id} is not readable as ${account}`);
  return node;
};

export const getOrganizationSettings = (
  account: Account,
  id: string
): Promise<GraphqlResult<{ node: { id: string; settings: OrganizationSettings | null } | null }>> =>
  graphql(account, ORGANIZATION_SETTINGS, { id });

export const updateOrganization = (
  account: Account,
  id: string,
  change: { about?: { displayName?: string; tagline?: string; description?: string }; fields?: OrganizationFields }
): Promise<GraphqlResult<{ updateActor: OrganizationDetails }>> => graphql(account, UPDATE_ORGANIZATION, { id, ...change });

export const setOrganizationSettings = (
  account: Account,
  id: string,
  value: OrganizationSettings
): Promise<GraphqlResult<{ setSettings: { id: string } }>> => graphql(account, SET_ORGANIZATION_SETTINGS, { id, value });
