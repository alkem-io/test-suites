/**
 * A user's answer to an invitation is told to the space admins. Phoenix purpose
 * `space_admin_community_invitation_response` (and `member_joined`).
 */

// PHOENIX GAP: purpose `space_admin_community_invitation_response / member_joined` is listed in config.notificationKinds but no handler is registered for it in core (only mention, comment_reply, space_communication_updates, user_conversation_message_direct|group, message_received, organization_message(_sender), platform_admin_user_profile_created, signup_welcome, password_changed, platform_admin_space_created and the e-mail-address invitation are; phoenix internal/kind/notification_*.go, 2026-12-03).
describe('User Space invitations — the invitee is the actor (notifications#356)', () => {
  test.skip('UO-1 — user accepts an L0 invitation: every Space admin hears "accepted", nobody hears "joined", the invitee is welcomed', () => {});
  test.skip('UO-2 — user declines an L0 invitation: every Space admin hears "declined"', () => {});
  test.skip('UO-3 — user accepts an L1 invitation via invitedToParent: the L1 admin hears "accepted" (not "joined"), the L0 ancestor admins hear "joined" as normal', () => {});
});

