/**
 * Audit rows for forum-category and reconcile operations (legacy N-9, read straight from `platform_audit_entry`).
 *
 * Phoenix: the audit is read through `auditEntries` by a user holding the platform role `audit-reader`
 * (`platformUser(…, PlatformRole.AUDIT_READER)`, as journey/conversion/move.suites.ts does); a forum discussion is
 * recategorised with `movePost` into another category.
 * PRODUCT RULING Q34 (2026-12-15): "Leave it" — the new server writes no audit row when a forum discussion is moved
 * to another category (legacy FR-010, 061 US1-AS4 wrote one). The case that asked for the row is retired; the move
 * itself is covered in platform-discussions.it-spec.ts.
 * PHOENIX GAP (reconcile half): there is no reconcile mutation (see forum-hierarchy-reconcile.it-spec.ts; the legacy
 * mutation names answer 422 VALIDATION, seen 2026-12-08 on develop 78226a9, re-checked 2026-12-14 on develop 3f4861a).
 */

describe('Audit rows for forum-category and reconcile operations (N-9, local Postgres)', () => {
  // PHOENIX GAP (re-checked 2026-12-14 on develop 3f4861a): still no reconcile mutation (422 VALIDATION, see
  // forum-hierarchy-reconcile.it-spec.ts).
  test.skip('GA reconcile dry run writes exactly one row keyed by its task id; this passes on any adapter version', () => {});
  // PHOENIX GAP (re-checked 2026-12-14 on develop 3f4861a): still no reconcile mutation.
  test.skip('QA denied reconcile writes zero audit rows', () => {});
});
