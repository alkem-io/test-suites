import { describe, expect, inject, test } from 'vitest';
import { execute } from '@alkemio/tests-lib';
import { PLATFORM_ROLES } from '../capabilities.data';
import type { PlatformRole } from '../capabilities.data';
import type { PhoenixFixtures } from '../_support/global-setup';

/**
 * A14 / A16 on Phoenix, as reads: which platform roles may READ a private space they are no member of. Each role user
 * reads `node(<private space>) { can { privileges } }` on a PRIVATE space made by the admin persona (support flag off).
 *
 * - Platform Content Full Access: READ (full CRUD on all platform content).
 * - Platform Spaces Reader: READ (027 A16: it reads across all spaces).
 * - Platform Resource Admin: READ (and the transfer privileges) — it must see what it moves. That READ stops at the
 *   space: the content is not served to it (cell A16.createPlatformRolesAccess in its role file).
 * - Platform License Manager: READ_LICENSE only, never READ.
 * - Every other role: no READ (a private space shows its face only: READ_META, APPLY).
 *
 * Platform Spaces Reader runs as the service account Phoenix seeds at boot (see global-setup.ts); only if that account
 * cannot be used either is its case skipped.
 */
const READERS: ReadonlySet<PlatformRole> = new Set([
  'PLATFORM_CONTENT_FULL_ACCESS',
  'PLATFORM_RESOURCE_ADMIN',
  'PLATFORM_SPACES_READER',
]);

const privilegesOf = async (role: PlatformRole): Promise<string[]> => {
  const ctx = inject('platformRoles');
  const fx = ctx.fixtures.A8 as PhoenixFixtures;
  const result = await execute<{ node: { can: { privileges: string[] } } | null }, { id: string }>(
    'query($id: UUID!) { node(id: $id) { ... on Space { can { privileges } } } }',
    { id: fx.spaceId },
    { email: ctx.emails[role]! }
  );
  expect(result.error, JSON.stringify(result.error)).toBeUndefined();
  return result.data?.node?.can.privileges ?? [];
};

describe('A14.private-space-read', () => {
  for (const role of PLATFORM_ROLES) {
    if (!inject('platformRoles').emails[role]) {
      // The role has no user this run (`unseeded` in global-setup.ts says why).
      test.skip(`${role} reads a private space it is no member of`, () => {});
      continue;
    }
    const reads = READERS.has(role);
    test(`${role} ${reads ? 'reads' : 'does not read'} a private space it is no member of`, async () => {
      const privileges = await privilegesOf(role);
      expect(privileges).toContain('READ_META');
      if (reads) expect(privileges).toContain('READ');
      else expect(privileges).not.toContain('READ');
      if (role === 'PLATFORM_LICENSE_MANAGER') expect(privileges).toContain('READ_LICENSE');
    });
  }
});
