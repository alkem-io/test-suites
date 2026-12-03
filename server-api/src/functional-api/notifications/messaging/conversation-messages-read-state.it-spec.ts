/**
 * Reading a conversation cancels its pending digest (034 US5). Phoenix reads unread counts per room at digest time
 * (chatDigest → reads.Unread).
 */

// COULD NOT MAKE WORK: every case needs one or more full digest windows (300-1800 s) and a push observation (no RabbitMQ queue).
describe('Conversation-message notifications — read state cancels the digest (US5)', () => {
  describe('US1-AS6 / SC-008: reading before the timer fires cancels every channel', () => {
    test.skip('send, read before the quiet period elapses, then zero emails AND zero push publishes', () => {});
  });
  describe('US5-AS4: reading two of three conversations leaves a digest naming only the third', () => {
    test.skip('the digest names only the unread conversation, with its count', () => {});
  });
  describe('US5-AS3: reading AFTER a digest was dispatched starts a fresh cycle', () => {
    test.skip('a message after the read receipt advances produces a NEW digest', () => {});
  });
});

