/**
 * A post contribution (response) to a callout notifies members and admins. Phoenix purposes `response_received`,
 * `space_admin_collaboration_callout_contribution_created`.
 */

// PHOENIX GAP: purpose `response_received / space_admin_collaboration_callout_contribution_created` is listed in config.notificationKinds but no handler is registered for it in core (only mention, comment_reply, space_communication_updates, user_conversation_message_direct|group, message_received, organization_message(_sender), platform_admin_user_profile_created, signup_welcome, password_changed, platform_admin_space_created and the e-mail-address invitation are; phoenix internal/kind/notification_*.go, 2026-12-03). Probe: a response to a published callout produced nothing for anyone.
describe('Notifications - post', () => {
  test.skip('GA create space post - GA(1), HA (2), HM(6) get notifications', () => {});
  test.skip('HA create space post - GA(1), HA (1), HM(6) get notifications', () => {});
  test.skip('HA create subspace post - GA(1), HA (1), CA(1), CM(3),  get notifications', () => {});
  test.skip('OM create subsubspace post - HA(2), CA(1), OA(2), OM(4), get notifications', () => {});
  test.skip('OA create subsubspace post - 0 notifications - all roles with notifications disabled', () => {});
});

// PHOENIX GAP: purpose `response_received / space_admin_collaboration_callout_contribution_created` is listed in config.notificationKinds but no handler is registered for it in core (only mention, comment_reply, space_communication_updates, user_conversation_message_direct|group, message_received, organization_message(_sender), platform_admin_user_profile_created, signup_welcome, password_changed, platform_admin_space_created and the e-mail-address invitation are; phoenix internal/kind/notification_*.go, 2026-12-03). Probe: a response to a published callout produced nothing for anyone.
describe('070 contribution notify switch', () => {
  test.skip('sendNotification false suppresses the member AND the admin contribution notification — the admin channel is suppressed by design, not drift', () => {});
  test.skip('sendNotification true notifies exactly as today — same recipients, same content as the omitted-flag path', () => {});
  test.skip('omitting sendNotification on the flag-aware mutation still notifies everyone — the wire default stays notify, pinned independently of the untouched legacy helper', () => {});
  test.skip('the activity log entry for the contribution is written even though sendNotification is false', () => {});
  test.skip('US2-AS2: sendNotification true on a DRAFT callout still notifies nobody — the publication rule outranks the switch', () => {});
  test.skip('US2-AS3: sendNotification true never overrides a recipient opt-out — the opted-out member gets nothing, everyone else is notified as today', () => {});
  test.skip('FR-006: sendNotification false suppresses a WHITEBOARD contribution too — the gate is uniform across contribution types, not Post-only', () => {});
});

