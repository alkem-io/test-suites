/**
 * A chat digest push does not use up the push allowance of its recipient (legacy 034 FR-012, US4-AS2).
 *
 * Phoenix limits the pushes to one recipient per minute (10 in the seed) and does not count digest pushes against
 * that limit (server-go docs/events-notifications-search.md, "Push devices"; the allowance is joined in at intake,
 * internal/adapter/postgres/queries/notification_intake.sql).
 *
 * PHOENIX GAP (seen 2026-12-10 on develop 8483734): not observable. Both halves of the case are pushes — the chat
 * digest and the push of another kind that must still go out after it — and a push cannot be read: core posts
 * web-push itself to the `https` endpoint of the subscription, there is no queue (the legacy case counted publishes
 * on a RabbitMQ queue), and the API gives neither a count of pushes sent nor the allowance that is left
 * (messaging.support.ts). The rule is covered by the server's own tests only.
 * Re-checked 2026-12-14 on develop 3f4861a: still open; `PushSubscription` is still id, transport, status, userAgent
 * (notifications.graphql), and neither the schema nor `ops` gives a count of pushes sent or the allowance left.
 */
describe('Messaging digests never decrement the shared push throttle (US4-AS2, FR-012)', () => {
  test.skip('after a messaging digest push, a non-messaging push for the same user still publishes', () => {});
});
