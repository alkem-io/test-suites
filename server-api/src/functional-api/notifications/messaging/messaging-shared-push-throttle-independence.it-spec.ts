/**
 * Messaging digests never decrement a shared push throttle (034 FR-012).
 */

// PHOENIX GAP: push is observable only as a RabbitMQ publish in legacy; Phoenix has no such queue (core posts web-push itself) and no shared push throttle.
describe('Messaging digests never decrement the shared push throttle (US4-AS2, FR-012)', () => {
  test.skip('after a messaging digest push, a non-messaging push for the same user still publishes', () => {});
});

