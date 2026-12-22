import { print, type DocumentNode } from 'graphql';
import type { TypedDocumentNode } from '@graphql-typed-document-node/core';
import { testConfig } from '../config/config';
import { resolveActorCookie, type GraphqlActor } from './actor';

/**
 * Phoenix's GraphQL error codes (`phoenix/internal/adapter/graphql/errors.go` ErrorPresenter). The message
 * is a fixed generic text per code; the reason stays in the server log. `UNAUTHENTICATED` comes from the
 * session middleware as HTTP 401, `SESSION_STORE_UNAVAILABLE` as 503.
 */
export const PhoenixErrorCode = {
  NOT_FOUND: 'NOT_FOUND',
  FORBIDDEN: 'FORBIDDEN',
  CONFLICT: 'CONFLICT',
  /** `createSpace` with a handle another space under the same parent holds (server-go#371). */
  HANDLE_TAKEN: 'HANDLE_TAKEN',
  VALIDATION: 'VALIDATION',
  UNAVAILABLE: 'UNAVAILABLE',
  ENTITLEMENT: 'ENTITLEMENT',
  INTERNAL: 'INTERNAL',
  DELEGATION_UNSUPPORTED: 'DELEGATION_UNSUPPORTED',
  TEMPLATE_NOT_READY: 'TEMPLATE_NOT_READY',
  DOCUMENT_ACTION_UNAVAILABLE: 'DOCUMENT_ACTION_UNAVAILABLE',
  UNSUPPORTED_DOCUMENT_SESSION: 'UNSUPPORTED_DOCUMENT_SESSION',
  VISIT_BUDGET_EXHAUSTED: 'VISIT_BUDGET_EXHAUSTED',
  UNSUPPORTED_NODE_TYPE: 'UNSUPPORTED_NODE_TYPE',
  UNAUTHENTICATED: 'UNAUTHENTICATED',
  SESSION_STORE_UNAVAILABLE: 'SESSION_STORE_UNAVAILABLE',
} as const;
export type PhoenixErrorCode = (typeof PhoenixErrorCode)[keyof typeof PhoenixErrorCode];

export type GraphqlErrorItem = {
  message: string;
  /** `extensions.code`; `undefined` only for a transport failure without a GraphQL body. */
  code?: PhoenixErrorCode | string;
  path?: (string | number)[];
};

export type GraphqlFailure = {
  /** HTTP status of the response. */
  status: number;
  errors: GraphqlErrorItem[];
};

/**
 * What every lib call returns: exactly one of `data` and `error`. A response with both data and errors
 * (a partial result) is a failure; its `data` is kept in `partialData` for the rare spec that asserts on it.
 */
export type GraphqlResult<T> =
  | { data: T; error?: undefined }
  | { data?: undefined; error: GraphqlFailure; partialData?: Partial<T> | null };

export type AnyDocument<TResult, TVariables> =
  | TypedDocumentNode<TResult, TVariables>
  | DocumentNode
  | string;

const toText = (document: AnyDocument<unknown, unknown>): string =>
  typeof document === 'string' ? document : print(document);

/** Sends one GraphQL operation as `actor`. Never throws for a GraphQL or HTTP refusal; throws on a network failure. */
export const execute = async <TResult, TVariables = Record<string, never>>(
  document: AnyDocument<TResult, TVariables>,
  variables: TVariables,
  actor: GraphqlActor,
): Promise<GraphqlResult<TResult>> => {
  const cookie = await resolveActorCookie(actor);
  return postGraphql<TResult>(toText(document), variables, cookie);
};

/** The raw transport: a document text, variables and a Cookie header (or none). */
export const postGraphql = async <TResult>(
  query: string,
  variables: unknown,
  cookieHeader?: string,
  extraHeaders: Record<string, string> = {},
): Promise<GraphqlResult<TResult>> => {
  const response = await fetch(testConfig.graphqlUrl, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json',
      ...(cookieHeader ? { cookie: cookieHeader } : {}),
      ...extraHeaders,
    },
    body: JSON.stringify({ query, variables }),
  });
  const text = await response.text();
  let body: { data?: TResult | null; errors?: { message: string; path?: (string | number)[]; extensions?: { code?: string } }[] };
  try {
    body = JSON.parse(text);
  } catch {
    return {
      error: { status: response.status, errors: [{ message: text.slice(0, 500) || response.statusText }] },
    };
  }
  if (body.errors && body.errors.length > 0) {
    return {
      error: {
        status: response.status,
        errors: body.errors.map(e => ({ message: e.message, code: e.extensions?.code, path: e.path })),
      },
      partialData: body.data,
    };
  }
  if (!response.ok || body.data === undefined || body.data === null) {
    return { error: { status: response.status, errors: [{ message: `HTTP ${response.status}: ${text.slice(0, 300)}` }] } };
  }
  return { data: body.data };
};

/** The first error code of a failed result, `undefined` on success. */
export const errorCode = (result: GraphqlResult<unknown>): string | undefined =>
  result.error?.errors[0]?.code;

/** Unwraps a result for setup code: returns the data or throws with the operation's errors. */
export const unwrap = <T>(result: GraphqlResult<T>, what: string): T => {
  if (result.error) {
    const detail = result.error.errors.map(e => `${e.code ?? 'HTTP ' + result.error?.status}: ${e.message}${e.path ? ' @' + e.path.join('.') : ''}`).join('; ');
    throw new Error(`${what} failed — ${detail}`);
  }
  return result.data;
};
