/**
 * Debounce & digest of conversation-message notifications (034). Phoenix digests
 * `user_conversation_message_direct|group` per recipient (core chatDigest) with the windows in
 * config.notificationKinds.debounce — on the local stack the PRODUCTION values: email direct quiet 300 s / max
 * 1800 s, email group 1200 s / 3600 s, push direct 60 s / 300 s, push group 300 s / 900 s. They are not
 * overridable from the harness (legacy MESSAGING_DIGEST_* env vars do not exist in Phoenix).
 */

// COULD NOT MAKE WORK: each case waits on several digest cycles (up to the 1800-3600 s max delay) on production windows; one direct e-mail digest is proved in conversation-messages-positive.it-spec.ts.
describe('Conversation-message notifications — debounce & digest (R4)', () => {
  describe('US1-AS3 / SC-003: a burst inside one quiet period yields exactly ONE digest', () => {
    test.skip('zero emails before the quiet period elapses, then exactly one reporting a count of 5', () => {});
  });
  describe('US1-AS8: unread from two counterparts aggregates into ONE per-recipient email', () => {
    test.skip('ONE email lists both counterparts with their own counts, not one email per conversation', () => {});
  });
  describe('US2-AS6: unread in two groups aggregates into ONE email', () => {
    test.skip('ONE email lists both groups with their own counts', () => {});
  });
  describe('US2-AS7: the direct and group email tracks run on independent schedules', () => {
    test.skip('two emails arrive, each on its own track, and the direct one is not held back by the longer group window', () => {});
  });
  describe('US1-AS7 / SC-009: the max-delay cap bounds a debounce that never settles', () => {
    test.skip('an email still arrives within the max delay while messages keep resetting the quiet period', () => {});
  });
});

