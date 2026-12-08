/**
 * AR2, the platform-wide half (workspace#027 SC-015: "zero false positives — no category writes the actor into the
 * subject as a placeholder"): an operational action with NO user subject must not show up as self-affecting on the
 * operator who ran it.
 *
 * Phoenix: the operational action is `ops(command: "reindex")` (PLATFORM_OPERATIONS_ADMIN), which audits the
 * operator's request and, where a search engine is attached, queues a rebuild of the search index through the shared
 * outbox. ON DEMAND ONLY (project `platform-roles-exclusive`) for that reason. The safe-beside-other-tests half — an
 * Operations Admin inspecting access on the platform — is in ../audit-records.it-spec.ts.
 */
import { describe, expect, test } from 'vitest';
import { execute, PlatformRole as Role, readPlatformConfig, TestUser } from '@alkemio/tests-lib';
import { platformUser } from '../../_support/platform-users';
import { auditTrail } from '../_support/audit-assertions';

const OPS = 'mutation PlatformWideReindex($command: String!) { ops(command: $command) { command ok auditEntryId } }';
type Ops = { ops: { command: string; ok: boolean; auditEntryId: string } };

describe('AR2.self-affecting-predicate — platform-wide action', () => {
  test('negative: a platform-wide reindex writes nothing onto the trail of the operator who ran it', async () => {
    const platformId = (await readPlatformConfig(TestUser.GLOBAL_ADMIN)).data!.config.platformId;
    // A throwaway operator: the request sits on this user's record only, never on a shared role user's.
    const operator = await platformUser('pr-ar2-reindex', Role.OPERATIONS_ADMIN);
    const before = await auditTrail({ subject: operator.id });

    const res = await execute<Ops, { command: string }>(OPS, { command: 'reindex' }, operator.actor);
    expect(res.error, JSON.stringify(res.error)).toBeUndefined();

    // Control: the request was recorded, as this operator's, about the platform.
    const made = await auditTrail({ initiator: operator.id });
    expect(made.map(entry => [entry.id, entry.category, entry.action, entry.subjectId])).toEqual([
      [res.data!.ops.auditEntryId, 'platform_operations', 'reindex', platformId],
    ]);

    // Nothing landed on the operator's own trail, and the self-affecting predicate returns nothing.
    expect(await auditTrail({ subject: operator.id })).toEqual(before);
    expect(await auditTrail({ subject: operator.id, initiator: operator.id })).toEqual([]);
  });
});
