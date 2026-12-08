import { registerTestUser, TestUser, type TestUserAccount } from '@alkemio/tests-lib';
import {
  generateFakePushSubscription,
  getMyPushSubscriptions,
  getVapidPublicKey,
  subscribeToPushNotifications,
  unsubscribeFromPushNotifications,
} from './push-notifications.request.params';

/**
 * Push device registration on Phoenix: `subscribePush` / `unsubscribePush` / `viewer.pushSubscriptions`, the VAPID
 * key on `config.vapidPublicKey`. Every subscription is made by run-unique throwaway users (never a shared persona,
 * whose list other specs touch).
 */
let userA: TestUserAccount;
let userB: TestUserAccount;
const a = () => ({ session: userA.session });
const b = () => ({ session: userB.session });

beforeAll(async () => {
  userA = await registerTestUser({ prefix: 'push-life-a' });
  userB = await registerTestUser({ prefix: 'push-life-b' });
});

const subscribe = async (actor: { session: any }, label: string, userAgent?: string) => {
  const sub = generateFakePushSubscription(label);
  const res = await subscribeToPushNotifications(sub.endpoint, sub.p256dh, sub.auth, actor, userAgent);
  expect(res.error).toBeUndefined();
  return { ...sub, row: res.data!.subscribePush };
};

const listIds = async (actor: { session: any }) =>
  (await getMyPushSubscriptions(actor)).data!.viewer.pushSubscriptions.map(s => s.id);

describe('Push Subscriptions - VAPID Public Key', () => {
  test('should return a VAPID public key for authenticated user', async () => {
    const { vapidPublicKey, error } = await getVapidPublicKey(TestUser.GLOBAL_ADMIN);
    expect(error).toBeUndefined();
    expect(typeof vapidPublicKey).toBe('string');
    expect(vapidPublicKey!.length).toBeGreaterThan(0);
  });

  test('should return the same VAPID key for different users', async () => {
    const one = await getVapidPublicKey(TestUser.GLOBAL_ADMIN);
    const two = await getVapidPublicKey(TestUser.SPACE_ADMIN);
    expect(one.vapidPublicKey).toEqual(two.vapidPublicKey);
  });

  test('should return VAPID key for non-space member (authenticated user)', async () => {
    const { vapidPublicKey } = await getVapidPublicKey(TestUser.NON_SPACE_MEMBER);
    expect(vapidPublicKey).toBeTruthy();
  });
});

describe('Push Subscriptions - Subscribe', () => {
  test('should create a new push subscription', async () => {
    const { row } = await subscribe(a(), 'subscribe-test', 'Mozilla/5.0 Test Browser');
    expect(row.id).toBeTruthy();
    expect(row.transport).toBe('webpush');
    expect(row.status.toUpperCase()).toBe('ACTIVE');
    expect(row.userAgent).toBe('Mozilla/5.0 Test Browser');
  });

  test('should update existing subscription when same endpoint is used', async () => {
    const first = await subscribe(a(), 'upsert-test', 'Browser v1');
    const again = await subscribeToPushNotifications(first.endpoint, first.p256dh, first.auth, a(), 'Browser v2');
    expect(again.data?.subscribePush.id).toBe(first.row.id);
    expect(again.data?.subscribePush.userAgent).toBe('Browser v2');
  });

  test('should fail with invalid subscription data', async () => {
    const res = await subscribeToPushNotifications('', 'some-key', 'some-auth', a());
    expect(res.error?.errors[0].code).toBe('VALIDATION');
  });
});

describe('Push Subscriptions - Unsubscribe', () => {
  test('should unsubscribe an existing push subscription', async () => {
    const { row } = await subscribe(a(), 'unsubscribe-test');
    const res = await unsubscribeFromPushNotifications(row.id, a());
    expect(res.data?.unsubscribePush).toBe(true);
  });

  test('should fail when unsubscribing with invalid subscription ID', async () => {
    const res = await unsubscribeFromPushNotifications('00000000-0000-0000-0000-000000000000', a());
    expect(res.error ?? res.data?.unsubscribePush === false).toBeTruthy();
  });

  test('should not allow unsubscribing another users subscription', async () => {
    const { row } = await subscribe(a(), 'cross-user-test');
    const res = await unsubscribeFromPushNotifications(row.id, b());
    expect(res.error ?? res.data?.unsubscribePush === false).toBeTruthy();
    expect(await listIds(a())).toContain(row.id);
  });
});

describe('Push Subscriptions - List (myPushSubscriptions)', () => {
  test('should return no ACTIVE subscriptions for a user who has none', async () => {
    const fresh = await registerTestUser({ prefix: 'push-none' });
    const res = await getMyPushSubscriptions({ session: fresh.session });
    expect(res.error).toBeUndefined();
    expect(res.data!.viewer.pushSubscriptions.filter(s => s.status.toUpperCase() === 'ACTIVE')).toEqual([]);
  });

  test('should list all active subscriptions for the current user', async () => {
    const one = await subscribe(a(), 'list-test-1', 'Chrome on Windows');
    const two = await subscribe(a(), 'list-test-2', 'Firefox on Linux');
    const ids = await listIds(a());
    expect(ids).toEqual(expect.arrayContaining([one.row.id, two.row.id]));
  });

  test('should not show other users subscriptions', async () => {
    const { row } = await subscribe(a(), 'isolation-test', 'A Browser');
    expect(await listIds(b())).not.toContain(row.id);
  });

  // PSH-12, ruling F3 (Product, 2026-11-20): "switched-off subscriptions stay listed, as today … The Quality Lead
  // rewrites the skipped case to expect them." The legacy case expected the row to be gone.
  test('should keep listing an unsubscribed subscription, as switched off', async () => {
    const { row } = await subscribe(a(), 'removed-test');
    const kept = await subscribe(a(), 'kept-test');
    const status = async (id: string) =>
      (await getMyPushSubscriptions(a())).data!.viewer.pushSubscriptions.find(s => s.id === id)?.status.toUpperCase();
    expect(await status(row.id)).toBe('ACTIVE');

    const res = await unsubscribeFromPushNotifications(row.id, a());

    expect(res.error).toBeUndefined();
    expect(await status(row.id)).toBe('DISABLED');
    // The other subscription of the same person is untouched, and nobody else sees either.
    expect(await status(kept.row.id)).toBe('ACTIVE');
    expect(await listIds(b())).not.toContain(row.id);
  });
});

describe('Push Subscriptions - Max subscriptions cap (10)', () => {
  test('should replace oldest subscription when exceeding max limit of 10', async () => {
    const capUser = await registerTestUser({ prefix: 'push-cap' });
    const actor = { session: capUser.session };
    const ids: string[] = [];
    for (let i = 0; i < 10; i++) ids.push((await subscribe(actor, `cap-test-${i}`, `Device ${i}`)).row.id);
    expect((await listIds(actor)).length).toBe(10);

    const eleventh = await subscribe(actor, 'cap-test-11', 'Device 11');
    const after = await listIds(actor);
    expect(after.length).toBe(10);
    expect(after).toContain(eleventh.row.id);
    expect(after).not.toContain(ids[0]);
  });
});

describe('Push Subscriptions - Subscription fields', () => {
  test('should return correct fields on subscription creation', async () => {
    const { row } = await subscribe(a(), 'fields-test', 'Field Test Agent');
    expect(Object.keys(row).sort()).toEqual(['id', 'status', 'transport', 'userAgent']);
    expect(row.userAgent).toBe('Field Test Agent');
  });

  test('should be accessible via myPushSubscriptions with all fields', async () => {
    const { row } = await subscribe(a(), 'fields-list-test', 'List Agent');
    const listed = (await getMyPushSubscriptions(a())).data!.viewer.pushSubscriptions.find(s => s.id === row.id);
    expect(listed).toEqual(row);
  });
});
