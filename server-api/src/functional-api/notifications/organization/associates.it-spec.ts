/**
 * Organization associate invitations / applications / domain join (legacy 058). Phoenix purposes:
 * user_membership_organization_associate_invitation_received, organization_admin_associate_invitation_response,
 * organization_associate_application, user_membership_organization_associate_application_decided,
 * organization_admin_associate_joined. Also: Phoenix cannot create organizations yet (lib actors.ts) and the one
 * seeded organization (Eco1 Host) refuses direct admin grants (setRoles → FORBIDDEN).
 */

// PHOENIX GAP: purpose `organization_*associate*` is listed in config.notificationKinds but no handler is registered for it in core (only mention, comment_reply, space_communication_updates, user_conversation_message_direct|group, message_received, organization_message(_sender), platform_admin_user_profile_created, signup_welcome, password_changed, platform_admin_space_created and the e-mail-address invitation are; phoenix internal/kind/notification_*.go, 2026-12-03).
describe('Organization associate invitations — the invitee is told (US2-AS1)', () => {
  test.skip('the invitee gets exactly one email, one in-app row and (where the queue is observable) one push emit; the admins get nothing yet', () => {});
});

// PHOENIX GAP: purpose `organization_*associate*` is listed in config.notificationKinds but no handler is registered for it in core (only mention, comment_reply, space_communication_updates, user_conversation_message_direct|group, message_received, organization_message(_sender), platform_admin_user_profile_created, signup_welcome, password_changed, platform_admin_space_created and the e-mail-address invitation are; phoenix internal/kind/notification_*.go, 2026-12-03).
describe('Organization associate invitations — the response is told to the other admins (US2-AS2/AS3/AS5)', () => {
  test.skip('ACCEPT notifies every admin (never the acceptor) and produces no "joined" for this acceptance', () => {});
  test.skip('accepting with a consumed Owner cap: the accepted email states Owner was not granted', () => {});
  test.skip('REJECT notifies the admins with "declined"', () => {});
});

// PHOENIX GAP: purpose `organization_*associate*` is listed in config.notificationKinds but no handler is registered for it in core (only mention, comment_reply, space_communication_updates, user_conversation_message_direct|group, message_received, organization_message(_sender), platform_admin_user_profile_created, signup_welcome, password_changed, platform_admin_space_created and the e-mail-address invitation are; phoenix internal/kind/notification_*.go, 2026-12-03).
describe('Organization associate applications — the admins are told, the applicant is told the decision (US3-AS2/AS3/AS4)', () => {
  test.skip('applying notifies every ADMIN (note in body, not subject); ADMIN-not-associate included, OWNER-not-admin excluded', () => {});
  test.skip('APPROVE tells the applicant ("approved") and the OTHER admins ("joined", approver excluded); REJECT tells the applicant ("declined")', () => {});
  test.skip('US3-AS8: a zero-admin organization escalates to support; nobody gets an in-app row', () => {});
});

// PHOENIX GAP: purpose `organization_*associate*` is listed in config.notificationKinds but no handler is registered for it in core (only mention, comment_reply, space_communication_updates, user_conversation_message_direct|group, message_received, organization_message(_sender), platform_admin_user_profile_created, signup_welcome, password_changed, platform_admin_space_created and the e-mail-address invitation are; phoenix internal/kind/notification_*.go, 2026-12-03).
describe('Domain-match join notifies the other admins (US4-AS1)', () => {
  test.skip('joining via the domain door notifies every admin ("joined"); the joiner gets nothing', () => {});
});

// PHOENIX GAP: purpose `organization_*associate*` is listed in config.notificationKinds but no handler is registered for it in core (only mention, comment_reply, space_communication_updates, user_conversation_message_direct|group, message_received, organization_message(_sender), platform_admin_user_profile_created, signup_welcome, password_changed, platform_admin_space_created and the e-mail-address invitation are; phoenix internal/kind/notification_*.go, 2026-12-03).
describe('Notification settings mute the right event only (US6-AS2)', () => {
  test.skip('muting "someone applied to associate" on one admin: that admin gets nothing, the other admins are notified, no support escalation', () => {});
  test.skip('muting the invitee-side "invited to associate" setting suppresses the invitation email', () => {});
});

