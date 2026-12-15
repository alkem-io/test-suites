/**
 * Audit rows for forum-category and reconcile operations (legacy N-9, read straight from `platform_audit_entry`).
 *
 * Phoenix: the audit is read through `auditEntries` by a user holding the platform role `audit-reader`
 * (`platformUser(…, PlatformRole.AUDIT_READER)`, as journey/conversion/move.suites.ts does); a forum discussion is
 * recategorised with `movePost` into another category. The recategorise case is written on that surface (2026-12-14)
 * and skipped as a defect: the server writes no audit row for the move (see the case).
 * PHOENIX GAP (reconcile half): there is no reconcile mutation (see forum-hierarchy-reconcile.it-spec.ts; the legacy
 * mutation names answer 422 VALIDATION, seen 2026-12-08 on develop 78226a9, re-checked 2026-12-14 on develop 3f4861a).
 */

import { movePost, PlatformRole, readAuditEntries, TestUser, TestUserManager, UniqueIDGenerator, unwrap, updatePost } from '@alkemio/tests-lib';
import { platformUser } from '../../_support/platform-users';
import { categoryId, createDiscussion, deleteDiscussion } from '../communication.params';

const run = UniqueIDGenerator.getID();

describe('Audit rows for forum-category and reconcile operations (N-9, local Postgres)', () => {
  let discussion = '';
  afterAll(async () => {
    if (discussion) await deleteDiscussion(discussion);
  });

  // PHOENIX DEFECT (seen 2026-12-14 on develop 3f4861a): the platform admin moved a forum discussion from `help` to
  // `tips-and-tricks` with `movePost`; the move succeeded and `auditEntries(subject: <the post>)`, read by an audit
  // reader, came back empty (expected 1 row, got 0). The rule (legacy FR-010, 061 US1-AS4) says a recategorisation
  // writes one audit row naming the discussion and both categories. Server internal/app/post_write.go `Move` appends
  // no audit entry, and no functional-changes row signs the difference.
  test.skip('GA recategorising a post writes one operation_succeeded row; a title-only edit writes none', async () => {
    const reader = await platformUser('forum-audit', PlatformRole.AUDIT_READER);
    const admin = await TestUserManager.id(TestUser.GLOBAL_ADMIN);
    const [help, tips] = await Promise.all([categoryId('help'), categoryId('tips-and-tricks')]);
    const rowsOfPost = async () =>
      unwrap(await readAuditEntries({ subject: discussion }, reader.actor), 'audit of the post').auditEntries.edges.map(e => e.node);

    discussion = unwrap(await createDiscussion(`category-reorg-n9-audit-${run}`, TestUser.GLOBAL_ADMIN, 'help'), 'create')
      .createPost.node.id;
    // Creating a discussion is not a platform operation: nothing is audited for it.
    expect(await rowsOfPost()).toEqual([]);

    unwrap(await movePost(discussion, { parent: tips }, TestUser.GLOBAL_ADMIN), 'recategorise');
    const rows = await rowsOfPost();
    expect(rows).toHaveLength(1);
    expect(rows[0].initiator?.id).toEqual(admin);
    expect(rows[0].outcome).toMatch(/^(completed|operation_succeeded)$/);
    // The row names where the discussion came from and where it went, by category id or handle.
    const payload = JSON.stringify(rows[0].payload);
    expect(payload).toMatch(new RegExp(`${help}|"help"`));
    expect(payload).toMatch(new RegExp(`${tips}|"tips-and-tricks"`));

    // A title-only edit (no category change) writes no new row.
    unwrap(
      await updatePost(discussion, { about: { displayName: `category-reorg-n9-audit-renamed-${run}` } }, TestUser.GLOBAL_ADMIN),
      'rename'
    );
    expect((await rowsOfPost()).map(r => r.id)).toEqual(rows.map(r => r.id));
  });
  // PHOENIX GAP (re-checked 2026-12-14 on develop 3f4861a): still no reconcile mutation (422 VALIDATION, see
  // forum-hierarchy-reconcile.it-spec.ts).
  test.skip('GA reconcile dry run writes exactly one row keyed by its task id; this passes on any adapter version', () => {});
  // PHOENIX GAP (re-checked 2026-12-14 on develop 3f4861a): still no reconcile mutation.
  test.skip('QA denied reconcile writes zero audit rows', () => {});
});
