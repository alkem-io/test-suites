/**
 * Signing out when there is no session left to end (server-go#163, fixed by server-go#200, release 87).
 *
 * Defect: `GET /api/auth/oidc/logout` answered by why the session was missing, not by who asked. Without a cookie it
 * answered 204 — to a page navigation that is a dead end, the browser stays where it is. That is how sign-out after
 * deleting one's own account hung on a spinner: the account's sessions are revoked first, so the browser arrives at
 * the logout address with no session. With a cookie the server did not know it answered 302, which the web
 * client's own check reads as "sign out could not be confirmed".
 *
 * Expected since the fix, whatever the reason the session is missing: a page navigation is sent on to the local
 * signed-out page, and any other request is answered 204 ("nothing left to end").
 *
 * Decision table: why there is no session (no cookie | a cookie the server does not know) x who asks (a page
 * navigation | a script). The redirect goes to the signed-out page only when the request names exactly that page;
 * anything else, a foreign address included, lands on the home page.
 */
import http from 'node:http';
import https from 'node:https';
import { testConfig } from '@alkemio/tests-lib';

const LOGOUT = `${testConfig.baseUrl}/api/auth/oidc/logout`;
const SIGNED_OUT_PAGE = `${testConfig.baseUrl}/logout`;

/**
 * Sent with node's own http client: `fetch` does not let a caller set `Sec-Fetch-Mode` (a forbidden header name), and
 * the mode is what tells a page navigation from a script.
 */
const askToLogOut = (options: { cookie?: string; navigation: boolean; returnTo?: string }) => {
  const url = new URL(options.returnTo ? `${LOGOUT}?post_logout_redirect_uri=${encodeURIComponent(options.returnTo)}` : LOGOUT);
  const headers = { 'sec-fetch-mode': options.navigation ? 'navigate' : 'cors', ...(options.cookie ? { cookie: options.cookie } : {}) };
  return new Promise<{ status: number | undefined; to: string | null }>((resolve, reject) => {
    (url.protocol === 'https:' ? https : http)
      .get(url, { headers }, response => {
        response.resume();
        const location = response.headers.location;
        resolve({ status: response.statusCode, to: location ? new URL(location, testConfig.baseUrl).href : null });
      })
      .on('error', reject);
  });
};

describe.each([
  ['no session cookie', undefined],
  ['a session cookie the server does not know', 'alkemio_session=not-a-session'],
])('logout with %s', (_why, cookie) => {
  test('a page navigation is sent on to the signed-out page', async () => {
    expect(await askToLogOut({ cookie, navigation: true, returnTo: SIGNED_OUT_PAGE })).toEqual({ status: 302, to: SIGNED_OUT_PAGE });
  });

  test('a script is answered "nothing left to end", with no redirect', async () => {
    expect(await askToLogOut({ cookie, navigation: false, returnTo: SIGNED_OUT_PAGE })).toEqual({ status: 204, to: null });
  });

  test.each([
    ['no return address', undefined],
    ['a foreign return address', 'https://example.org/after'],
  ])('a page navigation with %s lands on the home page', async (_class, returnTo) => {
    expect(await askToLogOut({ cookie, navigation: true, returnTo })).toEqual({ status: 302, to: `${testConfig.baseUrl}/` });
  });
});
