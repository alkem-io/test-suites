import { execute, registerTestUser, setSetting, unwrap, type TestUserAccount } from '@alkemio/tests-lib';
import { createConversation, sendMessageToConversation } from '@functional-api/communications/conversations/conversation.request.params';
import { readNotificationPrefs, updateNotificationPrefs } from '@functional-api/push-notifications/push-notifications.request.params';
import { inAppRows, settle } from '../notification.helpers';

/**
 * Conversation-message notification settings (034 US3) on Phoenix: two purposes, `user_conversation_message_direct`
 * and `user_conversation_message_group`, each with channels email + push only (config.notificationKinds) and defaults
 * email OFF, push ON. A user's choices are the one JSON setting `notification_prefs`.
 */
const DIRECT = 'user_conversation_message_direct';
const GROUP = 'user_conversation_message_group';
type Kind = { type: string; channels: string[]; defaults: Record<string, boolean>; pushDebounce: { quiet: number } };

const kinds = async () =>
  unwrap(
    await execute<{ config: { notificationKinds: Kind[] } }>(
      'query MessagingKinds { config { notificationKinds { type channels defaults pushDebounce: debounce(channel: "push") { quiet } } } }',
      {},
      'anonymous'
    ),
    'notification kinds'
  ).config.notificationKinds.filter(k => k.type === DIRECT || k.type === GROUP);

describe('Conversation-message notification settings (US3)', () => {
  describe('Defaults on a freshly registered account (US3-AS1)', () => {
    test('both messaging rows are present with mandated defaults: email OFF, inApp OFF, push ON', async () => {
      const user = await registerTestUser({ prefix: 'msg-defaults' });
      const prefs = await readNotificationPrefs(user.id, { session: user.session });

      expect(prefs[DIRECT]).toEqual({ email: false, push: true });
      expect(prefs[GROUP]).toEqual({ email: false, push: true });
      for (const kind of await kinds()) {
        expect(kind.channels.sort(), kind.type).toEqual(['email', 'push']);
        expect(kind.defaults, kind.type).toEqual({ email: false, push: true });
      }
    });
  });

  // Reported fixed by server-go #26 (CTO verdicts, 2026-12-11): the skip is off since that date. What was seen before:
  // PHOENIX DEFECT (seen 2026-12-10 on develop 8483734): a settings update that names one row resets every other row.
  // After the write of the direct row alone, the group row went from { email: true, push: false } back to its default
  // { email: false, push: true } and `mention.email` from false back to true. Expected (NTF-04, legacy FR-017): rows
  // and channels not named are left untouched. The control is in the same case: the direct row took the new value,
  // so the write itself was accepted. On Phoenix `setSettings(core, notification_prefs)` replaces the user's whole
  // set of choices by design (SetSetting in internal/app/settings.go: "replaces … the actor's notification
  // overrides"), so this may be ruled a change of contract with the merge left to the client, rather than a defect.
  // Not in the register: server-go develop changed this the same evening (commit 6fc9365, "Preserve omitted
  // notification preferences on partial writes"). Run this case against that version and take the skip off if it passes.
  describe('Settings merge field-by-field (FR-017)', () => {
    test('updating the direct row leaves the group row (and other user-notification rows) untouched', async () => {
      const user = await registerTestUser({ prefix: 'msg-merge' });
      const actor = { session: user.session };
      // Two rows away from their defaults: the group chat row and one row that has nothing to do with chat.
      await updateNotificationPrefs(user.id, { [GROUP]: { email: true, push: false }, mention: { email: false } }, actor);
      const before = await readNotificationPrefs(user.id, actor);
      expect(before[GROUP]).toEqual({ email: true, push: false });
      expect(before.mention.email).toBe(false);

      // An update that names the direct row only.
      const written = await setSetting(user.id, 'core', 'notification_prefs', { [DIRECT]: { email: true, push: true } }, actor);
      expect(written.error, JSON.stringify(written.error)).toBeUndefined();

      const after = await readNotificationPrefs(user.id, actor);
      expect(after[DIRECT]).toEqual({ email: true, push: true });
      expect({ ...after, [DIRECT]: before[DIRECT] }).toEqual(before);
    });
  });

  describe('In-app is permanently OFF regardless of the stored preference (US3-AS3, FR-003)', () => {
    test('forcing the stored inApp flag to true via updateUserSettings never produces an in-app notification', async () => {
      const [a, b]: TestUserAccount[] = await Promise.all(['msg-inapp-a', 'msg-inapp-b'].map(prefix => registerTestUser({ prefix })));
      const prefs = await readNotificationPrefs(b.id, { session: b.session });
      const forced = await setSetting(
        b.id,
        'core',
        'notification_prefs',
        { ...prefs, [DIRECT]: { email: false, push: true, inapp: true } },
        { session: b.session }
      );
      const t0 = new Date(Date.now() - 1_000).toISOString();

      const room = (await createConversation({ session: a.session }, [b.id])).body.room_id as string;
      await sendMessageToConversation({ session: a.session }, room, 'hello');
      // The direct digest is dispatched once the push quiet period has passed; an in-app leak would land then.
      const quiet = (await kinds()).find(k => k.type === DIRECT)!.pushDebounce.quiet;
      await settle((quiet + 30) * 1_000);

      expect(forced.error === undefined || forced.error.errors.length > 0).toBe(true);
      expect((await inAppRows(b, t0)).filter(r => r.type === DIRECT || r.type === GROUP)).toEqual([]);
    }, 600_000);
  });
});
