import { readUserSettings, setSetting, TestUser, TestUserManager } from '@alkemio/tests-lib';
import { must } from '../helpers/lib-actor.helper';

/**
 * Notification-channel setup for UI walks that assert an in-app notification
 * in the bell dialog.
 *
 * The fixed harness personas are shared with the server-api suite, whose
 * notification specs switch email + in-app OFF for these users in their
 * `beforeAll` and never switch them back. The nightly runs server-api before
 * Playwright on the same database, so a UI spec that relies on the server
 * defaults (all channels on) finds "No notifications" instead. A UI spec must
 * therefore set the channels it depends on itself.
 *
 * Two contracts live here. The callout-reaction and form-response helpers
 * return a restore function: their suites run in the serial lane and put the
 * channels back the way they found them. `ensureApplicationNotifications`
 * does not restore: it sets the server default (on) and leaves it, because
 * the Applications files run beside each other on the same personas
 * (e2e-conventions §8 › Suite parallelism, rule 2).
 *
 * Reads and writes another user's settings through the lib as the global
 * admin persona (`node.notificationPrefs` / `setSettings(…, 'core', 'notification_prefs', …)`).
 */

export type NotificationChannels = {
  email: boolean;
  inApp: boolean;
  push: boolean;
};

const ALL_CHANNELS_ON: NotificationChannels = {
  email: true,
  inApp: true,
  push: true,
};

/**
 * Phoenix keeps notification choices per *purpose* (`notificationPrefs`, e.g. `membership_requested`), each a map of
 * the purpose's unlocked channels (`email`, `inapp`, `push`). `setSettings(id, 'core', 'notification_prefs', value)`
 * REPLACES the whole set of choices (server app/notification_preferences.go), so a write of one purpose must carry
 * every other purpose's current value too: read, merge, write.
 */
type PurposeChannels = Partial<Record<'email' | 'inapp' | 'push', boolean>>;
type NotificationPrefs = Record<string, PurposeChannels>;

/** Legacy setting → Phoenix purpose. */
export const NotificationPurpose = {
  communityApplicationReceived: 'membership_requested',
  spaceCommunityJoined: 'user_membership_space_community_joined',
  collaborationCalloutReaction: 'space_collaboration_callout_reaction',
  collaborationCalloutFormResponseReceived: 'space_admin_collaboration_callout_form_response_received',
} as const;

/** The user's effective notification preferences, read as the global admin. */
export const readNotificationPrefs = async (userId: string): Promise<NotificationPrefs> => {
  const data = must(
    await readUserSettings(userId, TestUser.GLOBAL_ADMIN),
    `read notification settings of ${userId}`
  );
  const prefs = data.user?.notificationPrefs as NotificationPrefs | null | undefined;
  if (!prefs) throw new Error(`read notification settings of ${userId}: no notificationPrefs`);
  return prefs;
};

/** Merges `changes` into the user's current preferences and writes the whole set, as the global admin. */
export const writeNotificationPrefs = async (userId: string, changes: NotificationPrefs): Promise<void> => {
  const current = await readNotificationPrefs(userId);
  const value: NotificationPrefs = { ...current };
  for (const [purpose, channels] of Object.entries(changes)) {
    const known = current[purpose] ?? {};
    // Only the purpose's own (unlocked) channels may be sent.
    value[purpose] = Object.fromEntries(
      Object.keys(known).map(channel => [channel, channels[channel as keyof PurposeChannels] ?? known[channel as keyof PurposeChannels]])
    );
  }
  must(await setSetting(userId, 'core', 'notification_prefs', value, TestUser.GLOBAL_ADMIN), `write notification settings of ${userId}`);
};

const toPurpose = (channels: NotificationChannels): PurposeChannels => ({
  email: channels.email,
  inapp: channels.inApp,
  push: channels.push,
});

const fromPurpose = (channels: PurposeChannels | undefined): NotificationChannels => ({
  email: channels?.email ?? false,
  inApp: channels?.inapp ?? false,
  push: channels?.push ?? false,
});

/** Pins one purpose to `pinned` and returns a function that puts the previous channels back. */
const pinPurpose = async (
  userId: string,
  purpose: string,
  pinned: NotificationChannels
): Promise<() => Promise<void>> => {
  const previous = fromPurpose((await readNotificationPrefs(userId))[purpose]);
  const write = (row: NotificationChannels) => writeNotificationPrefs(userId, { [purpose]: toPurpose(row) });
  const restore = () => write(previous);
  try {
    await write(pinned);
  } catch (error) {
    // The server may have committed the write although the response failed.
    await restore().catch(() => undefined);
    throw error;
  }
  return restore;
};

/**
 * Make sure every channel of the two settings the application walks assert on
 * is on for the given personas: `space.admin.communityApplicationReceived`
 * (admin sees "applied to join") and `user.membership.spaceCommunityJoined`
 * (applicant sees "Welcome to the community" / "declined").
 *
 * "On" is the server default, so this puts the personas back where a fresh
 * account starts. It is NOT restored afterwards, and that is what lets the
 * Applications files run beside each other: they share these personas, and a
 * file that put "off" back on its way out would silence the notifications of
 * a file still running. Writing "on" twice is harmless.
 */
export const ensureApplicationNotifications = async (
  roles: TestUser[]
): Promise<void> => {
  await Promise.all(
    roles.map(async role =>
      writeNotificationPrefs(await TestUserManager.id(role), {
        [NotificationPurpose.communityApplicationReceived]: toPurpose(ALL_CHANNELS_ON),
        [NotificationPurpose.spaceCommunityJoined]: toPurpose(ALL_CHANNELS_ON),
      })
    )
  );
};

// ─── Callout reactions ───────────────────────────────────────────────────────

/**
 * Turn on every channel of `space.collaborationCalloutReaction`
 * ("someone reacted to a callout you published") for one user — the setting
 * the callout-reaction walks assert on in the bell dialog. Reads first and
 * returns a restore function for `afterAll`.
 */
export const enableCalloutReactionNotifications = (
  userId: string
): Promise<() => Promise<void>> =>
  pinPurpose(userId, NotificationPurpose.collaborationCalloutReaction, ALL_CHANNELS_ON);

// ─── Form responses (workspace#080) ─────────────────────────────────────────

/**
 * Pin the channels of `space.admin.collaborationCalloutFormResponseReceived`
 * ("someone submits a response to a Form in a Space you administer") for one
 * user to `pinned`. Same contract as `enableCalloutReactionNotifications`:
 * reads first, returns a restore function for `afterAll`.
 *
 * For the Global Admin persona that creates a walk's Subspace: the creator
 * holds the Subspace ADMIN role (server `SpaceService.assignUserToRoles`), so
 * it is a legitimate recipient of every Form-response admin notification, and
 * its row on a shared stack is whatever the last suite left there.
 */
export const pinFormResponseNotifications = (
  userId: string,
  pinned: NotificationChannels
): Promise<() => Promise<void>> =>
  pinPurpose(userId, NotificationPurpose.collaborationCalloutFormResponseReceived, pinned);
