/**
 * Innovation packs: deletion (innovation-pack knowledge IPK-06, IPK-08; platform roles spec 027 A8).
 *
 * The rule: the account's admins and Platform Content Full Access can delete a pack; Platform Support and every
 * other platform role cannot. A pack takes its templates with it. A user cannot remove their own account while it
 * still hosts a pack.
 *
 * Phoenix: `deleteCatalogue(id)` (served since develop 78226a9). Every refusal is checked twice: the answer is
 * FORBIDDEN and the pack is still there. Every case works on a pack it creates.
 */
import {
  createInnovationPack,
  deleteCatalogue,
  errorCode,
  ParkMode,
  parkActor,
  PhoenixErrorCode,
  PlatformRole,
  readAuditEntries,
  readCatalogueView,
  TestUser,
  TestUserManager,
  UniqueIDGenerator,
  type GraphqlActor,
  type TestUserAccount,
} from '@alkemio/tests-lib';
import { plainUser, platformUser, type Person } from '../_support/platform-users';
import { createGuidelinesTemplate, readTemplateById } from '../templates/phoenix-templates.helpers';

const uid = () => `packdel${UniqueIDGenerator.getID()}`.toLowerCase();

let admin: TestUserAccount;

const newPackOn = async (account: string, actor: GraphqlActor = TestUser.GLOBAL_ADMIN) => {
  const res = await createInnovationPack(account, uid(), actor);
  expect(res.error, JSON.stringify(res.error)).toBeUndefined();
  return res.data!.createCatalogue.id;
};

const exists = async (id: string) => (await readCatalogueView(id, TestUser.GLOBAL_ADMIN)).data!.node !== null;

describe('Innovation pack - delete', () => {
  beforeAll(async () => {
    admin = (await TestUserManager.user(TestUser.GLOBAL_ADMIN)) as any;
  });

  describe('who may delete a pack', () => {
    // IPK-06 / 027 A8: support, and the roles that own other families, stay out of pack deletion.
    test.each([
      ['no platform role', []],
      ['Platform Support', [PlatformRole.SUPPORT]],
      ['Platform Resource Admin', [PlatformRole.RESOURCE_ADMIN]],
      ['Platform Users Admin', [PlatformRole.USERS_ADMIN]],
      ['Platform License Manager', [PlatformRole.LICENSE_MANAGER]],
    ])('a user with %s is refused and the pack stays', async (_label, roles) => {
      const pack = await newPackOn(admin.accountId);
      const user = roles.length ? await platformUser('packdel-role', ...roles) : await plainUser('packdel-plain');

      expect(errorCode(await deleteCatalogue(pack, user.actor))).toBe(PhoenixErrorCode.FORBIDDEN);
      expect(await exists(pack)).toBe(true);
    });

    test('an anonymous request is refused and the pack stays', async () => {
      const pack = await newPackOn(admin.accountId);
      expect((await deleteCatalogue(pack, 'anonymous')).error).toBeDefined();
      expect(await exists(pack)).toBe(true);
    });

    // IPK-06: content-full-access may delete any pack.
    test('Platform Content Full Access deletes a pack of an account that is not theirs', async () => {
      const pack = await newPackOn(admin.accountId);
      const contentAdmin = await platformUser('packdel-cfa', PlatformRole.CONTENT_FULL_ACCESS);

      const res = await deleteCatalogue(pack, contentAdmin.actor);
      expect(res.error, JSON.stringify(res.error)).toBeUndefined();
      expect(res.data!.deleteCatalogue.deletedId).toBe(pack);
      expect(await exists(pack)).toBe(false);
    });

    describe('a pack on a user account', () => {
      let owner: Person;

      beforeAll(async () => {
        // The beta-tester role gives the account its pack allowance (ENT-15).
        owner = await platformUser('packdel-owner', PlatformRole.FEATURE_BETA_TESTER);
      });

      // IPK-06: the account's admin deletes their own pack.
      test('its owner deletes it', async () => {
        const pack = await newPackOn(owner.accountId, owner.actor);
        const view = (await readCatalogueView(pack, owner.actor)).data!.node as any;
        expect(view.can).toEqual({ update: true, delete: true });

        expect((await deleteCatalogue(pack, owner.actor)).error).toBeUndefined();
        expect(await exists(pack)).toBe(false);
      });

      // IPK-05/IPK-06: support never reaches a pack owned by a user.
      test('Platform Support is refused and the pack stays', async () => {
        const pack = await newPackOn(owner.accountId, owner.actor);
        const support = await platformUser('packdel-sup', PlatformRole.SUPPORT);
        expect(errorCode(await deleteCatalogue(pack, support.actor))).toBe(PhoenixErrorCode.FORBIDDEN);
        expect(await exists(pack)).toBe(true);
      });

      test('another user with the same allowance is refused and the pack stays', async () => {
        const pack = await newPackOn(owner.accountId, owner.actor);
        const other = await platformUser('packdel-other', PlatformRole.FEATURE_BETA_TESTER);
        expect(errorCode(await deleteCatalogue(pack, other.actor))).toBe(PhoenixErrorCode.FORBIDDEN);
        expect(await exists(pack)).toBe(true);
      });

      // ENT-15: the allowance counts packs that exist; a deleted pack frees its place.
      test('deleting a pack frees its place in the allowance', async () => {
        const full = await platformUser('packdel-full', PlatformRole.FEATURE_BETA_TESTER);
        const packs: string[] = [];
        // Fill the allowance until the server refuses.
        for (let i = 0; i < 10; i++) {
          const res = await createInnovationPack(full.accountId, uid(), full.actor);
          if (res.error) {
            expect(errorCode(res)).toBe(PhoenixErrorCode.ENTITLEMENT);
            break;
          }
          packs.push(res.data!.createCatalogue.id);
        }
        expect(packs.length).toBeGreaterThan(0);
        expect(packs.length).toBeLessThan(10);

        expect((await deleteCatalogue(packs[0], full.actor)).error).toBeUndefined();
        const again = await createInnovationPack(full.accountId, uid(), full.actor);
        expect(again.error, JSON.stringify(again.error)).toBeUndefined();
      });
    });
  });

  describe('what a deletion does', () => {
    test('a deleted pack cannot be deleted again and an unknown id is not found', async () => {
      const pack = await newPackOn(admin.accountId);
      expect((await deleteCatalogue(pack, TestUser.GLOBAL_ADMIN)).error).toBeUndefined();
      expect(errorCode(await deleteCatalogue(pack, TestUser.GLOBAL_ADMIN))).toBe(PhoenixErrorCode.NOT_FOUND);
      expect(errorCode(await deleteCatalogue('00000000-0000-7000-8000-000000000000', TestUser.GLOBAL_ADMIN))).toBe(
        PhoenixErrorCode.NOT_FOUND,
      );
    });

    // IPK-06: the pack's templates go with it.
    test("the pack's templates are deleted with it", async () => {
      const pack = await newPackOn(admin.accountId);
      const created = await createGuidelinesTemplate(pack, uid(), TestUser.GLOBAL_ADMIN);
      expect(created.error, JSON.stringify(created.error)).toBeUndefined();
      const template = (created.data as any).createTemplate.node.id as string;
      expect(template).toBeTruthy();
      expect(((await readCatalogueView(pack, TestUser.GLOBAL_ADMIN)).data!.node as any).templateCount).toBe(1);
      expect((await readTemplateById(template, TestUser.GLOBAL_ADMIN)).data.node).not.toBeNull();

      expect((await deleteCatalogue(pack, TestUser.GLOBAL_ADMIN)).error).toBeUndefined();

      // A read of the deleted template answers an error or no node; either way it is no longer there.
      const after = await readTemplateById(template, TestUser.GLOBAL_ADMIN);
      expect(after.data?.node ?? null).toBeNull();
    });

    // IPK-08: owned records are never dropped silently.
    test('a user cannot remove their own account while it hosts a pack, and can once the pack is gone', async () => {
      const owner = await platformUser('packdel-scrub', PlatformRole.FEATURE_BETA_TESTER);
      const pack = await newPackOn(owner.accountId, owner.actor);

      expect(errorCode(await parkActor(owner.id, ParkMode.Scrub, owner.actor))).toBe('ACCOUNT_DELETION_BLOCKED');
      expect(await exists(pack)).toBe(true);

      expect((await deleteCatalogue(pack, owner.actor)).error).toBeUndefined();
      const removed = await parkActor(owner.id, ParkMode.Scrub, owner.actor);
      expect(removed.error, JSON.stringify(removed.error)).toBeUndefined();
    });
  });

  // IPK-06: "Only a deletion by a platform role is written to the audit trail."
  test('a deletion by a platform role is written to the audit trail', async () => {
    const pack = await newPackOn(admin.accountId);
    const contentAdmin = await platformUser('packdel-audit', PlatformRole.CONTENT_FULL_ACCESS);
    const reader = await platformUser('packdel-reader', PlatformRole.AUDIT_READER);
    expect((await deleteCatalogue(pack, contentAdmin.actor)).error).toBeUndefined();

    const rows = (await readAuditEntries({ subject: pack }, reader.actor)).data!.auditEntries.edges.map(e => e.node);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ category: 'platform_resource', outcome: 'completed', initiator: { id: contentAdmin.id } });
  });

  test("an owner's deletion of their own pack is not written to the audit trail", async () => {
    const owner = await platformUser('packdel-own-audit', PlatformRole.FEATURE_BETA_TESTER);
    const reader = await platformUser('packdel-reader2', PlatformRole.AUDIT_READER);
    const pack = await newPackOn(owner.accountId, owner.actor);
    expect((await deleteCatalogue(pack, owner.actor)).error).toBeUndefined();

    const rows = (await readAuditEntries({ subject: pack }, reader.actor)).data!.auditEntries.edges.map(e => e.node);
    expect(rows).toEqual([]);
  });
});
