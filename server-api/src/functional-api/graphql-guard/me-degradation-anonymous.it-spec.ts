/**
 * `me` graceful degradation for callers with no resolved actor
 * (server#6315, PR #6324 — spec `107-oidc-session-revocation`, User Story 2; graphql-guard.md GQL-01/02/04/06/20/21).
 *
 * On Phoenix `me` is `viewer` (+ `unread`, pending memberships, `matrix`) and the top-level `notifications`
 * connection. A caller without credentials is served as the anonymous viewer: every field returns its empty value,
 * never an error. A caller whose credentials cannot be used (an ended session, a garbage cookie) is refused as a
 * whole with 401 UNAUTHENTICATED and its cookie cleared — and the two refusals cannot be told apart.
 *
 * Scenarios: SRA-G1, SRA-G2, SRA-G3, SRA-G4, SRA-R1, SRA-N2.
 */
import { logout, registerTestUser, type TestUserAccount } from '@alkemio/tests-lib';
import {
  ANONYMOUS_VIEWER_ID,
  postGraphqlRaw,
  notificationsPageQuery,
  viewerCompositeQuery,
  viewerIdentityProbeQuery,
  viewerMatrixQuery,
  type NotificationsPage,
  type ViewerCompositeData,
  type ViewerIdentityProbeData,
  type ViewerMatrixData,
} from './me-degradation.request.params';

// A throwaway user signed in for SRA-G4, and a second one whose session is ended in beforeAll so its cookie is
// orphaned for the whole file (Phoenix cannot delete an account; an ended session is the orphaned credential).
let signedIn: TestUserAccount;
let ended: TestUserAccount;

beforeAll(async () => {
  signedIn = await registerTestUser({ prefix: 'me-degradation' });
  ended = await registerTestUser({ prefix: 'me-degradation-ended' });
  await logout(ended.session);
}, 180_000);

describe('me degradation - anonymous caller', () => {
  test('SRA-G1 - anonymous me degrades across all seven guards instead of erroring', async () => {
    const response = await postGraphqlRaw<ViewerCompositeData>(viewerCompositeQuery);

    expect(response.status).toEqual(200);
    expect(response.body.errors).toBeUndefined();

    const viewer = response.body.data?.viewer;
    expect(viewer?.id).toEqual(ANONYMOUS_VIEWER_ID);
    expect(viewer?.actor).toBeNull();
    expect(viewer?.platformRoles).toEqual([]);
    expect(viewer?.platformPrivileges).toEqual([]);
    expect(viewer?.session).toEqual({ authenticated: false, fresh: false, authMethods: [] });
    expect(viewer?.unread).toEqual({ notifications: 0, byCategory: [] });
    expect(viewer?.pendingInvitations).toEqual([]);
    expect(viewer?.pendingApplications).toEqual([]);
    expect(viewer?.recentSpaces).toEqual([]);
    expect(viewer?.matrix).toBeNull();
    expect(response.body.data?.notifications.edges).toEqual([]);
  });

  test('SRA-G2 - degraded paginated field returns the contract empty page', async () => {
    const response = await postGraphqlRaw<{ notifications: NotificationsPage }>(notificationsPageQuery);

    expect(response.status).toEqual(200);
    expect(response.body.errors).toBeUndefined();

    const notifications = response.body.data?.notifications;
    expect(notifications?.edges).toEqual([]);
    expect(notifications?.totalCount ?? 0).toEqual(0);
    expect(notifications?.pageInfo).toEqual({
      hasNextPage: false,
      hasPreviousPage: false,
      startCursor: null,
      endCursor: null,
    });
  });

  // Phoenix serves conversations natively over Matrix; the GraphQL entry to them is `viewer.matrix` (the caller's
  // Matrix access). For an anonymous caller it degrades to null — the nested resolver, not only its container.
  test('SRA-G3 - the nested conversations resolver degrades, not just its container', async () => {
    const response = await postGraphqlRaw<ViewerMatrixData>(viewerMatrixQuery);

    expect(response.status).toEqual(200);
    expect(response.body.errors).toBeUndefined();
    expect(response.body.data?.viewer.id).toEqual(ANONYMOUS_VIEWER_ID);
    expect(response.body.data?.viewer.matrix).toBeNull();
  });

  test('SRA-G4 - authenticated behaviour is unchanged', async () => {
    const response = await postGraphqlRaw<ViewerCompositeData>(viewerCompositeQuery, signedIn.session.cookieHeader);

    expect(response.status).toEqual(200);
    expect(response.body.errors).toBeUndefined();

    const viewer = response.body.data?.viewer;
    expect(viewer?.id).toEqual(signedIn.id);
    expect(viewer?.id).not.toEqual(ANONYMOUS_VIEWER_ID);
    expect(viewer?.actor?.id).toEqual(signedIn.id);
    expect(viewer?.session.authenticated).toBe(true);
    expect(viewer?.matrix?.userId).toContain(signedIn.id);

    // Shape, not fixture data — the caller's real values must not be coupled to.
    expect(typeof viewer?.unread.notifications).toEqual('number');
    expect(Array.isArray(viewer?.pendingInvitations)).toEqual(true);
    expect(Array.isArray(viewer?.pendingApplications)).toEqual(true);
    expect(Array.isArray(response.body.data?.notifications.edges)).toEqual(true);
  });

  test('SRA-R1 - no BAD_USER_INPUT or FORBIDDEN from the anonymous me', async () => {
    const response = await postGraphqlRaw<ViewerCompositeData>(viewerCompositeQuery);

    expect(response.body.errors).toBeUndefined();
    for (const code of ['VALIDATION', 'FORBIDDEN', 'NOT_FOUND', 'UNAUTHENTICATED', 'INTERNAL']) {
      expect(response.raw).not.toContain(code);
    }
  });

  // Legacy: a deleted account's still-valid bearer was indistinguishable from no credentials. Phoenix has neither
  // bearers nor account deletion; its credential is the BFF session cookie, and an unusable one is refused (GQL-02,
  // GQL-06: 401 + cookie cleared). The oracle that matters is then between unusable credentials: an ended session of
  // a real account must answer byte-for-byte like a cookie that never named any session.
  test('SRA-N2 - no existence oracle across bearer classes', async () => {
    const cookieName = ended.session.cookieName;
    const [noCredentials, orphaned, garbage] = await Promise.all([
      postGraphqlRaw<ViewerIdentityProbeData>(viewerIdentityProbeQuery),
      postGraphqlRaw<ViewerIdentityProbeData>(viewerIdentityProbeQuery, ended.session.cookieHeader),
      postGraphqlRaw<ViewerIdentityProbeData>(viewerIdentityProbeQuery, `${cookieName}=not-a-session-at-all`),
    ]);

    expect(noCredentials.status).toEqual(200);
    expect(noCredentials.body.data?.viewer.id).toEqual(ANONYMOUS_VIEWER_ID);

    for (const response of [orphaned, garbage]) {
      expect(response.status).toEqual(401);
      expect(response.body.errors?.[0]?.extensions?.code).toEqual('UNAUTHENTICATED');
      expect(response.body.data ?? null).toBeNull();
      expect(response.raw).not.toContain(ended.id);
      // The cookie is cleared so the browser can sign in again in one step.
      expect(response.setCookie.some(c => c.startsWith(`${cookieName}=;`) && /max-age=0/i.test(c))).toBe(true);
    }
    // Each error carries its own reference number (errorId, unique per request); the rest must match byte for byte.
    const withoutErrorId = (raw: string) => raw.replace(/"errorId":"[0-9a-f-]{36}"/g, '"errorId":""');
    expect(withoutErrorId(orphaned.raw)).toEqual(withoutErrorId(garbage.raw));
    expect(orphaned.setCookie).toEqual(garbage.setCookie);
  });
});
