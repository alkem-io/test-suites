/**
 * Who may move an innovation pack to another account, per platform role, and what the target's allowance does
 * (account knowledge ACC-11, ACC-12, ACC-14; innovation-pack IPK-07; platform roles spec 027 A9).
 *
 * The rule: a transfer needs the right to offer on the current account and to accept on the target — the Platform
 * Resource Admin for any two accounts, or someone who is admin of both. The pack's owner, Platform Support and every
 * other platform role are refused and the pack stays where it was.
 *
 * Phoenix deviates on the allowance, and the deviation is signed (FC-D28): legacy did not look at the target's
 * licence (ACC-12, IPK-07), Phoenix refuses a transfer into an account that has no room for the pack.
 *
 * Phoenix: `transfer(id, account)`. That a transfer works at all, for each kind of resource, is in
 * transfer-resources.it-spec.ts. Every case here creates its own pack; a refusal is checked twice — the error code
 * and the pack's provider, which must still be the old host.
 */
import {
  createInnovationPack,
  createOrganization,
  errorCode,
  PhoenixErrorCode,
  PlatformRole,
  readAdminNode,
  readAuditEntries,
  readHostedOnAccount,
  readOwnAccountAllowance,
  TestUser,
  TestUserManager,
  transfer,
  UniqueIDGenerator,
  type GraphqlActor,
  type TestUserAccount,
} from '@alkemio/tests-lib';
import { plainUser, platformUser, type Person } from '../_support/platform-users';

const uid = () => `trp${UniqueIDGenerator.getID()}`.toLowerCase();
const PACK_ALLOWANCE = 'account-innovation-pack';

let admin: TestUserAccount;
let resourceAdmin: Person;
/** An account with room for packs (the beta-tester role carries the allowance, ENT-15). */
let roomy: Person;
/** An account with no pack allowance at all. */
let bare: Person;

const providerOf = async (pack: string): Promise<string> =>
  ((await readAdminNode(pack, TestUser.GLOBAL_ADMIN)).data!.node as any).host.id;

const newPackOn = async (account: string, actor: GraphqlActor = TestUser.GLOBAL_ADMIN) => {
  const res = await createInnovationPack(account, uid(), actor);
  expect(res.error, JSON.stringify(res.error)).toBeUndefined();
  return res.data!.createCatalogue.id;
};

const packAllowance = async (user: Person) =>
  (await readOwnAccountAllowance(user.actor)).data!.viewer!.account!.entitlements!.find(e => e.name === PACK_ALLOWANCE);

describe('Transfer innovation pack to Account', () => {
  beforeAll(async () => {
    admin = (await TestUserManager.user(TestUser.GLOBAL_ADMIN)) as any;
    resourceAdmin = await platformUser('trp-ra', PlatformRole.RESOURCE_ADMIN);
    roomy = await platformUser('trp-roomy', PlatformRole.FEATURE_BETA_TESTER);
    bare = await plainUser('trp-bare');
  });

  test('precondition: one target account has room for a pack and the other has no allowance', async () => {
    const room = await packAllowance(roomy);
    expect(room?.limit ?? 0).toBeGreaterThan(room?.usage ?? 0);
    expect((await packAllowance(bare))?.limit ?? 0).toBe(0);
  });

  describe('the Platform Resource Admin', () => {
    // 027 A9, ACC-11, ACC-12, IPK-04.
    test('moves a pack between two accounts that are not theirs; the provider follows', async () => {
      const pack = await newPackOn(admin.accountId);
      const before = (await packAllowance(roomy))!.usage ?? 0;

      const res = await transfer(pack, roomy.accountId, resourceAdmin.actor);
      expect(res.error, JSON.stringify(res.error)).toBeUndefined();

      expect(await providerOf(pack)).toBe(roomy.id);
      // The received pack counts against the receiver's allowance.
      expect((await packAllowance(roomy))!.usage).toBe(before + 1);
    });

    // Legacy "Global Admin transfer innovation pack from Organization account to User account".
    test('moves a pack from an organisation account to a user account', async () => {
      const org = await createOrganization({ displayName: uid() }, TestUser.GLOBAL_ADMIN);
      expect(org.error, JSON.stringify(org.error)).toBeUndefined();
      const orgId = org.data!.createOrganization.node.id;
      const orgAccount = ((await readHostedOnAccount(orgId, TestUser.GLOBAL_ADMIN)).data!.node as any).account.id as string;
      const pack = await newPackOn(orgAccount);
      expect(await providerOf(pack)).toBe(orgId);

      const res = await transfer(pack, roomy.accountId, resourceAdmin.actor);
      expect(res.error, JSON.stringify(res.error)).toBeUndefined();
      expect(await providerOf(pack)).toBe(roomy.id);
    });

    // FC-D28 (signed deviation from ACC-12 / IPK-07): the target must have room.
    test('is refused when the target account has no pack allowance; the pack stays', async () => {
      const pack = await newPackOn(admin.accountId);
      expect(errorCode(await transfer(pack, bare.accountId, resourceAdmin.actor))).toBe(PhoenixErrorCode.ENTITLEMENT);
      expect(await providerOf(pack)).toBe(admin.id);
    });

    // FC-D28: boundary — the last free place is accepted, one more is refused.
    test('fills the target up to its limit and is refused for one more', async () => {
      const target = await platformUser('trp-limit', PlatformRole.FEATURE_BETA_TESTER);
      const limit = (await packAllowance(target))!.limit!;
      expect(limit).toBeGreaterThan(0);

      for (let i = 0; i < limit; i++) {
        const pack = await newPackOn(admin.accountId);
        const res = await transfer(pack, target.accountId, resourceAdmin.actor);
        expect(res.error, `transfer ${i + 1} of ${limit}: ${JSON.stringify(res.error)}`).toBeUndefined();
      }
      expect((await packAllowance(target))!.usage).toBe(limit);

      const oneMore = await newPackOn(admin.accountId);
      expect(errorCode(await transfer(oneMore, target.accountId, resourceAdmin.actor))).toBe(PhoenixErrorCode.ENTITLEMENT);
      expect(await providerOf(oneMore)).toBe(admin.id);
    });

    // ACC-14: a transfer under a platform credential is recorded as "moved".
    test('leaves an audit row for the move', async () => {
      const pack = await newPackOn(admin.accountId);
      const reader = await platformUser('trp-audit', PlatformRole.AUDIT_READER);
      const receiver = await platformUser('trp-audit-recv1', PlatformRole.FEATURE_BETA_TESTER);
      expect((await transfer(pack, receiver.accountId, resourceAdmin.actor)).error).toBeUndefined();

      const rows = (await readAuditEntries({ subject: pack }, reader.actor)).data!.auditEntries.edges.map(e => e.node);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        category: 'platform_resource',
        action: 'resource_moved',
        outcome: 'completed',
        initiator: { id: resourceAdmin.id },
      });
    });

    // ACC-14: "moved", with the target account.
    test('the audit row names the target account', async () => {
      const pack = await newPackOn(admin.accountId);
      const reader = await platformUser('trp-audit2', PlatformRole.AUDIT_READER);
      // Own receiver: the shared one may be full by now (FC-D28), which would refuse the transfer.
      const receiver = await platformUser('trp-audit-recv', PlatformRole.FEATURE_BETA_TESTER);
      expect((await transfer(pack, receiver.accountId, resourceAdmin.actor)).error).toBeUndefined();
      const rows = (await readAuditEntries({ subject: pack }, reader.actor)).data!.auditEntries.edges.map(e => e.node);
      expect(JSON.stringify(rows[0].payload)).toContain(receiver.accountId);
    });
  });

  describe('every other platform role is refused and the pack stays', () => {
    // 027 A9: transfers are the Resource Admin's family. Legacy "Support Admin cannot transfer an innovation pack".
    test.each([
      ['Platform Support', PlatformRole.SUPPORT],
      ['Platform Content Full Access', PlatformRole.CONTENT_FULL_ACCESS],
      ['Platform Users Admin', PlatformRole.USERS_ADMIN],
      ['Platform License Manager', PlatformRole.LICENSE_MANAGER],
      ['Platform Operations Admin', PlatformRole.OPERATIONS_ADMIN],
    ])('%s', async (_label, role) => {
      const pack = await newPackOn(admin.accountId);
      const user = await platformUser('trp-role', role);
      // The target has room, so the refusal is about the role and nothing else.
      expect(errorCode(await transfer(pack, roomy.accountId, user.actor))).toBe(PhoenixErrorCode.FORBIDDEN);
      expect(await providerOf(pack)).toBe(admin.id);
    });

    test('an anonymous request', async () => {
      const pack = await newPackOn(admin.accountId);
      expect((await transfer(pack, roomy.accountId, 'anonymous')).error).toBeDefined();
      expect(await providerOf(pack)).toBe(admin.id);
    });
  });

  describe('the owner of a pack', () => {
    let owner: Person;

    beforeAll(async () => {
      owner = await platformUser('trp-owner', PlatformRole.FEATURE_BETA_TESTER);
    });

    // ACC-11: the owner may offer, but may not accept on an account they do not manage.
    test('BetaTester FAILS to transfer innovation pack from own account to another user account', async () => {
      const pack = await newPackOn(owner.accountId, owner.actor);
      expect(errorCode(await transfer(pack, roomy.accountId, owner.actor))).toBe(PhoenixErrorCode.FORBIDDEN);
      expect(await providerOf(pack)).toBe(owner.id);
    });

    // The refusal is about the right to accept, not about the allowance: the answer must not tell an owner whether
    // somebody else's account has room.
    test('BetaTester FAILS to transfer innovation pack from own account to another user account without valid entitlements', async () => {
      const pack = await newPackOn(owner.accountId, owner.actor);
      expect(errorCode(await transfer(pack, bare.accountId, owner.actor))).toBe(PhoenixErrorCode.FORBIDDEN);
      expect(await providerOf(pack)).toBe(owner.id);
    });

    // ACC-11: accept alone is not enough either.
    test('Registered user FAILS to transfer innovation pack from another account to its own account', async () => {
      const pack = await newPackOn(owner.accountId, owner.actor);
      expect(errorCode(await transfer(pack, roomy.accountId, roomy.actor))).toBe(PhoenixErrorCode.FORBIDDEN);
      expect(await providerOf(pack)).toBe(owner.id);
    });

    test('a transfer to the account the pack is already on changes nothing', async () => {
      // A fresh owner: the cases above used up this describe's owner's allowance.
      const same = await platformUser('trp-same', PlatformRole.FEATURE_BETA_TESTER);
      const pack = await newPackOn(same.accountId, same.actor);
      const before = (await packAllowance(same))!.usage;
      await transfer(pack, same.accountId, resourceAdmin.actor);
      expect(await providerOf(pack)).toBe(same.id);
      expect((await packAllowance(same))!.usage).toBe(before);
    });
  });

  describe('the allowance check and the licence manager', () => {
    // Seen in the server (internal/app/account_catalogues.go): a person who may manage the target's licence is let
    // through the allowance check. UNSIGNED: no rule in the knowledge base or in the ledger names this exception;
    // FC-D28 reads as "refused" without one. The case records the behaviour so a change shows up.
    test('a Resource Admin who is also License Manager moves a pack into an account with no allowance', async () => {
      const both = await platformUser('trp-ra-lm', PlatformRole.RESOURCE_ADMIN, PlatformRole.LICENSE_MANAGER);
      const target = await plainUser('trp-bare2');
      const pack = await newPackOn(admin.accountId);

      const res = await transfer(pack, target.accountId, both.actor);
      expect(res.error, JSON.stringify(res.error)).toBeUndefined();
      expect(await providerOf(pack)).toBe(target.id);
    });
  });
});
