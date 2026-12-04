/**
 * A whiteboard contribution notifies members and admins. Phoenix purposes `response_received`,
 * `space_admin_collaboration_callout_contribution_created`.
 */

// PHOENIX GAP: purpose `response_received / space_admin_collaboration_callout_contribution_created` is listed in config.notificationKinds but no handler is registered for it in core (only mention, comment_reply, space_communication_updates, user_conversation_message_direct|group, message_received, organization_message(_sender), platform_admin_user_profile_created, signup_welcome, password_changed, platform_admin_space_created and the e-mail-address invitation are; phoenix internal/kind/notification_*.go, 2026-12-03).
describe('Notifications - whiteboard', () => {
  test.skip('GA create space whiteboard - GA(1), HA (2), HM(6) get notifications', () => {});
  test.skip('HA create space whiteboard - GA(1), HA (1), HM(6) get notifications', () => {});
  test.skip('HA create subspace whiteboard - GA(1), HA (1), CA(1), CM(3),  get notifications', () => {});
  test.skip('OM create subsubspace whiteboard - HA(2), CA(1), OA(2), OM(4), get notifications', () => {});
  test.skip('OA create subsubspace whiteboard - 0 notifications - all roles with notifications disabled', () => {});
});

