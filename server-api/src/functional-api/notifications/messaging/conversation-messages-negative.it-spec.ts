/**
 * Negative matrix of conversation-message notifications (034). See conversation-messages-digest.it-spec.ts for the
 * Phoenix windows.
 */

// COULD NOT MAKE WORK: a negative is only proved after the max delay (email direct 1800 s, group 3600 s on the local stack), and push is not observable (no RabbitMQ queue: core posts to the subscription endpoint).
describe('Conversation-message notifications — negative matrix', () => {
  describe('Non-member never receives anything, even with the channel enabled (US2-AS3)', () => {
    test.skip('D (never invited) receives nothing while B (a real member) does', () => {});
  });
  describe('Removed member stops receiving — membership re-read at send time (US2-AS4)', () => {
    test.skip('C receives one email while a member, zero more once removed', () => {});
  });
  describe('Sender never notified of their own message (US1-AS4)', () => {
    test.skip('A (sender, email enabled) never appears as an email recipient', () => {});
  });
  describe('A disabled channel produces zero emits for that channel while others proceed (US2-AS5)', () => {
    test.skip('B (push disabled) gets no push while C (default) still does', () => {});
  });
  test.skip('VC/guidance-bot sender produces zero notifications (US4-AS1) — delegated, not fabricated here', () => {});
});

