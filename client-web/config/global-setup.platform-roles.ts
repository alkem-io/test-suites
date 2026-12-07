import { closeHarnessDb, TestUserManager } from '@alkemio/tests-lib';
import { clearPersonaSessions } from './global-setup';

/**
 * globalSetup for the workspace#027 runner. Every spec seeds the single-role users itself through the area's
 * `seedPlatformRoleUsers()` (platform-roles/platform-role-users.helper.ts), but the cached per-persona sessions of a
 * PREVIOUS run must still go: the authenticated-session fixture adopts any persona state it finds on disk.
 *
 * The personas are provisioned here (TestUserManager.ensure): on Phoenix that also gives `admin@alkem.io` its extra
 * platform roles (content-full-access, resource-admin, …) through a roles-admin deputy — the replacement of the
 * legacy `ensureHarnessAdminRoles()`.
 */
export default async function globalSetup() {
  clearPersonaSessions();
  await TestUserManager.ensure();
  await closeHarnessDb();
}
