import { inject } from 'vitest';
import type { Account } from './config';

export type GraphqlError = { message: string; path?: (string | number)[]; extensions?: { code?: string } };

export type GraphqlResult<T> = {
  /** HTTP status. The rebuilt server answers 422 for a refused document and 200 for resolver refusals. */
  status: number;
  data: T | null;
  errors: GraphqlError[];
  /** First error code (`FORBIDDEN`, `VALIDATION`, `NOT_FOUND`, ...), or undefined on success. */
  code: string | undefined;
};

/** One GraphQL request as `account`, or anonymously. Never throws on a GraphQL error: the spec asserts on it. */
export const graphql = async <T>(
  account: Account | 'anonymous',
  query: string,
  variables: Record<string, unknown> = {}
): Promise<GraphqlResult<T>> => {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (account !== 'anonymous') headers.cookie = inject('cookies')[account];
  const response = await fetch(`${inject('baseUrl')}/api/private/graphql`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ query, variables }),
  });
  const text = await response.text();
  let body: { data?: T | null; errors?: GraphqlError[] };
  try {
    body = JSON.parse(text);
  } catch {
    throw new Error(`GraphQL endpoint answered HTTP ${response.status} with a non-JSON body: ${text.slice(0, 200)}`);
  }
  const errors = body.errors ?? [];
  return { status: response.status, data: body.data ?? null, errors, code: errors[0]?.extensions?.code };
};

/** For set-up and read-back steps, where any error means the test cannot continue. */
export const graphqlOk = async <T>(
  account: Account | 'anonymous',
  query: string,
  variables: Record<string, unknown> = {}
): Promise<T> => {
  const result = await graphql<T>(account, query, variables);
  if (result.errors.length > 0 || result.data === null) {
    throw new Error(`GraphQL request failed (HTTP ${result.status}): ${JSON.stringify(result.errors)}`);
  }
  return result.data;
};
