/**
 * Inviting an existing user to a community notifies the invitee. Phoenix purpose `invitation_received` (invite
 * with actors). Only an invitation to an e-mail address is mailed (see external-invitations.it-spec.ts).
 */

// PHOENIX GAP: purpose `invitation_received` is listed in config.notificationKinds but no handler is registered for it in core (only mention, comment_reply, space_communication_updates, user_conversation_message_direct|group, message_received, organization_message(_sender), platform_admin_user_profile_created, signup_welcome, password_changed, platform_admin_space_created and the e-mail-address invitation are; phoenix internal/kind/notification_*.go, 2026-12-03).
describe('Notifications - invitations', () => {
  test.skip('non space user receive invitation for SPACE community from space admin', () => {});
  test.skip('non space user receive invitation for SPACE community from subspace admin', () => {});
  test.skip('non space user receive invitation for CHALLENGE community from subspace admin', () => {});
  test.skip("non space user don't receive invitation for CHALLENGE community from subsubspace admin", () => {});
  test.skip('space member receive invitation for CHALLENGE community from subsubspace admin', () => {});
  test.skip('non space user receive invitation for OPPORTUNITY community from subsubspace admin', () => {});
  test.skip("non space user doesn't receive invitation for SPACE community from space admin", () => {});
  test.skip("non space user doesn't receive invitation for CHALLENGE community from subspace admin, flag disabled", () => {});
});

