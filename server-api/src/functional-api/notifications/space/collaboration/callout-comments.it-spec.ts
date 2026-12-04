/**
 * Comments on a callout notify the space's members (legacy COLLABORATION_CALLOUT_COMMENT). Phoenix purpose
 * `space_collaboration_callout_comment`. Only a reply to someone's comment (`comment_reply`) and a mention produce
 * a notification today (see user/mention-user.it-spec.ts).
 */

// PHOENIX GAP: purpose `space_collaboration_callout_comment` is listed in config.notificationKinds but no handler is registered for it in core (only mention, comment_reply, space_communication_updates, user_conversation_message_direct|group, message_received, organization_message(_sender), platform_admin_user_profile_created, signup_welcome, password_changed, platform_admin_space_created and the e-mail-address invitation are; phoenix internal/kind/notification_*.go, 2026-12-03).
describe('Notifications - callout comments', () => {
  test.skip('GA create space callout comment - HM(7) get notifications', () => {});
  test.skip('HA create space callout comment - HM(7) get notifications', () => {});
  test.skip('HA create subspace callout comment - HM(5),  get notifications', () => {});
  test.skip('OM create subsubspace callout comment - HM(3), get notifications', () => {});
  test.skip('OA create subsubspace callout comment - 0 notifications - all roles with notifications disabled', () => {});
});

