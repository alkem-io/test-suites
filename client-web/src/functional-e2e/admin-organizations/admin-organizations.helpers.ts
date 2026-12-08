import { TestUser } from '@alkemio/tests-lib';
import { readOrganization } from '@alkemio/tests-lib/domain/organizations';
import { must } from '../helpers/lib-actor.helper';
import { createTestOrganization, type TestOrganization } from '../helpers/organization.helper';

/**
 * Shared set-up and reads for the Administration › Organisations walks (W2
 * journey 12, docs/qa/server-rebuild/plan.md § W2, audit L2 / H5). The list's
 * row helper is contributors-crud's (`adminOrganizationRow`), so one page
 * object serves every admin-organisation case.
 *
 * Phoenix: an organisation is created by the platform admin through
 * `createOrganization` (it starts NOT_VERIFIED) and cannot be deleted, so
 * every display name is run-unique and nothing is torn down.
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
} from '../contributors-crud/contributors-crud.helpers';

/** A run-owned organisation, left NOT_VERIFIED (what `createOrganization` gives), so the admin's toggle has a state to change. */
export const seedUnverifiedOrganization = (displayName: string): Promise<TestOrganization> =>
  createTestOrganization({ displayName });

/** The organisation as the server holds it (platform admin read). */
export const serverOrganization = async (organizationId: string) => {
  const node = must(
    await readOrganization(organizationId, TestUser.GLOBAL_ADMIN),
    `readOrganization(${organizationId})`
  ).node;
  if (!node) throw new Error(`readOrganization(${organizationId}): not found`);
  return node;
};

/** The organisation's verification state as the server holds it (`NOT_VERIFIED`, `PENDING`, `VERIFIED`). */
export const serverVerification = async (organizationId: string): Promise<string | null> =>
  (await serverOrganization(organizationId)).verification;
