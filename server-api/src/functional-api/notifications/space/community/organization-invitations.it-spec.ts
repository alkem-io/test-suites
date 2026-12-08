/**
 * Inviting an organization to a space notifies its admins; the inviter learns the outcome. Phoenix purposes
 * `organization_invited_to_space`, `space_admin_community_invitation_response`. Also: no organization can be
 * created (lib actors.ts).
 */

// PHOENIX GAP: purpose `organization_invited_to_space / space_admin_community_invitation_response` is listed in config.notificationKinds but no handler is registered for it in core (only mention, comment_reply, space_communication_updates, user_conversation_message_direct|group, message_received, organization_message(_sender), platform_admin_user_profile_created, signup_welcome, password_changed, platform_admin_space_created and the e-mail-address invitation are; phoenix internal/kind/notification_*.go, 2026-12-03).
describe('Organization Space invitations — organization admins are notified (US2)', () => {
  test.skip('the ADMIN and the ADMIN-not-associate are each notified once; the OWNER-not-admin, a plain ASSOCIATE and the space admin get nothing (R17b)', () => {});
  test.skip('a sole admin who switched the notification off entirely receives nothing, and the support fallback does not fire', () => {});
  test.skip('an organization with no admins or owners escalates to the support address; nobody gets an in-app row', () => {});
  test.skip('an invitation to L2 lists every ancestor Space in the email body', () => {});
});

// PHOENIX GAP: purpose `organization_invited_to_space / space_admin_community_invitation_response` is listed in config.notificationKinds but no handler is registered for it in core (only mention, comment_reply, space_communication_updates, user_conversation_message_direct|group, message_received, organization_message(_sender), platform_admin_user_profile_created, signup_welcome, password_changed, platform_admin_space_created and the e-mail-address invitation are; phoenix internal/kind/notification_*.go, 2026-12-03).
describe('Organization Space invitations — the inviter learns the outcome (US4)', () => {
  test.skip('accepting notifies the inviter ("accepted") and the OTHER organization admin ("has joined") but never the acceptor, and NOT the generic "new member" notification', () => {});
  test.skip('declining notifies the inviter with "declined your invitation"', () => {});
  test.skip('an inviter who switched off "someone responded to my invitation" receives no outcome email on accept', () => {});
  test.skip('an inviter no longer a Space admin at decline time: mutation succeeds, nobody is notified of the outcome', () => {});
  test.skip('an inviter whose account no longer exists at decline time: mutation succeeds and the remaining Space admins are still told', () => {});
});

