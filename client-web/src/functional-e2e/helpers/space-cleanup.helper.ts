/**
 * Space cleanup on Phoenix.
 *
 * PHOENIX GAP: there is no deleteSpace mutation yet (WP-W2), so a Space a walk created — through the UI or the
 * API — cannot be removed. Spaces are created on the admin persona's account, which holds the harness plan
 * (100 000 space slots, see @alkemio/tests-lib `grantHarnessAccountPlan`), so a leak no longer turns later creates
 * into "Capacity reached"; every handle is run-unique. These helpers stay so specs keep their teardown shape and
 * become real deletions once Phoenix serves them.
 */

/** Deletes the Space with this handle (legacy nameID) if it exists. No-op until Phoenix serves deleteSpace. */
export async function deleteSpaceByNameId(_handle: string): Promise<void> {
  return;
}

/** Deletes a Space and its subspaces, leaves first. No-op until Phoenix serves deleteSpace. */
export async function deleteSpaceTree(_spaceId: string): Promise<void> {
  return;
}
