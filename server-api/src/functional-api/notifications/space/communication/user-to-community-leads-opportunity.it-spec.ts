/**
 * Sending a message to a community's leads (legacy sendMessageToCommunityLeads, COMMUNICATION_MESSAGE). Phoenix
 * has no such mutation: Contact Leads opens one DIRECT conversation per lead (Matrix createRoom), notified only
 * through the digested `user_conversation_message_direct` purpose (email default off, quiet 300 s / max 1800 s —
 * see messaging/).
 */

// PHOENIX GAP: no community-leads message (no sendMessageToCommunityLeads; purpose `space_admin_communication_message_received` no handler is registered for it in core (only mention, comment_reply, space_communication_updates, user_conversation_message_direct|group, message_received, organization_message(_sender), platform_admin_user_profile_created, signup_welcome, password_changed, platform_admin_space_created and the e-mail-address invitation are; phoenix internal/kind/notification_*.go, 2026-12-03)).
describe('Notifications - send messages to Private Space, Subsubspace Community Leads', () => {
  test.skip('NOT space member sends message to Subsubspace community (2 User Leads, 1 Org Lead) - 2 messages sent', () => {});
  test.skip('Subsubspace member send message to Subsubspace community (2 User Leads, 1 Org Lead) - 2 messages sent', () => {});
});

// PHOENIX GAP: no community-leads message (no sendMessageToCommunityLeads; purpose `space_admin_communication_message_received` no handler is registered for it in core (only mention, comment_reply, space_communication_updates, user_conversation_message_direct|group, message_received, organization_message(_sender), platform_admin_user_profile_created, signup_welcome, password_changed, platform_admin_space_created and the e-mail-address invitation are; phoenix internal/kind/notification_*.go, 2026-12-03)).
describe('Notifications - send messages to Private Space, Public Subspace, Subsubspace with NO Community Leads', () => {
  test.skip('NOT space member sends message to Subspace community (0 User Leads, 0 Org Lead) - 0 messages sent', () => {});
});

