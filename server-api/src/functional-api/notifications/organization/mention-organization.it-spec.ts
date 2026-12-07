/**
 * Mentioning an organization in a comment (legacy: disabled since 2025-08-22). Phoenix purpose
 * `organization_mention`.
 */

// PHOENIX GAP: purpose `organization_mention` is listed in config.notificationKinds but no handler is registered for it in core (only mention, comment_reply, space_communication_updates, user_conversation_message_direct|group, message_received, organization_message(_sender), platform_admin_user_profile_created, signup_welcome, password_changed, platform_admin_space_created and the e-mail-address invitation are; phoenix internal/kind/notification_*.go, 2026-12-03).
describe('Notifications - Mention Organization (disabled since 2025-08-22, not migrated to user settings)', () => {
  test.skip('HM mention Organization in Space comments callout - 2 notification to Organization admins are sent', () => {});
  test.skip('GA mention Organization in Subspace comments callout - 2 notification to Organization admins are sent', () => {});
  test.skip('GA mention Organization in Subsubspace comments callout - 2 notification to Organization admins are sent', () => {});
  test.skip('HA mention Organization in Space post - 2 notification to Organization admins are sent', () => {});
  test.skip('HA mention Organization in Subsubspace post (preference disabled) - 2 notification to Organization admins are sent', () => {});
  test.skip('OA mention HM in Subsubspace post - 1 notification to HM is sent', () => {});
});

