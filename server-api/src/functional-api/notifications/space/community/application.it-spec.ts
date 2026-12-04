/**
 * Applying to a space notifies its admins. Phoenix purpose `membership_requested` (apply).
 */

// PHOENIX GAP: purpose `membership_requested` is listed in config.notificationKinds but no handler is registered for it in core (only mention, comment_reply, space_communication_updates, user_conversation_message_direct|group, message_received, organization_message(_sender), platform_admin_user_profile_created, signup_welcome, password_changed, platform_admin_space_created and the e-mail-address invitation are; phoenix internal/kind/notification_*.go, 2026-12-03).
describe('Notifications - applications', () => {
  test.skip('receive notification for non space user application to space- GA, EA', () => {});
  test.skip('receive notification for non space user application to subspace- GA, CA', () => {});
  test.skip('no notification for non space user application to space- GA, EA and Applicant', () => {});
});

