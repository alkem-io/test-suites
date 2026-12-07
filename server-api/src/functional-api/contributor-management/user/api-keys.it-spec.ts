/**
 * API keys (workspace#038 MCP API key lifecycle): a user mints, lists and revokes their own keys.
 *
 * Phoenix: `mintApiKey(input: { actor, name, scopes, expiresAt })`, `viewer.apiKeys`, `revokeApiKey(id)` (served since
 * develop 78226a9). Keys are the user's own: nobody mints a key for someone else, a platform admin included (confirmed
 * as intended by the QA lead, 2026-12-07). Every case runs on a throwaway user.
 */
import {
  ApiKeyScope,
  errorCode,
  mintApiKey,
  PhoenixErrorCode,
  readOwnApiKeys,
  registerTestUser,
  revokeApiKey,
  TestUser,
  type TestUserAccount,
} from '@alkemio/tests-lib';

let owner: TestUserAccount;
let other: TestUserAccount;
let ownerActor: { session: TestUserAccount['session'] };

const ownKeys = async () => (await readOwnApiKeys(ownerActor)).data!.viewer.apiKeys;

describe('API keys', () => {
  beforeAll(async () => {
    owner = await registerTestUser({ prefix: 'apikey-owner' });
    other = await registerTestUser({ prefix: 'apikey-other' });
    ownerActor = { session: owner.session };
  });

  test('a user mints a key: the secret is returned once and the key is listed as active', async () => {
    const res = await mintApiKey({ actor: owner.id, name: 'first key', scopes: [ApiKeyScope.Read] }, ownerActor);
    expect(res.error, JSON.stringify(res.error)).toBeUndefined();
    const { key, plaintext } = res.data!.mintApiKey;
    expect(plaintext.length).toBeGreaterThan(20);
    expect(key).toMatchObject({ name: 'first key', scopes: [ApiKeyScope.Read], status: 'ACTIVE', expiresAt: null });

    const listed = (await ownKeys()).find(k => k.id === key.id);
    expect(listed).toMatchObject({ name: 'first key', status: 'ACTIVE' });
    // The list never carries the secret.
    expect(JSON.stringify(await ownKeys())).not.toContain(plaintext);
  });

  test('a key can carry both scopes and an end date', async () => {
    const expiresAt = new Date(Date.now() + 24 * 3600 * 1000).toISOString();
    const res = await mintApiKey({ actor: owner.id, name: 'two scopes', scopes: [ApiKeyScope.Read, ApiKeyScope.Tools], expiresAt }, ownerActor);
    expect(res.error, JSON.stringify(res.error)).toBeUndefined();
    expect(res.data!.mintApiKey.key.scopes).toEqual([ApiKeyScope.Read, ApiKeyScope.Tools]);
    expect(new Date(res.data!.mintApiKey.key.expiresAt as string).getTime()).toBe(new Date(expiresAt).getTime());
  });

  test.each`
    what                       | input
    ${'an unknown scope'}      | ${{ name: 'bad scope', scopes: ['admin'] }}
    ${'no scope'}              | ${{ name: 'no scope', scopes: [] }}
    ${'an empty name'}         | ${{ name: ' ', scopes: ['read'] }}
    ${'a name over 128 chars'} | ${{ name: 'x'.repeat(129), scopes: ['read'] }}
    ${'an end date in the past'} | ${{ name: 'expired', scopes: ['read'], expiresAt: '2020-01-01T00:00:00Z' }}
  `('a key with $what is refused', async ({ input }) => {
    const before = (await ownKeys()).length;
    expect(errorCode(await mintApiKey({ actor: owner.id, ...input }, ownerActor))).toBe(PhoenixErrorCode.VALIDATION);
    expect((await ownKeys()).length).toBe(before);
  });

  test('a revoked key is no longer active', async () => {
    const minted = await mintApiKey({ actor: owner.id, name: 'to revoke', scopes: [ApiKeyScope.Read] }, ownerActor);
    const id = minted.data!.mintApiKey.key.id;
    const res = await revokeApiKey(id, ownerActor);
    expect(res.error, JSON.stringify(res.error)).toBeUndefined();
    expect(res.data!.revokeApiKey).toEqual({ id, status: 'REVOKED' });
    const listed = (await ownKeys()).find(k => k.id === id);
    expect(listed?.status ?? 'REVOKED').toBe('REVOKED');
  });

  test('nobody mints a key for another user — a platform admin included', async () => {
    expect(errorCode(await mintApiKey({ actor: owner.id, name: 'by other', scopes: [ApiKeyScope.Read] }, { session: other.session }))).toBe(
      PhoenixErrorCode.FORBIDDEN
    );
    expect(errorCode(await mintApiKey({ actor: owner.id, name: 'by admin', scopes: [ApiKeyScope.Read] }, TestUser.GLOBAL_ADMIN))).toBe(
      PhoenixErrorCode.FORBIDDEN
    );
    expect((await ownKeys()).map(k => k.name)).not.toEqual(expect.arrayContaining(['by other', 'by admin']));
  });

  test("a user cannot revoke another user's key, and does not see it", async () => {
    const minted = await mintApiKey({ actor: owner.id, name: 'not yours', scopes: [ApiKeyScope.Read] }, ownerActor);
    const id = minted.data!.mintApiKey.key.id;
    expect((await revokeApiKey(id, { session: other.session })).error).toBeDefined();
    expect((await ownKeys()).find(k => k.id === id)?.status).toBe('ACTIVE');
    expect((await readOwnApiKeys({ session: other.session })).data!.viewer.apiKeys.map(k => k.id)).not.toContain(id);
  });

  test('an anonymous request cannot mint a key', async () => {
    expect((await mintApiKey({ actor: owner.id, name: 'anonymous', scopes: [ApiKeyScope.Read] }, 'anonymous')).error).toBeDefined();
  });
});
