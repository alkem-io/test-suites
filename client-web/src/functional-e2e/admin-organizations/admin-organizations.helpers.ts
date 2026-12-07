/**
 * Shared set-up and reads for the Administration › Organisations walks (W2
 * journey 12, docs/qa/server-rebuild/plan.md § W2, audit L2 / H5). The list's
 * row and delete helpers are contributors-crud's (`adminOrganizationRow`), so
 * one page object serves every admin-organisation case.
 *
 * PHOENIX GAP: Phoenix cannot create organisations (no createOrganization in
 * internal/adapter/graphql/schema/*.graphql) and the lib has no organisation
 * reads (readOrganization / readOrganizationVerification), so the seeding and
 * server-side reads this file held are gone with the walks they served. The
 * pre-port file is in git history
 * (git show HEAD:client-web/src/functional-e2e/admin-organizations/admin-organizations.helpers.ts).
 */

export {
  expectMutationAnswered,
  openPersonaPage,
  type PersonaPage,
} from '../helpers/space-access.helper';
export {
  adminOrganizationRow,
  runCleanup,
  runId,
  teardownScenario,
} from '../contributors-crud/contributors-crud.helpers';
