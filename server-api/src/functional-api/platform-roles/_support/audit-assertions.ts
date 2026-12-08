import { execute, type GraphqlActor, type GraphqlResult } from '@alkemio/tests-lib';
import { expect, inject } from 'vitest';
import { countFor, recordsFor } from './mcp-client';

// ---------------------------------------------------------------------------------------------------------------
// Phoenix: the audit trail is ONE query, `auditEntries(subject, initiator, category, from, to)`, readable with
// PLATFORM_AUDIT_READ only (Platform Audit Reader). The helpers below read it as the run's single-role Audit Reader.
// The legacy helpers further down (`expectRecorded`, `rejectedGrant`) read the legacy MCP tool with a bearer token
// and are kept only so the rule specs that still name them compile; nothing that runs on Phoenix reaches them.
// ---------------------------------------------------------------------------------------------------------------

export type AuditEntry = {
  id: string;
  category: string;
  action: string;
  outcome: string | null;
  initiatorRole: string | null;
  initiator: { id: string } | null;
  subject: { id: string; entityType: string } | null;
  subjectId: string | null;
  payload: Record<string, any>;
  correlationId: string | null;
  createdAt: string;
};
export type AuditFilter = { subject?: string; initiator?: string; category?: string };
type AuditPage = {
  auditEntries: { totalCount: number | null; pageInfo: { hasNextPage: boolean; endCursor?: string | null }; edges: { node: AuditEntry }[] };
};

const AUDIT_ENTRIES = `query PlatformRolesAudit($subject: UUID, $initiator: UUID, $category: String, $after: String) {
  auditEntries(subject: $subject, initiator: $initiator, category: $category, first: 100, after: $after) {
    totalCount
    pageInfo { hasNextPage endCursor }
    edges { node { id category action outcome initiatorRole initiator { id } subject { id entityType } subjectId payload correlationId createdAt } }
  }
}`;

/** The run's single-role Platform Audit Reader (seeded by global-setup.ts). */
export const auditReader = (): GraphqlActor => {
  const email = inject('platformRoles').emails.PLATFORM_AUDIT_READER;
  if (!email) throw new Error('the run has no Platform Audit Reader user');
  return { email };
};

/** One page of the trail as `reader`; the result is returned as is, so a refusal can be asserted. */
export const readAudit = (filter: AuditFilter, reader: GraphqlActor, after?: string): Promise<GraphqlResult<AuditPage>> =>
  execute<AuditPage, AuditFilter & { after?: string }>(AUDIT_ENTRIES, { ...filter, after }, reader);

/** Every matching entry, newest first, read as the Audit Reader unless told otherwise. Throws when refused. */
export const auditTrail = async (filter: AuditFilter, reader: GraphqlActor = auditReader()): Promise<AuditEntry[]> => {
  const entries: AuditEntry[] = [];
  let after: string | undefined;
  for (;;) {
    const page = await readAudit(filter, reader, after);
    if (page.error) throw new Error(`auditEntries ${JSON.stringify(filter)}: ${JSON.stringify(page.error)}`);
    entries.push(...page.data.auditEntries.edges.map(edge => edge.node));
    const { hasNextPage, endCursor } = page.data.auditEntries.pageInfo;
    if (!hasNextPage || !endCursor) return entries;
    after = endCursor;
  }
};

/** The category every platform-role grant and revoke is recorded under (027 FR-019, data-model §6). */
export const ROLE_ASSIGNMENT = 'platform_role_assignment';

/**
 * "This was recorded" — asserted the only honest way: the subject's record
 * COUNT grows by exactly `adds` across the action, and only then is the newest
 * record's content checked. Never "the newest row looks right" on its own: on a
 * persistent subject that passes on a stale record from an earlier run.
 */
export const expectRecorded = async (
  auditReaderToken: string,
  subjectUserId: string,
  act: () => Promise<unknown>,
  expected: {
    adds?: number;
    /** Matched against the NEWEST record (the tool returns newest first). */
    newest: Record<string, unknown>;
  }
): Promise<void> => {
  const before = await countFor(auditReaderToken, subjectUserId);
  await act();
  expect(await countFor(auditReaderToken, subjectUserId)).toBe(
    before + (expected.adds ?? 1)
  );
  const [newest] = await recordsFor(auditReaderToken, subjectUserId);
  expect(newest).toMatchObject(expected.newest);
};

/**
 * A refused role assignment: `details.rejectedRule` carries the RULE ID
 * (`assigner-capability`, `holder-kind`, `spaces-reader-service-account`,
 * `audit-reader-exclusion`, `last-roles-admin`, `self-assignment`) — the
 * message the caller saw is asserted separately by each rule spec.
 */
export const rejectedGrant = (naming: string | RegExp) => ({
  category: 'platform_role_assignment',
  outcome: 'role_grant_rejected',
  details: {
    rejectedRule:
      typeof naming === 'string'
        ? expect.stringContaining(naming)
        : expect.stringMatching(naming),
  },
});
