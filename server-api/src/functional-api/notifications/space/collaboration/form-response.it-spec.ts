/**
 * Form responses notify the space admin and send the member a receipt. Phoenix purpose
 * `space_admin_collaboration_callout_form_response_received` (and the receipt).
 */

// PHOENIX GAP: purpose `space_admin_collaboration_callout_form_response_received` is listed in config.notificationKinds but no handler is registered for it in core (only mention, comment_reply, space_communication_updates, user_conversation_message_direct|group, message_received, organization_message(_sender), platform_admin_user_profile_created, signup_welcome, password_changed, platform_admin_space_created and the e-mail-address invitation are; phoenix internal/kind/notification_*.go, 2026-12-03).
describe('Form response notifications — a member responds', () => {
  test.skip('the subspace admin gets the admin email, the parent-space admin none, the member a receipt', () => {});
  test.skip('no mail carries the answer, and none is announced as a post contribution', () => {});
  test.skip('a Form whose responses are visible to members says so in the receipt', () => {});
});

// PHOENIX GAP: purpose `space_admin_collaboration_callout_form_response_received` is listed in config.notificationKinds but no handler is registered for it in core (only mention, comment_reply, space_communication_updates, user_conversation_message_direct|group, message_received, organization_message(_sender), platform_admin_user_profile_created, signup_welcome, password_changed, platform_admin_space_created and the e-mail-address invitation are; phoenix internal/kind/notification_*.go, 2026-12-03).
describe('Form response notifications — an admin responds', () => {
  test.skip('the admin gets only the receipt, no admin email about their own response', () => {});
});

// PHOENIX GAP: purpose `space_admin_collaboration_callout_form_response_received` is listed in config.notificationKinds but no handler is registered for it in core (only mention, comment_reply, space_communication_updates, user_conversation_message_direct|group, message_received, organization_message(_sender), platform_admin_user_profile_created, signup_welcome, password_changed, platform_admin_space_created and the e-mail-address invitation are; phoenix internal/kind/notification_*.go, 2026-12-03).
describe('Form response notifications — the admin row is off', () => {
  test.skip('the admin gets no admin email but the receipt still reaches the member', () => {});
});

// PHOENIX GAP: purpose `space_admin_collaboration_callout_form_response_received` is listed in config.notificationKinds but no handler is registered for it in core (only mention, comment_reply, space_communication_updates, user_conversation_message_direct|group, message_received, organization_message(_sender), platform_admin_user_profile_created, signup_welcome, password_changed, platform_admin_space_created and the e-mail-address invitation are; phoenix internal/kind/notification_*.go, 2026-12-03).
describe('Form response notifications — push', () => {
  test.skip('the subspace admin gets one push publish per active subscription', () => {});
});

