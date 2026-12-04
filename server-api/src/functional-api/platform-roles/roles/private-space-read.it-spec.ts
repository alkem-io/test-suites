import { describe, expect, inject, test } from 'vitest';
import { execute } from '@alkemio/tests-lib';
import { PLATFORM_ROLES } from '../capabilities.data';
import type { PlatformRole } from '../capabilities.data';
import type { PhoenixFixtures } from '../_support/global-setup';

/**
 * A14 on Phoenix, as reads. There is no admin space-visibility write route on Phoenix (see `GROUP_GAPS.A14`), but
 * which platform roles may READ a private space they are no member of is observable: each single-role user reads
 * `node(<private space>) { can { privileges } }` on a PRIVATE space made by the admin persona (support flag off).
 *
 * - Platform Content Full Access: READ (full CRUD on all platform content).
 * - Platform Resource Admin: READ (and the transfer privileges) — it must see what it moves.
 * - Platform License Manager: READ_LICENSE only, never READ.
 * - Every other role: no READ (a private space shows its face only: READ_META, APPLY).
 *
 * Platform Spaces Reader cannot be seeded on Phoenix (PHOENIX DEFECT, see global-setup.ts) and is skipped.
 */
const READERS: ReadonlySet<PlatformRole> = new Set(['PLATFORM_CONTENT_FULL_ACCESS', 'PLATFORM_RESOURCE_ADMIN']);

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
    if (role === 'PLATFORM_SPACES_READER') {
      // PHOENIX DEFECT: the role cannot be granted (service-profile marker unwritable, see global-setup.ts).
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
