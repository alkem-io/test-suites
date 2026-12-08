/**
 * Audit rows for forum-category and reconcile operations (legacy N-9, read straight from `platform_audit_entry`).
 *
 * NOT WRITTEN YET (recategorise half) — the earlier reason is no longer true. It said the audit could not be read
 * ("auditEntries is FORBIDDEN to every harness persona"). Seen 2026-12-08 on develop 78226a9: `auditEntries` is
 * FORBIDDEN to the platform admin, Platform Support and the Platform Operations Admin, but a user holding the platform
 * role `audit-reader` reads it (`platformUser(…, PlatformRole.AUDIT_READER)`, as journey/conversion/move.suites.ts
 * does). The case can therefore be written: create a forum discussion, `movePost` it into another category, read the
 * audit rows of that post as an audit reader. It was not written on 2026-12-08 because a new forum discussion mails
 * every user and blocks the mail queue shared with the other suites; it needs a ruling on how forum cases get their
 * discussion before it is switched on.
 * PHOENIX GAP (reconcile half): there is no reconcile mutation (see forum-hierarchy-reconcile.it-spec.ts; the legacy
 * mutation names answer 422 VALIDATION, seen 2026-12-08 on develop 78226a9).
 */

describe('Audit rows for forum-category and reconcile operations (N-9, local Postgres)', () => {
  // NOT WRITTEN YET: the audit is readable by an audit reader now; the case needs a forum discussion (see header).
  test.skip('GA recategorising a post writes one operation_succeeded row; a title-only edit writes none', () => {});
  // PHOENIX GAP (seen 2026-12-08 on develop 78226a9): no reconcile mutation.
  test.skip('GA reconcile dry run writes exactly one row keyed by its task id; this passes on any adapter version', () => {});
  // PHOENIX GAP (seen 2026-12-08 on develop 78226a9): no reconcile mutation.
  test.skip('QA denied reconcile writes zero audit rows', () => {});
});
