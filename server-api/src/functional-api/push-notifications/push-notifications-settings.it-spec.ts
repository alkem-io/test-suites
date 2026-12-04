import { registerTestUser, type TestUserAccount } from '@alkemio/tests-lib';
import {
  LegacySettingPurpose,
  readNotificationPrefs,
  updateNotificationPrefs,
} from './push-notifications.request.params';

/**
 * Rule: every notification event's push channel can be switched on its own, and the stored choice reads back.
 *
 * Phoenix keeps notification choices per purpose (`config.notificationKinds`): `setSetting(id, 'core',
 * 'notification_prefs', …)` writes the map purpose → { email, inapp, push }, read back as `node.notificationPrefs`.
 * Each legacy `UserSettings.notification.<row>` maps to one purpose (`LegacySettingPurpose`). The writes are made by
 * a run-unique throwaway user on itself (never a shared persona).
 */
let user: TestUserAccount;
const self = () => ({ session: user.session });

beforeAll(async () => {
  user = await registerTestUser({ prefix: 'push-settings' });
});

/** Pins the purpose to { email, inapp } = `others`, push = `push`, and returns what was stored. */
const setPush = async (legacyRow: string, push: boolean, others = false) => {
  const purpose = LegacySettingPurpose[legacyRow];
  const stored = await updateNotificationPrefs(user.id, { [purpose]: { email: others, inapp: others, push } }, self());
  return stored[purpose];
};

const pushRowTest = (legacyRow: string) => async () => {
  const purpose = LegacySettingPurpose[legacyRow];
  const on = await setPush(legacyRow, true);
  expect(on.push).toBe(true);
  expect(on.email).toBe(false);
  // Every other purpose kept its value: the write of one row does not reset the others.
  const off = await setPush(legacyRow, false, true);
  expect(off).toMatchObject({ push: false, email: true });
  expect((await readNotificationPrefs(user.id, self()))[purpose].push).toBe(false);
};

describe('Push Notification Settings - All 28 events', () => {
  describe('Platform notification settings', () => {
    test('should update push setting for platform.forumDiscussionCreated', pushRowTest('platform.forumDiscussionCreated'));
    test('should update push setting for platform.forumDiscussionComment', pushRowTest('platform.forumDiscussionComment'));
    test('should update push setting for platform.admin.userProfileCreated', pushRowTest('platform.admin.userProfileCreated'));
    test('should update push setting for platform.admin.userProfileRemoved', pushRowTest('platform.admin.userProfileRemoved'));
    test('should update push setting for platform.admin.spaceCreated', pushRowTest('platform.admin.spaceCreated'));
    test('should update push setting for platform.admin.userGlobalRoleChanged', pushRowTest('platform.admin.userGlobalRoleChanged'));
  });
  describe('Organization notification settings', () => {
    test('should update push setting for organization.adminMessageReceived', pushRowTest('organization.adminMessageReceived'));
    test('should update push setting for organization.adminMentioned', pushRowTest('organization.adminMentioned'));
  });
  describe('Space notification settings', () => {
    test('should update push for space.admin.communityApplicationReceived', pushRowTest('space.admin.communityApplicationReceived'));
    test('should update push for space.admin.communityNewMember', pushRowTest('space.admin.communityNewMember'));
    // FC-LEAD-MESSAGE-TOGGLE-DROPPED (signed CHANGED): the space lead's "community message received" choice is gone;
    // the purpose is not offered and a write naming it is refused.
    test('should update push for space.admin.communicationMessageReceived', async () => {
      const purpose = LegacySettingPurpose['space.admin.communicationMessageReceived'];
      expect(Object.keys(await readNotificationPrefs(user.id, self()))).not.toContain(purpose);
      await expect(setPush('space.admin.communicationMessageReceived', true)).rejects.toThrow(/VALIDATION/);
    });
    test('should update push for space.admin.collaborationCalloutContributionCreated', pushRowTest('space.admin.collaborationCalloutContributionCreated'));
    test('should update push for space.communicationUpdates', pushRowTest('space.communicationUpdates'));
    test('should update push for space.collaborationCalloutContributionCreated', pushRowTest('space.collaborationCalloutContributionCreated'));
    test('should update push for space.collaborationCalloutPostContributionComment', pushRowTest('space.collaborationCalloutPostContributionComment'));
    test('should update push for space.collaborationCalloutComment', pushRowTest('space.collaborationCalloutComment'));
    test('should update push for space.collaborationCalloutPublished', pushRowTest('space.collaborationCalloutPublished'));
    test('should update push for space.communityCalendarEvents', pushRowTest('space.communityCalendarEvents'));
    test('should update push for space.collaborationPollVoteCastOnOwnPoll', pushRowTest('space.collaborationPollVoteCastOnOwnPoll'));
    test('should update push for space.collaborationPollVoteCastOnPollIVotedOn', pushRowTest('space.collaborationPollVoteCastOnPollIVotedOn'));
    test('should update push for space.collaborationPollModifiedOnPollIVotedOn', pushRowTest('space.collaborationPollModifiedOnPollIVotedOn'));
    test('should update push for space.collaborationPollVoteAffectedByOptionChange', pushRowTest('space.collaborationPollVoteAffectedByOptionChange'));
  });
  describe('User notification settings', () => {
    test('should update push setting for user.mentioned', pushRowTest('user.mentioned'));
    test('should update push setting for user.commentReply', pushRowTest('user.commentReply'));
    test('should update push setting for user.messageReceived', pushRowTest('user.messageReceived'));
    test('should update push for user.membership.spaceCommunityInvitationReceived', pushRowTest('user.membership.spaceCommunityInvitationReceived'));
    test('should update push for user.membership.spaceCommunityJoined', pushRowTest('user.membership.spaceCommunityJoined'));
  });
  describe('Virtual Contributor notification settings', () => {
    test('should update push for virtualContributor.adminSpaceCommunityInvitation', pushRowTest('virtualContributor.adminSpaceCommunityInvitation'));
  });

  describe('Push channel independence', () => {
    test('should enable push while keeping email and inApp disabled', async () => {
      const row = await updateNotificationPrefs(user.id, { mention: { email: false, inapp: false, push: true } }, self());
      expect(row.mention).toEqual({ email: false, inapp: false, push: true });
    });

    test('should disable push while keeping email and inApp enabled', async () => {
      const row = await updateNotificationPrefs(user.id, { mention: { email: true, inapp: true, push: false } }, self());
      expect(row.mention).toEqual({ email: true, inapp: true, push: false });
    });

    test('should enable all three channels simultaneously', async () => {
      const all = { email: true, inapp: true, push: true };
      const purposes = ['mention', 'comment_reply', 'message_received', 'invitation_received', 'user_membership_space_community_joined'];
      const stored = await updateNotificationPrefs(user.id, Object.fromEntries(purposes.map(p => [p, all])), self());
      for (const p of purposes) expect(stored[p]).toEqual(all);
    });
  });
});
