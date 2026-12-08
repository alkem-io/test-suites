/**
 * Who receives each of the five platform-admin notification events (legacy routing matrix, asked of the server's own
 * recipient resolution through `notificationRecipients`).
 *
 * PHOENIX GAP (whole file): Phoenix has no `notificationRecipients` resolution query, and three of the five events have
 * no producer — `platform_admin_user_global_role_changed`, `platform_admin_user_email_changed` and
 * `platform_admin_user_profile_removed` are listed in config.notificationKinds but core registers no handler for them
 * (phoenix internal/kind/notification_*.go, 2026-12-03). The two that exist are proved by real events instead:
 * `platform_admin_user_profile_created` → users-admin holders (registration.it-spec.ts) and
 * `platform_admin_space_created` → support + license-manager holders (space-creation.it-spec.ts).
 * Titles kept with the legacy event names (the legacy enum is no longer in the lib).
 */
const EVENTS = [
  'PLATFORM_ADMIN_GLOBAL_ROLE_CHANGED',
  'USER_EMAIL_CHANGE_GLOBAL_ADMIN_NOTIFICATION',
  'PLATFORM_ADMIN_USER_PROFILE_CREATED',
  'PLATFORM_ADMIN_USER_PROFILE_REMOVED',
  'PLATFORM_ADMIN_SPACE_CREATED',
];
const CHANNELS = ['emailRecipients', 'inAppRecipients', 'pushRecipients'];
const ROUTED_ROLES = 'PLATFORM_LICENSE_MANAGER + PLATFORM_ROLES_ADMIN + PLATFORM_SUPPORT + PLATFORM_USERS_ADMIN';

// PHOENIX GAP: no notificationRecipients query (see header).
describe('platform-admin notification routing', () => {
  test.skip('the matrix accounts for every role exactly once — routed to some event, or never a recipient', () => {});
  test.skip(`RECEIVE_NOTIFICATIONS_ADMIN on the platform is held by exactly ${ROUTED_ROLES}`, () => {});
  describe.each(EVENTS)('%s', () => {
    test.skip.each(CHANNELS)('%s: resolves the routed roles and no other role holder', () => {});
    test.skip('the acting operator is left out on every channel, and nobody else is', () => {});
    test.skip('the acting operator is NOT left out, on any channel', () => {});
  });
});
