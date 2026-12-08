/**
 * Joining a community notifies the admins and welcomes the joiner. Phoenix purposes `member_joined`,
 * `user_membership_space_community_joined`.
 */

// PHOENIX GAP: purpose `member_joined / user_membership_space_community_joined` is listed in config.notificationKinds but no handler is registered for it in core (only mention, comment_reply, space_communication_updates, user_conversation_message_direct|group, message_received, organization_message(_sender), platform_admin_user_profile_created, signup_welcome, password_changed, platform_admin_space_created and the e-mail-address invitation are; phoenix internal/kind/notification_*.go, 2026-12-03).
describe('Notifications - member join community', () => {
  test.skip('Non-space member join a Space - GA, HA and Joiner receive notifications', () => {});
  test.skip('Non-space member join a Subspace - GA, HA, CA and Joiner receive notifications', () => {});
  test.skip('Admin adds user to Space community - GA, HA and Joiner receive notifications', () => {});
  test.skip('no notification when Non-space member cannot join a Space - GA, EA and Joiner', () => {});
});

