/**
 * Approving an application notifies the other admins and welcomes the member. Phoenix purposes `member_joined`,
 * `user_membership_space_community_joined`.
 */

// PHOENIX GAP: purpose `member_joined / user_membership_space_community_joined` is listed in config.notificationKinds but no handler is registered for it in core (only mention, comment_reply, space_communication_updates, user_conversation_message_direct|group, message_received, organization_message(_sender), platform_admin_user_profile_created, signup_welcome, password_changed, platform_admin_space_created and the e-mail-address invitation are; phoenix internal/kind/notification_*.go, 2026-12-03).
describe('Notifications - approving an application (R40)', () => {
  test.skip('the admin who did NOT approve is still told; the new member gets their welcome', () => {});
});

