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
