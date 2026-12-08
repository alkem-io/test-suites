import type { BrowserContext, Page } from '@playwright/test';
import { PhoenixErrorCode, readNode, testConfig, TestUser, type GraphqlActor, type GraphqlResult } from '@alkemio/tests-lib';

/**
 * Unwrap a lib result or fail loudly with the GraphQL errors. The one place
 * a spec turns the lib's `{ data } | { error }` into a value; a set-up or
 * read-back that fails must stop the walk, never carry on with half a
 * fixture.
 */
export function must<T>(result: GraphqlResult<T>, what: string): T {
  if (result.error || result.data === undefined) {
    throw new Error(`${what} failed: ${JSON.stringify(result.error?.errors ?? 'no data')}`);
  }
  return result.data;
}

/**
 * Phoenix answers a missing entity and one the caller may not read alike (FC-D36): a null node, or NOT_FOUND.
 */
export const NOT_AVAILABLE_MESSAGE = 'not found';

/**
 * Whether a read answered "nothing here": no error and nothing returned (`found` picks the entity out of the
 * data), or exactly one NOT_FOUND / FORBIDDEN error.
 */
export function answeredNothing<T>(result: GraphqlResult<T>, found: (data: T) => unknown): boolean {
  if (!result.error) return result.data == null || found(result.data) == null;
  return (
    result.error.errors.length === 1 &&
    [PhoenixErrorCode.NOT_FOUND, PhoenixErrorCode.FORBIDDEN].includes(result.error.errors[0].code as never)
  );
}

/** Whether the platform admin can still read this node (a user, a space, …). */
export async function userStillPresent(userId: string): Promise<boolean> {
  const result = await readNode(userId, TestUser.GLOBAL_ADMIN);
  if (result.data?.node?.id === userId) return true;
  if (answeredNothing(result, data => data.node)) return false;
  throw new Error(
    `userStillPresent(${userId}): unexpected answer ${JSON.stringify(result.error?.errors ?? result.data)}`
  );
}

/**
 * The signed-in browser session as a lib actor: the context's cookies for the app origin, sent as one `Cookie`
 * header. A lib function called with it reads and writes exactly what the page itself would — the server-side
 * outcome of a UI action, as that user.
 */
export async function sessionActor(pageOrContext: Page | BrowserContext): Promise<GraphqlActor> {
  const context = 'context' in pageOrContext ? pageOrContext.context() : pageOrContext;
  const cookies = await context.cookies(testConfig.baseUrl);
  return { cookieHeader: cookies.map(c => `${c.name}=${c.value}`).join('; ') };
}
