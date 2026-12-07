/**
 * Audit rows for forum-category and reconcile operations (legacy N-9, read straight from `platform_audit_entry`).
 *
 * COULD NOT MAKE WORK (recategorise half): Phoenix's audit read is `auditEntries(subject, …)`, which answered
 * FORBIDDEN to GLOBAL_ADMIN on the local stack (2026-12-03) — no harness persona holds the audit-read role, and the
 * Phoenix tables differ from legacy `platform_audit_entry`, so the row cannot be read. A recategorise is `movePost`
 * into another category (proved in platform-discussions.it-spec.ts).
 * PHOENIX GAP (reconcile half): there is no reconcile mutation (see forum-hierarchy-reconcile.it-spec.ts).
 */

describe('Audit rows for forum-category and reconcile operations (N-9, local Postgres)', () => {
  // COULD NOT MAKE WORK: auditEntries is FORBIDDEN to every harness persona (see header).
  test.skip('GA recategorising a post writes one operation_succeeded row; a title-only edit writes none', () => {});
  // PHOENIX GAP: no reconcile mutation.
  test.skip('GA reconcile dry run writes exactly one row keyed by its task id; this passes on any adapter version', () => {});
  // PHOENIX GAP: no reconcile mutation.
  test.skip('QA denied reconcile writes zero audit rows', () => {});
});
