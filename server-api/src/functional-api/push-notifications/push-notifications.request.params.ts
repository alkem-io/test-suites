import { randomBytes } from 'node:crypto';
import {
  execute,
  readUserSettings,
  setSetting,
  subscribePush,
  unsubscribePush,
  type GraphqlActor,
} from '@alkemio/tests-lib';

/**
 * Push on Phoenix (phoenix schema notifications.graphql): `subscribePush(transport, endpoint, keys, userAgent)`,
 * `unsubscribePush(id)`, `enablePush(id)`, `viewer.pushSubscriptions`, and the VAPID key on `config.vapidPublicKey`.
 * Notification channel choices are one JSON per user: `setSetting(id, 'core', 'notification_prefs', value)` writes the
 * whole map purpose → { email, inapp, push } (the user's unlocked channels), read back as `node.notificationPrefs`.
 */

export const WEBPUSH = 'webpush';

export const subscribeToPushNotifications = (
  endpoint: string,
  p256dh: string,
  auth: string,
  actor: GraphqlActor,
  userAgent?: string
) => subscribePush({ transport: WEBPUSH, endpoint, keys: { p256dh, auth }, userAgent }, actor);

export const unsubscribeFromPushNotifications = (id: string, actor: GraphqlActor) => unsubscribePush(id, actor);

export const getVapidPublicKey = async (actor: GraphqlActor) => {
  const res = await execute<{ config: { vapidPublicKey: string | null } }>(
    'query VapidPublicKey { config { vapidPublicKey } }',
    {},
    actor
  );
  return { error: res.error, vapidPublicKey: res.data?.config.vapidPublicKey ?? undefined };
};

export type PushSubscriptionRow = { id: string; transport: string; status: string; userAgent: string | null };

export const getMyPushSubscriptions = async (actor: GraphqlActor) =>
  execute<{ viewer: { pushSubscriptions: PushSubscriptionRow[] } }>(
    'query MyPushSubscriptions { viewer { pushSubscriptions { id transport status userAgent } } }',
    {},
    actor
  );

/** The raw list query, for checks on what a subscription row does NOT expose. */
export const pushSubscriptionTypeFields = async (actor: GraphqlActor) =>
  execute<{ __type: { fields: { name: string }[] } | null }>(
    'query { __type(name: "PushSubscription") { fields { name } } }',
    {},
    actor
  );

/**
 * Web Push keys in the sizes the server accepts since 2026-12-11 (server-go #46): the browser's public key is 65
 * bytes (an uncompressed P-256 point, first byte 0x04) and the auth secret is 16 bytes, both base64url without
 * padding. The bytes are random: nothing is ever pushed to these endpoints.
 */
const key = (bytes: number, first?: number) => {
  const raw = randomBytes(bytes);
  if (first !== undefined) raw[0] = first;
  return raw.toString('base64url');
};
export const validP256dh = () => key(65, 0x04);
export const validAuth = () => key(16);

let pushEndpointCounter = 0;
export const generateFakePushSubscription = (prefix = 'test') => {
  pushEndpointCounter++;
  const uniqueId = `${prefix}-${Date.now()}-${pushEndpointCounter}`;
  return {
    endpoint: `https://fcm.googleapis.com/fcm/send/${uniqueId}`,
    p256dh: validP256dh(),
    auth: validAuth(),
  };
};

// ── notification channel preferences ───────────────────────────────────────────────────────────────────────

export type Channels = { email?: boolean; inapp?: boolean; push?: boolean };
export type NotificationPrefs = Record<string, Channels>;

/** Legacy `UserSettings.notification.*` row → Phoenix notification purpose (config.notificationKinds). */
export const LegacySettingPurpose: Record<string, string> = {
  'platform.forumDiscussionCreated': 'forum_discussion',
  'platform.forumDiscussionComment': 'platform_forum_discussion_comment',
  'platform.admin.userProfileCreated': 'platform_admin_user_profile_created',
  'platform.admin.userProfileRemoved': 'platform_admin_user_profile_removed',
  'platform.admin.spaceCreated': 'platform_admin_space_created',
  'platform.admin.userGlobalRoleChanged': 'platform_admin_user_global_role_changed',
  'organization.adminMessageReceived': 'organization_message',
  'organization.adminMentioned': 'organization_mention',
  'space.admin.communityApplicationReceived': 'membership_requested',
  'space.admin.communityNewMember': 'member_joined',
  'space.admin.communicationMessageReceived': 'space_admin_communication_message_received',
  'space.admin.collaborationCalloutContributionCreated': 'space_admin_collaboration_callout_contribution_created',
  'space.communicationUpdates': 'space_communication_updates',
  'space.collaborationCalloutContributionCreated': 'response_received',
  'space.collaborationCalloutPostContributionComment': 'space_collaboration_callout_post_contribution_comment',
  'space.collaborationCalloutComment': 'space_collaboration_callout_comment',
  'space.collaborationCalloutPublished': 'post_published',
  'space.communityCalendarEvents': 'space_community_calendar_events',
  'space.collaborationPollVoteCastOnOwnPoll': 'space_collaboration_poll_vote_cast_on_own_poll',
  'space.collaborationPollVoteCastOnPollIVotedOn': 'space_collaboration_poll_vote_cast_on_poll_i_voted_on',
  'space.collaborationPollModifiedOnPollIVotedOn': 'space_collaboration_poll_modified_on_poll_i_voted_on',
  'space.collaborationPollVoteAffectedByOptionChange': 'space_collaboration_poll_vote_affected_by_option_change',
  'user.mentioned': 'mention',
  'user.commentReply': 'comment_reply',
  'user.messageReceived': 'message_received',
  'user.membership.spaceCommunityInvitationReceived': 'invitation_received',
  'user.membership.spaceCommunityJoined': 'user_membership_space_community_joined',
  'virtualContributor.adminSpaceCommunityInvitation': 'vc_invited',
};

export const readNotificationPrefs = async (userId: string, actor: GraphqlActor): Promise<NotificationPrefs> => {
  const res = await readUserSettings(userId, actor);
  if (res.error) throw new Error(`read notification prefs: ${JSON.stringify(res.error)}`);
  return (res.data.user?.notificationPrefs ?? {}) as NotificationPrefs;
};

/** Read, merge `changes`, write the whole map (the write REPLACES all choices). Returns the stored map. */
export const updateNotificationPrefs = async (userId: string, changes: NotificationPrefs, actor: GraphqlActor) => {
  const current = await readNotificationPrefs(userId, actor);
  const value: NotificationPrefs = { ...current };
  for (const [purpose, channels] of Object.entries(changes)) value[purpose] = { ...current[purpose], ...channels };
  const res = await setSetting(userId, 'core', 'notification_prefs', value, actor);
  if (res.error) throw new Error(`write notification prefs: ${JSON.stringify(res.error)}`);
  return readNotificationPrefs(userId, actor);
};
