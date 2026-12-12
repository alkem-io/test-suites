import { readPlatformConfig, registerTestUser, TestUser, type TestUserAccount } from '@alkemio/tests-lib';
import {
  generateFakePushSubscription,
  getMyPushSubscriptions,
  getVapidPublicKey,
  pushSubscriptionTypeFields,
  subscribeToPushNotifications,
  unsubscribeFromPushNotifications,
  validAuth,
  validP256dh,
} from './push-notifications.request.params';

/**
 * Push subscription hardening on Phoenix (`subscribePush` / `unsubscribePush` / `viewer.pushSubscriptions`).
 * Refusals are asserted by code (Phoenix messages are generic). Throwaway users only.
 */
let userA: TestUserAccount;
let userB: TestUserAccount;
const a = () => ({ session: userA.session });
const b = () => ({ session: userB.session });

beforeAll(async () => {
  userA = await registerTestUser({ prefix: 'push-sec-a' });
  userB = await registerTestUser({ prefix: 'push-sec-b' });
});

const refused = (res: { error?: { errors: { code?: string }[] } }) => res.error?.errors[0]?.code;

describe('Push Subscriptions - Input Validation', () => {
  // Key sizes are bound since server-go #46 (2026-12-11; register PSH-16): the public key is 65 bytes and the auth
  // secret 16 bytes. In each case only the key under test is wrong: the endpoint and the other key are valid, so a
  // VALIDATION answer can only come from that key. The first case is the control that such a request is accepted.
  test('control: a subscription with a 65-byte key and a 16-byte auth secret is accepted', async () => {
    const sub = generateFakePushSubscription('key-control');
    const res = await subscribeToPushNotifications(sub.endpoint, sub.p256dh, sub.auth, a());
    expect(res.error).toBeUndefined();
    expect(res.data!.subscribePush.status.toUpperCase()).toBe('ACTIVE');
  });

  test('should reject oversized p256dh key', async () => {
    const sub = generateFakePushSubscription('p256dh-oversize');
    const res = await subscribeToPushNotifications(sub.endpoint, 'A'.repeat(500), sub.auth, a());
    expect(refused(res)).toBe('VALIDATION');
  });

  test('should reject oversized auth key', async () => {
    const sub = generateFakePushSubscription('auth-oversize');
    const res = await subscribeToPushNotifications(sub.endpoint, sub.p256dh, 'B'.repeat(500), a());
    expect(refused(res)).toBe('VALIDATION');
  });

  test('should reject keys one byte off the Web Push sizes', async () => {
    const sub = generateFakePushSubscription('key-boundary');
    const bytes = (n: number) => Buffer.alloc(n, 4).toString('base64url');
    for (const [p256dh, auth] of [[bytes(64), sub.auth], [bytes(66), sub.auth], [sub.p256dh, bytes(15)], [sub.p256dh, bytes(17)]]) {
      expect(refused(await subscribeToPushNotifications(sub.endpoint, p256dh, auth, a())), `${p256dh.length}/${auth.length} characters`).toBe('VALIDATION');
    }
  });

  test('should reject empty p256dh key', async () => {
    const res = await subscribeToPushNotifications('https://fcm.googleapis.com/fcm/send/empty-key-test', '', validAuth(), a());
    expect(refused(res)).toBe('VALIDATION');
  });

  test('should reject empty auth key', async () => {
    const res = await subscribeToPushNotifications('https://fcm.googleapis.com/fcm/send/empty-auth-test', validP256dh(), '', a());
    expect(refused(res)).toBe('VALIDATION');
  });

  test('should reject non-UUID subscriptionID on unsubscribe', async () => {
    const res = await unsubscribeFromPushNotifications('not-a-valid-uuid', a());
    expect(res.error).toBeDefined();
  });

  test('should reject SQL injection attempt in subscriptionID', async () => {
    const res = await unsubscribeFromPushNotifications("'; DROP TABLE push_subscription; --", a());
    expect(res.error).toBeDefined();
    // The table is still there: a subscription can still be made and listed.
    const sub = generateFakePushSubscription('after-injection');
    const ok = await subscribeToPushNotifications(sub.endpoint, sub.p256dh, sub.auth, a());
    expect(ok.error).toBeUndefined();
  });

  test('should reject special characters in endpoint', async () => {
    const res = await subscribeToPushNotifications('<script>alert("xss")</script>', validP256dh(), validAuth(), a());
    expect(refused(res)).toBe('VALIDATION');
  });
});

describe('Push Subscriptions - SSRF / Endpoint Validation', () => {
  const rejects = (endpoint: string) => async () => {
    const res = await subscribeToPushNotifications(endpoint, validP256dh(), validAuth(), a());
    expect(refused(res)).toBe('VALIDATION');
  };
  test('should reject internal network endpoint (localhost)', rejects('http://localhost:8080/internal-service'));
  test('should reject cloud metadata endpoint (AWS IMDS)', rejects('http://169.254.169.254/latest/meta-data/'));
  test('should reject private IP range endpoint', rejects('http://10.0.0.1:3000/api'));
  test('should reject non-HTTPS endpoint', rejects('http://push.example.com/subscription'));
  test('should reject file protocol endpoint', rejects('file:///etc/passwd'));
});

describe('Push Subscriptions - VAPID Key Security', () => {
  test('should return a valid base64url-encoded VAPID public key', async () => {
    const { vapidPublicKey } = await getVapidPublicKey(TestUser.GLOBAL_ADMIN);
    expect(vapidPublicKey!.length).toBeGreaterThanOrEqual(80);
    expect(vapidPublicKey).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  test('should not expose VAPID private key in public key query', async () => {
    const res = await readPlatformConfig(TestUser.GLOBAL_ADMIN);
    expect(res.error).toBeUndefined();
    const text = JSON.stringify(res.data).toLowerCase();
    expect(text).not.toContain('privatekey');
    expect(text).not.toContain('vapidprivate');
    expect(text).not.toContain('vapid_private');
  });
});

describe('Push Subscriptions - Authorization Edge Cases', () => {
  test('should return identical error for unauthorized vs nonexistent subscription ID', async () => {
    const sub = generateFakePushSubscription('authz-enum-test');
    const created = await subscribeToPushNotifications(sub.endpoint, sub.p256dh, sub.auth, a());
    const realId = created.data!.subscribePush.id;

    const wrongUser = await unsubscribeFromPushNotifications(realId, b());
    const fakeId = await unsubscribeFromPushNotifications('11111111-1111-1111-1111-111111111111', b());
    // Same answer either way, so a foreign id cannot be told from a missing one.
    expect(JSON.stringify(wrongUser.error ?? wrongUser.data)).toEqual(JSON.stringify(fakeId.error ?? fakeId.data));
  });

  test('should not expose subscription details (endpoint, keys) in list query', async () => {
    const sub = generateFakePushSubscription('no-leak-test');
    const created = await subscribeToPushNotifications(sub.endpoint, sub.p256dh, sub.auth, a(), 'Leak Test Browser');
    const subId = created.data!.subscribePush.id;

    const fields = (await pushSubscriptionTypeFields(a())).data?.__type?.fields.map(f => f.name) ?? [];
    expect(fields).not.toEqual(expect.arrayContaining(['endpoint']));
    for (const secret of ['endpoint', 'keys', 'p256dh', 'auth']) expect(fields).not.toContain(secret);

    const found = (await getMyPushSubscriptions(a())).data!.viewer.pushSubscriptions.find(s => s.id === subId);
    expect(found?.userAgent).toBe('Leak Test Browser');
    expect(JSON.stringify(found)).not.toContain(sub.p256dh);
    expect(JSON.stringify(found)).not.toContain(sub.auth);
  });
});

describe('Push Subscriptions - Subscription Cap', () => {
  // PSH-10 (038 FR-008): "A person has at most 10 active browser subscriptions. One more removes the oldest."
  // Ruled on 2026-12-11 (CTO verdicts on the notification run): the limit holds for registrations made one after
  // another. Registrations sent at the same moment can pass it, as on the old server; closing that needs a lock and
  // was declined, so the concurrent case is dropped. The one-more-removes-the-oldest behaviour is in
  // push-subscriptions-lifecycle ('should replace oldest subscription when exceeding max limit of 10').
  test('should hold the limit of 10 for 15 registrations made one after another', async () => {
    const capUser = await registerTestUser({ prefix: 'push-cap' });
    const actor = { session: capUser.session };
    for (let i = 0; i < 15; i++) {
      const sub = generateFakePushSubscription(`cap-${i}`);
      const res = await subscribeToPushNotifications(sub.endpoint, sub.p256dh, sub.auth, actor, `Device ${i}`);
      expect(res.error, `registration ${i}`).toBeUndefined();
    }
    const active = (await getMyPushSubscriptions(actor)).data!.viewer.pushSubscriptions.filter(s => s.status.toUpperCase() === 'ACTIVE');
    expect(active).toHaveLength(10);
    // The ten that remain are the newest ten.
    expect(active.map(s => s.userAgent).sort()).toEqual(Array.from({ length: 10 }, (_, i) => `Device ${i + 5}`).sort());
  });
});

describe('Push Subscriptions - Endpoint registered by a second user', () => {
  // Ruled on 2026-12-11 (CTO verdicts on the notification run; closes F2a / PSH-09): an endpoint is a per-device
  // secret from the browser, so when another user subscribes with it the subscription moves to that user, as on the
  // old server — a shared device switches accounts. The previous user no longer holds it.
  test('an endpoint subscribed by user A after user B moves to A and leaves B', async () => {
    const sub = generateFakePushSubscription('handover-test');
    const resB = await subscribeToPushNotifications(sub.endpoint, sub.p256dh, sub.auth, b(), 'B device');
    const bId = resB.data!.subscribePush.id;
    expect((await getMyPushSubscriptions(b())).data!.viewer.pushSubscriptions.map(s => s.id)).toContain(bId);

    const resA = await subscribeToPushNotifications(sub.endpoint, sub.p256dh, sub.auth, a(), 'A device');
    expect(resA.error).toBeUndefined();
    const aId = resA.data!.subscribePush.id;

    const ofA = (await getMyPushSubscriptions(a())).data!.viewer.pushSubscriptions;
    const mine = ofA.find(s => s.id === aId);
    expect(mine?.status.toUpperCase()).toBe('ACTIVE');
    expect(mine?.userAgent).toBe('A device');
    // B holds neither the old row nor the new one: no push for this device goes to B any more.
    const idsOfB = (await getMyPushSubscriptions(b())).data!.viewer.pushSubscriptions.map(s => s.id);
    expect(idsOfB).not.toContain(bId);
    expect(idsOfB).not.toContain(aId);
    // B cannot remove what is now A's: the request is not carried out and A's subscription stays switched on (a
    // switched-off one stays listed, so being listed alone would not show it).
    const foreign = await unsubscribeFromPushNotifications(aId, b());
    expect(foreign.error ?? foreign.data?.unsubscribePush === false).toBeTruthy();
    const after = (await getMyPushSubscriptions(a())).data!.viewer.pushSubscriptions.find(s => s.id === aId);
    expect(after?.status.toUpperCase()).toBe('ACTIVE');
  });
});
