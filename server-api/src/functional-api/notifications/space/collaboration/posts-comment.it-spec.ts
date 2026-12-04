/**
 * A comment on a post contribution notifies the post's author. Phoenix purpose
 * `space_collaboration_callout_post_contribution_comment`.
 */

// PHOENIX GAP: purpose `space_collaboration_callout_post_contribution_comment` is listed in config.notificationKinds but no handler is registered for it in core (only mention, comment_reply, space_communication_updates, user_conversation_message_direct|group, message_received, organization_message(_sender), platform_admin_user_profile_created, signup_welcome, password_changed, platform_admin_space_created and the e-mail-address invitation are; phoenix internal/kind/notification_*.go, 2026-12-03).
describe('Notifications - post comments', () => {
  describe('GA create post on space  ', () => {
    test.skip('GA create comment - GA(1) get notifications', () => {});
    test.skip('HM create comment - GA(1) get notifications', () => {});
  });
  describe('HM create post on space  ', () => {
    test.skip('HM create comment - HM(1) get notifications', () => {});
    test.skip('HA create comment - HM(1) get notifications', () => {});
  });
  describe('CM create post on subspace  ', () => {
    test.skip('CM create comment - CM(1) get notifications', () => {});
    test.skip('CA create comment - CM(1) get notifications', () => {});
  });
  describe('OM create post on subsubspace  ', () => {
    test.skip('OM create comment - OM(1) get notifications', () => {});
    test.skip('CA create comment - OM(1) get notifications', () => {});
  });
  test.skip('OA create post on subsubspace and comment - 0 notifications - all roles with notifications disabled', () => {});
});

