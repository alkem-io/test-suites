/**
 * Who receives each platform-admin notification (027: N1; workspace#065 routing table, FR-011, FR-013).
 *
 *   user profile created → Users Admin
 *   user profile removed → Users Admin, minus the operator who removed
 *   L0 space created     → Support, License Manager
 *   global role changed  → Roles Admin, minus the operator; a Feature-role grant tells nobody
 *   Content Full Access receives none of them.
 *
 * COVERED ELSEWHERE (checked 2026-12-08 on develop d455e66): the same table is proven against Phoenix, by real
 * delivery to one throwaway holder of every platform role, in
 * `functional-api/notifications/platform/platform-admin-notification-routing.it-spec.ts` (which passes). Running it a
 * second time here would only double the mail on a stack with a single mail worker, so the four cases below stay as
 * skipped pointers, each naming the case that proves it. Nothing of N1 is left without a case there.
 */
describe('N1.admin-notification-routing', () => {
  // COVERED ELSEWHERE: PLATFORM_ADMIN_USER_PROFILE_CREATED › "emailRecipients: resolves the routed roles and no other role holder".
  test.skip('user profile created → Users Admin only', () => {});

  // COVERED ELSEWHERE, not a defect: PLATFORM_ADMIN_GLOBAL_ROLE_CHANGED › "emailRecipients: …" (Roles Admin only) and
  // "the acting operator is left out on every channel, and nobody else is". The Feature-role half is there too, as the
  // case "giving a feature role notifies nobody; giving a platform role to the same user does" (it runs and passes;
  // what failed on 2026-12-08 was fixed by server-go #26).
  test.skip('global role changed → Roles Admin only, minus the operator; a Feature-role grant emits nothing', () => {});

  // COVERED ELSEWHERE, not a defect: PLATFORM_ADMIN_SPACE_CREATED › "emailRecipients: …" (Support + License Manager),
  // for a PUBLIC space; a space that is not PUBLIC is announced the same way in notifications/platform/space-creation
  // (that case runs since server-go #43, 2026-12-11).
  test.skip('L0 space created → Support and License Manager only', () => {});

  // COVERED ELSEWHERE: PLATFORM_ADMIN_USER_PROFILE_REMOVED › "emailRecipients: …" (Users Admin only) and "the acting operator is
  // left out on every channel, and nobody else is" (a second Users Admin removes the user).
  test.skip('user profile removed → Users Admin only, minus the operator who removed', () => {});
});
