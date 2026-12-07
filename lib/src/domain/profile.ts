import { execute, type GraphqlResult } from '../client/graphql';
import type { GraphqlActor } from '../client/actor';

/**
 * A user's API keys for the MCP endpoint (`/rest/mcp`): the own-key listing and revoke. (Minting is left to the
 * page in the specs: the plaintext is shown once, there. `mintApiKey(input: MintKeyInput!)` is the mutation.)
 *
 * Phoenix serves them natively (phoenix internal/adapter/graphql/schema/actors.graphql `mintApiKey`, `revokeApiKey`,
 * `User.apiKeys`; viewer.graphql `Viewer.apiKeys`), and client-web's Security tab sends the same operations from
 * NativeMcpApiKeys.v2.graphql. The operations are plain documents, not generated ones, so this file needs no
 * `pnpm codegen` run.
 */

export type ApiKeyScope = 'read' | 'tools';
export type ApiKeyStatus = 'ACTIVE' | 'EXPIRED' | 'REVOKED';

export type ApiKey = {
  id: string;
  name: string;
  description: string | null;
  scopes: ApiKeyScope[];
  status: ApiKeyStatus;
  createdAt: string;
  expiresAt: string | null;
  revokedAt: string | null;
  lastUsedAt: string | null;
  lastUsedFromIp: string | null;
};

const API_KEY_FIELDS = 'id name description scopes status createdAt expiresAt revokedAt lastUsedAt lastUsedFromIp';

const OWN_API_KEYS = `query OwnApiKeys {
  viewer { id apiKeys { ${API_KEY_FIELDS} } }
}`;

export type OwnApiKeys = { viewer: { id: string; apiKeys: ApiKey[] } };

/** Every key `actor` holds, revoked and expired ones included. The plaintext is never part of a read. */
export const readOwnApiKeys = (actor: GraphqlActor): Promise<GraphqlResult<OwnApiKeys>> =>
  execute<OwnApiKeys>(OWN_API_KEYS, {}, actor);

const REVOKE_API_KEY = `mutation RevokeApiKey($id: UUID!) {
  revokeApiKey(id: $id) { ${API_KEY_FIELDS} }
}`;

/** Revokes a key as its owner; the key stays listed with status REVOKED. */
export const revokeApiKey = (id: string, actor: GraphqlActor): Promise<GraphqlResult<{ revokeApiKey: ApiKey }>> =>
  execute<{ revokeApiKey: ApiKey }, { id: string }>(REVOKE_API_KEY, { id }, actor);
