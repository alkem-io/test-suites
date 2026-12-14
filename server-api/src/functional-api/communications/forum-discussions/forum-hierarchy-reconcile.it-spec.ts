/**
 * Forum hierarchy reconcile (legacy 061: `adminCommunicationReconcileForumHierarchy`, `adminCommunicationSyncSpaceHierarchy`,
 * matrix-adapter ≥ v0.8.19, Synapse space edges, a Redis lease).
 *
 * PHOENIX GAP (whole file): Phoenix serves Matrix natively from core — there is no matrix-adapter, no Synapse and no
 * mirrored space hierarchy to drift, so there is no reconcile or sync mutation (schema admin.graphql / forums.graphql
 * have none; the forum is read-only `Forum`/`ForumCategory` nodes) and no Redis lease. The Matrix hierarchy is computed
 * from the platform graph on read (`GET /_matrix/client/v1/rooms/{id}/hierarchy`). Titles kept for traceability.
 *
 * Verified 2026-12-08 on develop 78226a9: `adminCommunicationReconcileForumHierarchy` and
 * `adminCommunicationSyncSpaceHierarchy` sent as the platform admin answer HTTP 422 VALIDATION (unknown field), and no
 * schema file under phoenix internal/adapter/graphql/schema declares a reconcile, sync or hierarchy mutation. There is
 * nothing to call, so no body can be written for these cases.
 * Re-checked 2026-12-14 on develop 3f4861a: still open. Both legacy mutation names still answer HTTP 422 VALIDATION as
 * the platform admin, the server-go schema (internal/adapter/graphql/schema) still has no reconcile, sync or hierarchy
 * mutation, and `ops` (internal/app/ops.go) has no such command.
 */
import { TestUser } from '@alkemio/tests-lib';

// PHOENIX GAP: no reconcile/sync mutation and no external hierarchy to reconcile (see header).
describe('Reconcile authorization — legacy personas + anonymous (N-7)', () => {
  test.skip('anonymous is refused', () => {});
  test.skip.each`
    persona
    ${TestUser.QA_USER}
    ${TestUser.GLOBAL_SUPPORT_ADMIN}
    ${TestUser.GLOBAL_LICENSE_ADMIN}
  `('$persona is refused (FORBIDDEN_POLICY)', () => {});
  test.skip('GA dry run returns a task id and reaches a terminal status', () => {});
});

// PHOENIX GAP: no reconcile/sync mutation and no external hierarchy to reconcile (see header).
describe('Reconcile default call — full-vocabulary report (N-8, adapter-skew probe)', () => {
  test.skip('a bare call is a dry-run report over all 9 parents, or fails loudly on a pre-v0.8.19 adapter', () => {});
});

// PHOENIX GAP: no reconcile/sync mutation and no external hierarchy to reconcile (see header).
describe('Overlapping reconcile pass is refused, then released (N-10, local Redis)', () => {
  test.skip('a lease held by another owner refuses the pass; releasing it lets the next pass proceed', () => {});
});

// PHOENIX GAP: no reconcile/sync mutation and no external hierarchy to reconcile (see header).
describe('Recategorise → drift → apply → converged (N-11, local + Matrix token, opt-in adapter)', () => {
  test.skip('a dry run reports the drift, apply converges Matrix, and a further dry run reports nothing left to do', () => {});
});

// PHOENIX GAP: no reconcile/sync mutation and no external hierarchy to reconcile (see header).
describe('No forum/category space is in the public directory after the sync (N-12a, local, no token)', () => {
  test.skip('all 9 forum spaces resolve and report private both before and after adminCommunicationSyncSpaceHierarchy', () => {});
});

// PHOENIX GAP: no reconcile/sync mutation and no external hierarchy to reconcile (see header).
describe('Sync retracts an already-published space (N-12b, local + Matrix token)', () => {
  test.skip('a space seeded public is private again after the sync', () => {});
});

// PHOENIX GAP: no reconcile/sync mutation and no external hierarchy to reconcile (see header).
describe('Ghost edge: reported, kept by default, pruned on request (N-15, local + token, opt-in)', () => {
  test.skip('a deleted discussion leaves a ghost edge that a plain apply keeps and pruneUnknown removes', () => {});
});

