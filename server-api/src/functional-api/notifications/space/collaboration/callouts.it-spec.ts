/**
 * Publishing a callout notifies the space's members. Phoenix purpose `post_published` (createPost publish:true,
 * setPostStatus publish).
 */

// PHOENIX GAP: purpose `post_published` is listed in config.notificationKinds but no handler is registered for it in core (only mention, comment_reply, space_communication_updates, user_conversation_message_direct|group, message_received, organization_message(_sender), platform_admin_user_profile_created, signup_welcome, password_changed, platform_admin_space_created and the e-mail-address invitation are; phoenix internal/kind/notification_*.go, 2026-12-03). Probe: publishing a callout produced no in-app row and no mail for any member.
describe('Notifications - post', () => {
  test.skip('GA PUBLISH space callout - HM(7) get notifications', () => {});
  test.skip("GA PUBLISH space callout with 'sendNotification':'false' - HM(0) get notifications", () => {});
  test.skip('GA create DRAFT -> PUBLISHED -> DRAFT -> PUBLISHED space callout - HM(7) get notifications on PUBLISH event only', () => {});
  test.skip('HA create PUBLISHED space callout type: POST - HM(7) get notifications', () => {});
  test.skip('HA create PUBLISHED space callout type: WHITEBOARD - HM(7) get notifications', () => {});
  test.skip('HA create PUBLISHED subspace callout type: POST - CM(5) get notifications', () => {});
  test.skip("HA create PUBLISHED subspace callout type: POST with 'sendNotification':'false' - CM(0) get notifications", () => {});
  test.skip('OA create PUBLISHED subsubspace callout type: POST - OM(4) get notifications', () => {});
  test.skip("OA create PUBLISHED subsubspace callout type: POST with 'sendNotification':'false' - OM(0) get notifications", () => {});
  test.skip('OA create PUBLISHED subsubspace callout type: POST - 0 notifications - all roles with notifications disabled', () => {});
});

