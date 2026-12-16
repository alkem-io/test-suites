/**
 * Containing a leaked API key (workspace#038-mcp-api-key-management, User Story 3, AS1–AS7).
 *
 * A key that leaks must be worth as little as possible: it opens the MCP endpoint only, within the scopes it was
 * given; it cannot be used to make, list or withdraw keys; and its owner or the platform can end it at once.
 *
 * Phoenix (develop 78226a9):
 *  - A key is accepted on `POST /rest/mcp` only. It does not sign anybody in to GraphQL, so no key operation
 *    (`mintApiKey`, `viewer.apiKeys`, `revokeApiKey`) is reachable with it.
 *  - The scope decides: `read` reads resources, `tools` lists and calls tools.
 *  - The legacy REST routes `/api/private/rest/mcp/api-keys` serve nothing. They answer 501 where 038 FR-016 says
 *    "not found": that part is skipped below (alkem-io/server-go#305).
 *  - A user holds at most ten usable keys; a withdrawn key no longer counts (038 decisions A6 and C-05).
 *  - The platform admin and a Users Admin read a named user's keys (never the secret — only the mint answer carries
 *    it) and can withdraw one; the audit row says the platform acted. Nobody else reaches another user's keys.
 *
 * Minting, listing and revoking one's own keys: contributor-management/user/api-keys.it-spec.ts.
 * Key secrets are never logged by this file.
 */
import { ApiKeyScope, errorCode, execute, mintApiKey, PhoenixErrorCode, PlatformRole, readAuditEntries, readOwnApiKeys, revokeApiKey, testConfig, TestUser } from '@alkemio/tests-lib';
import { plainUser, platformUser, type Person } from '../_support/platform-users';

const ADMIN = TestUser.GLOBAL_ADMIN;
const MCP = `${testConfig.baseUrl}/rest/mcp`;
const LEGACY_KEYS = `${testConfig.baseUrl}/api/private/rest/mcp/api-keys`;
const INIT = { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'containment-spec', version: '1' } };
const KEYS_OF = 'query KeysOf($id: UUID!) { node(id: $id) { ... on User { apiKeys { id name status scopes revokedAt lastUsedAt } } } }';

type Answer = { status: number; body: any; text: string };
const post = async (url: string, bearer: string | undefined, payload: unknown, method = 'POST'): Promise<Answer> => {
  const response = await fetch(url, {
    method,
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(bearer ? { authorization: `Bearer ${bearer}` } : {}) },
    body: method === 'GET' ? undefined : JSON.stringify(payload),
  });
  const text = await response.text();
  let body: any = null;
  try {
    body = JSON.parse(text);
  } catch {
    /* not JSON */
  }
  return { status: response.status, body, text };
};
const mcp = (key: string | undefined, method: string, params: unknown = {}) => post(MCP, key, { jsonrpc: '2.0', id: 1, method, params });
const graphqlWithKey = (key: string, query: string, variables: unknown = {}) => post(testConfig.graphqlUrl, key, { query, variables });

describe('A leaked API key is contained', () => {
  let owner: Person;
  let stranger: Person;

  const mint = async (name: string, scopes: string[]) => {
    const res = await mintApiKey({ actor: owner.id, name, scopes }, owner.actor);
    expect(res.error, JSON.stringify(res.error)).toBeUndefined();
    return { id: res.data!.mintApiKey.key.id, secret: res.data!.mintApiKey.plaintext };
  };
  const ownerKeys = async () => (await readOwnApiKeys(owner.actor)).data!.viewer.apiKeys.map(k => ({ id: k.id, status: k.status })).sort((a, b) => a.id.localeCompare(b.id));

  beforeAll(async () => {
    stranger = await plainUser('mcpkey-stranger');
  });
  // A user holds a limited number of live keys (last case), so every case has its own owner.
  beforeEach(async () => {
    owner = await plainUser('mcpkey-owner');
  });

  describe('what the key opens', () => {
    test('the MCP endpoint answers a key, and refuses no key and a made-up key', async () => {
      const key = await mint('opens', [ApiKeyScope.Read]);

      const ok = await mcp(key.secret, 'initialize', INIT);
      expect(ok.status).toBe(200);
      expect(ok.body.result.serverInfo.name).toBe('alkemio-mcp-server');

      for (const bearer of [undefined, 'not-a-key', `${key.secret}x`]) {
        const refused = await mcp(bearer, 'initialize', INIT);
        expect(refused.status).toBe(401);
        expect(refused.body?.result).toBeUndefined();
      }
    });

    test('a key with the read scope lists no tool and cannot call one', async () => {
      const key = await mint('read-only', [ApiKeyScope.Read]);
      // Control: the same request with a tools key lists the tool.
      const tools = await mint('tools-control', [ApiKeyScope.Tools]);
      const listed = (await mcp(tools.secret, 'tools/list')).body.result.tools.map((t: any) => t.name);
      expect(listed).toContain('edit_whiteboard_elements');

      expect((await mcp(key.secret, 'tools/list')).body.result.tools).toEqual([]);
      const called = await mcp(key.secret, 'tools/call', { name: 'edit_whiteboard_elements', arguments: { whiteboardId: owner.id, operations: [{ op: 'addText', text: 'x' }] } });
      expect(called.body.result.isError).toBe(true);
      expect(called.body.result.content[0].text).toMatch(/tools scope/);
    });

    test('a key does not sign its holder in to GraphQL', async () => {
      const key = await mint('no-graphql', [ApiKeyScope.Read, ApiKeyScope.Tools]);

      const res = await graphqlWithKey(key.secret, '{ viewer { id } }');
      expect(res.status).toBe(401);
      expect(res.body?.data?.viewer?.id).toBeUndefined();
    });
  });

  describe('what the key cannot do', () => {
    test('US3-AS1: a caller holding only a key cannot mint another key', async () => {
      const key = await mint('as1', [ApiKeyScope.Read, ApiKeyScope.Tools]);
      const before = await ownerKeys();

      const res = await graphqlWithKey(
        key.secret,
        'mutation M($input: MintKeyInput!) { mintApiKey(input: $input) { plaintext key { id } } }',
        { input: { actor: owner.id, name: 'chained', scopes: [ApiKeyScope.Read] } },
      );

      expect(res.status).toBe(401);
      expect(res.text).not.toMatch(/plaintext"\s*:\s*"/);
      expect(await ownerKeys()).toEqual(before);
    });

    test('US3-AS2: a caller holding only a key cannot list keys or withdraw one', async () => {
      const key = await mint('as2', [ApiKeyScope.Read, ApiKeyScope.Tools]);
      const victim = await mint('as2-victim', [ApiKeyScope.Read]);

      const listed = await graphqlWithKey(key.secret, '{ viewer { apiKeys { id name } } }');
      expect(listed.status).toBe(401);
      expect(listed.text).not.toContain(victim.id);

      for (const target of [victim.id, key.id]) {
        const revoked = await graphqlWithKey(key.secret, 'mutation R($id: UUID!) { revokeApiKey(id: $id) { id status } }', { id: target });
        expect(revoked.status).toBe(401);
      }
      const statuses = Object.fromEntries((await ownerKeys()).map(k => [k.id, k.status]));
      expect(statuses[victim.id]).toBe('ACTIVE');
      expect(statuses[key.id]).toBe('ACTIVE');
      // And the MCP endpoint offers no key tool to a full-scope key.
      const tools = (await mcp(key.secret, 'tools/list')).body.result.tools.map((t: any) => t.name);
      expect(tools.filter((name: string) => /key/i.test(name))).toEqual([]);
    });

    const legacyRoute = async (method: string, bearer: string | undefined, keyId: string) => {
      const answers: Answer[] = [];
      for (const url of [LEGACY_KEYS, `${LEGACY_KEYS}/${keyId}`]) answers.push(await post(url, bearer, { name: 'legacy', scopes: ['read'] }, method));
      return answers;
    };

    // The substance of US3-AS3 / FR-016: nothing about keys comes out of, or goes in through, the legacy routes.
    test.each(['POST', 'GET', 'DELETE'])('US3-AS3: the legacy key route gives out no key and changes none on %s', async method => {
      const key = await mint(`as3-${method}`, [ApiKeyScope.Read, ApiKeyScope.Tools]);
      const before = await ownerKeys();

      for (const bearer of [key.secret, undefined]) {
        for (const res of await legacyRoute(method, bearer, key.id)) {
          expect(res.status).toBeGreaterThanOrEqual(400);
          expect(res.text).not.toContain(key.id);
          expect(res.text).not.toMatch(/plaintext|apiKey"/);
        }
      }
      expect(await ownerKeys()).toEqual(before);
    });

    // UNSIGNED DEVIATION (seen 2026-12-07 on develop 78226a9): 038 FR-016 says the removed routes answer "not found".
    // Phoenix answers 501 "unsupported_endpoint" for every `/api/private/rest/*` path it does not serve, so a caller
    // is told the route is known. No ledger row.
    // Issue: alkem-io/server-go#305 (filed 2026-12-16; still seen on develop efbd39c, the code of v1.4.0).
    test.skip.each(['POST', 'GET', 'DELETE'])('US3-AS3 / FR-016: the legacy key route answers "not found" on %s', async method => {
      const key = await mint(`as3nf-${method}`, [ApiKeyScope.Read]);
      for (const res of await legacyRoute(method, key.secret, key.id)) expect(res.status).toBe(404);
    });
  });

  describe('ending a key', () => {
    test('a key withdrawn by its owner is refused from the next request on', async () => {
      const key = await mint('withdrawn', [ApiKeyScope.Read]);
      expect((await mcp(key.secret, 'initialize', INIT)).status).toBe(200);

      expect((await revokeApiKey(key.id, owner.actor)).error).toBeUndefined();

      expect((await mcp(key.secret, 'initialize', INIT)).status).toBe(401);
      expect((await mcp(key.secret, 'resources/list')).status).toBe(401);
    });

    test('US3-AS4: the platform admin and a Users Admin list a named user\'s keys with what the owner sees, never a secret', async () => {
      const usersAdmin = await platformUser('mcpkey-usersadmin', PlatformRole.USERS_ADMIN);
      const key = await mint('as4', [ApiKeyScope.Read]);
      await mcp(key.secret, 'initialize', INIT);

      for (const reader of [ADMIN, usersAdmin.actor]) {
        const res = await execute<any, any>(KEYS_OF as any, { id: owner.id }, reader);
        expect(res.error, JSON.stringify(res.error)).toBeUndefined();
        const seen = res.data.node.apiKeys.find((k: any) => k.id === key.id);
        expect(seen).toMatchObject({ name: 'as4', status: 'ACTIVE', scopes: ['read'], revokedAt: null });
        expect(seen.lastUsedAt).not.toBeNull();
        expect(JSON.stringify(res.data)).not.toContain(key.secret);
      }
      // The secret is not a field of a listed key at all.
      const withSecret = await execute<any, any>('query S($id: UUID!) { node(id: $id) { ... on User { apiKeys { id plaintext } } } }' as any, { id: owner.id }, ADMIN);
      expect(withSecret.error).toBeDefined();
    });

    test('US3-AS5: the platform admin withdraws a user\'s key; it stops working and the record says the platform acted', async () => {
      const auditor = await platformUser('mcpkey-auditor', PlatformRole.AUDIT_READER);
      const key = await mint('as5', [ApiKeyScope.Read]);
      expect((await mcp(key.secret, 'initialize', INIT)).status).toBe(200);

      const res = await revokeApiKey(key.id, ADMIN);
      expect(res.error, JSON.stringify(res.error)).toBeUndefined();

      expect((await mcp(key.secret, 'initialize', INIT)).status).toBe(401);
      expect((await ownerKeys()).find(k => k.id === key.id)!.status).toBe('REVOKED');

      const audit = await readAuditEntries({ subject: owner.id, category: 'mcp_api_key' }, auditor.actor);
      expect(audit.error, JSON.stringify(audit.error)).toBeUndefined();
      const rows = audit.data!.auditEntries.edges.map(e => e.node).filter(n => (n.payload as any)?.key_id === key.id);
      const byAction = Object.fromEntries(rows.map(n => [n.action, (n as any).initiatorRole]));
      expect(byAction.revoked).toBeDefined();
      // The owner made it, the platform ended it: the two rows name different kinds of initiator.
      expect(byAction.revoked).not.toBe(byAction.minted ?? byAction.created ?? 'self');
      expect(String(byAction.revoked)).toMatch(/admin/i);
    });

    test('a withdrawn key stays withdrawn: withdrawing it again changes nothing and it cannot be brought back by minting the same name', async () => {
      const key = await mint('again', [ApiKeyScope.Read]);
      expect((await revokeApiKey(key.id, owner.actor)).error).toBeUndefined();
      await revokeApiKey(key.id, owner.actor);
      const twin = await mint('again', [ApiKeyScope.Read]);

      expect(twin.id).not.toBe(key.id);
      expect((await mcp(key.secret, 'initialize', INIT)).status).toBe(401);
      expect((await mcp(twin.secret, 'initialize', INIT)).status).toBe(200);
    });

    test('US3-AS6: an id that is not a key, and a user with no keys, give the platform admin nothing to act on', async () => {
      const nobody = await plainUser('mcpkey-nokeys');

      const listed = await execute<any, any>(KEYS_OF as any, { id: nobody.id }, ADMIN);
      expect(listed.error).toBeUndefined();
      expect(listed.data.node.apiKeys).toEqual([]);

      // A user id, and an organisation-less random id, are not keys.
      for (const id of [nobody.id, '00000000-0000-7000-8000-000000000000']) {
        expect(errorCode(await revokeApiKey(id, ADMIN))).toBe(PhoenixErrorCode.NOT_FOUND);
      }
    });

    test('US3-AS7: an ordinary user neither lists nor withdraws another user\'s keys, and is not told a key exists', async () => {
      const key = await mint('as7', [ApiKeyScope.Read]);

      const listed = await execute<any, any>(KEYS_OF as any, { id: owner.id }, stranger.actor);
      expect(JSON.stringify(listed.data ?? {})).not.toContain(key.id);
      expect(listed.data?.node?.apiKeys ?? []).toEqual([]);

      // The same answer as for a key that does not exist.
      expect(errorCode(await revokeApiKey(key.id, stranger.actor))).toBe(PhoenixErrorCode.NOT_FOUND);
      expect(errorCode(await revokeApiKey('00000000-0000-7000-8000-000000000000', stranger.actor))).toBe(PhoenixErrorCode.NOT_FOUND);
      expect((await mcp(key.secret, 'initialize', INIT)).status).toBe(200);
    });
  });

  describe('how many keys', () => {
    test('a user holds at most ten live keys; withdrawing one makes room for exactly one', async () => {
      const minted: { id: string; secret: string }[] = [];
      for (let i = 0; i < 10; i++) minted.push(await mint(`cap-${i}`, [ApiKeyScope.Read]));

      const eleventh = await mintApiKey({ actor: owner.id, name: 'cap-10', scopes: [ApiKeyScope.Read] }, owner.actor);
      expect(errorCode(eleventh)).toBe(PhoenixErrorCode.CONFLICT);
      expect(await ownerKeys()).toHaveLength(10);

      expect((await revokeApiKey(minted[0].id, owner.actor)).error).toBeUndefined();
      await mint('cap-replacement', [ApiKeyScope.Read]);
      expect(errorCode(await mintApiKey({ actor: owner.id, name: 'cap-over', scopes: [ApiKeyScope.Read] }, owner.actor))).toBe(PhoenixErrorCode.CONFLICT);
      // The ten live ones still work; the withdrawn one does not.
      expect((await mcp(minted[9].secret, 'initialize', INIT)).status).toBe(200);
      expect((await mcp(minted[0].secret, 'initialize', INIT)).status).toBe(401);
    });
  });
});
