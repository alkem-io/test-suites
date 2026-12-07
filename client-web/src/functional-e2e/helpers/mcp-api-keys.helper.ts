/**
 * PHOENIX GAP: Phoenix has no MCP API key surface — no `me.mcpApiKeys` read, no `mintMcpApiKey` /
 * `revokeMcpApiKey` mutation (phoenix/internal/adapter/graphql/schema/*.graphql has none), and no `/rest/mcp`
 * endpoint. The phoenix client's Security tab still sends the legacy `McpApiKeys.graphql` operations
 * (src/main/crdPages/topLevelPages/userPages/settings/security/useMcpApiKeys.ts), so the card cannot load either.
 *
 * The MCP key specs are skipped at describe level; these helpers keep their signatures so the specs compile and
 * throw if a walk ever reaches them before Phoenix serves the keys.
 */
const gap = (what: string): never => {
  throw new Error(`PHOENIX GAP: ${what} — Phoenix serves no MCP API keys`);
};

/** The ids of every MCP API key `email` holds right now. */
export async function listMcpKeyIds(email: string): Promise<Set<string>> {
  return gap(`listMcpKeyIds(${email})`);
}

/** Revokes every ACTIVE key of `email` minted by the spec (not in `preexisting`, named with one of `prefixes`). */
export async function revokeMintedMcpKeys(
  email: string,
  _prefixes: string[],
  _preexisting: ReadonlySet<string>
): Promise<void> {
  gap(`revokeMintedMcpKeys(${email})`);
}
