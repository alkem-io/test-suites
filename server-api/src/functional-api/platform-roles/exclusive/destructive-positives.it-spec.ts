/**
 * The positives the normal project must never run: each one acts on the whole platform or on a singleton. Project
 * `platform-roles-exclusive` — on demand only (`pnpm test:platform-roles:exclusive`), on a stack nobody else is
 * using, never part of the nightly. Serial by construction: one file, and the project disables file parallelism.
 *
 * Phoenix: a capability runs when `_support/phoenix-invocations.ts` has an entry for it — the same call the role
 * files use for its negatives, made here as the role's single-role user and followed by the entry's `verify`. On
 * develop d455e66 that is one capability: A11.adminSearchIngestFromScratch, `ops(command: "reindex")`, which rebuilds
 * the search index through the shared outbox. The other thirteen (authorization and license resets, prune, the
 * content and Matrix migrations) have no Phoenix surface — `GROUP_GAPS.A3` / `GROUP_GAPS.A11` — and stay skipped
 * under their own titles.
 *
 * `PLATFORM_ROLES_EXCLUSIVE_SKIP=A11.adminSearchIngestFromScratch,…` leaves named capabilities out, visibly.
 */
import { describe, expect, test } from 'vitest';
import { allowedRoles, CAPABILITIES } from '../capabilities.data';
import { PHOENIX_INVOCATIONS } from '../_support/phoenix-invocations';
import type { PhoenixCall } from '../_support/phoenix-invocations';
import type { PlatformRole } from '../capabilities.data';
import { auditTrail } from '../_support/audit-assertions';
import { roleUser, roleUserId, unseeded } from '../lists-audit.support';

/**
 * What a passing positive must observe beyond "no error", where the shared invocation carries no `verify` of its own
 * (its entry exists for the negatives of the role files).
 */
const VERIFY: Record<string, (call: PhoenixCall, role: PlatformRole) => Promise<void>> = {
  // The request is accepted and audited as this operator's, about the platform. `ok` says whether a search engine is
  // attached to the stack (false on the local stack, seen 2026-12-08 on develop d455e66), so it is not asserted.
  'A11.adminSearchIngestFromScratch': async (call, role) => {
    const { ops } = call.result.data as { ops: { command: string; auditEntryId: string } };
    expect(ops.command).toBe('reindex');
    const recorded = (await auditTrail({ initiator: roleUserId(role), category: 'platform_operations' })).find(entry => entry.id === ops.auditEntryId);
    expect(recorded).toMatchObject({ action: 'reindex', initiator: { id: roleUserId(role) } });
  },
};

const exclusive = CAPABILITIES.filter(c => c.positive.status === 'exclusive');
const left = new Set(
  (process.env.PLATFORM_ROLES_EXCLUSIVE_SKIP ?? '')
    .split(',')
    .map(id => id.trim())
    .filter(Boolean)
);

describe('platform-wide positives', () => {
  for (const capability of exclusive) {
    describe(capability.id, () => {
      const invocation = PHOENIX_INVOCATIONS[capability.id];

      for (const role of allowedRoles(capability)) {
        // PHOENIX GAP (seen 2026-12-08 on develop d455e66): no Phoenix surface for this capability; the reason is
        // GROUP_GAPS[capability.group] in _support/phoenix-invocations.ts.
        if (!invocation) {
          test.skip(`positive: ${role} can`, () => {});
          continue;
        }
        test.skipIf(left.has(capability.id) || !!unseeded(role))(`positive: ${role} can`, async () => {
          const call = await invocation.call(roleUser(role), true);
          expect(call.result.error, JSON.stringify(call.result.error)).toBeUndefined();
          const verify = VERIFY[capability.id] ?? (invocation.verify ? (made: PhoenixCall) => invocation.verify!(made) : undefined);
          expect(verify, `${capability.id} must assert its success payload`).toBeTypeOf('function');
          await verify?.(call, role);
        });
      }
    });
  }
});
