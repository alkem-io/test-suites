import { isDeepStrictEqual } from 'node:util';
import { resolveActorCookie, testConfig, TestUser, TestUserManager, type GraphqlActor } from '@alkemio/tests-lib';

/**
 * Every comparison of a response in this directory goes through these
 * functions. Each returns whether it held and prints nothing: a spec asserts
 * the boolean under the check's name, so a failing check reports its name and
 * never a response, a message or an identifier.
 */

export type RawResponse = { status: number; body: unknown };

type GraphqlError = {
  message?: unknown;
  path?: unknown;
  extensions?: Record<string, unknown>;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UUID_ANYWHERE =
  /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

export const graphqlErrors = (response: RawResponse): GraphqlError[] => {
  const errors = (response.body as { errors?: unknown } | undefined)?.errors;
  return Array.isArray(errors) ? (errors as GraphqlError[]) : [];
};

/**
 * The body with only its per-response values removed: `errorId` from each
 * GraphQL error's `extensions`, or `errorId` and `timestamp` from a REST body.
 */
const without = (record: Record<string, unknown>, keys: string[]) =>
  Object.fromEntries(
    Object.entries(record).filter(([key]) => !keys.includes(key))
  );

const withoutPerResponseValues = (body: unknown): unknown => {
  if (body === null || typeof body !== 'object') return body;
  const { errors } = body as { errors?: unknown };
  if (Array.isArray(errors)) {
    return {
      ...body,
      errors: errors.map((error: GraphqlError) =>
        error?.extensions
          ? { ...error, extensions: without(error.extensions, ['errorId']) }
          : error
      ),
    };
  }
  return without(body as Record<string, unknown>, ['errorId', 'timestamp']);
};

/** Equal HTTP status, and whole bodies deep-equal once per-response values are removed. */
export const sameResponse = (a: RawResponse, b: RawResponse): boolean =>
  a.status === b.status &&
  isDeepStrictEqual(
    withoutPerResponseValues(a.body),
    withoutPerResponseValues(b.body)
  );

/** The serialized response contains none of the values. */
export const holdsNone = (response: unknown, values: string[]): boolean => {
  const serialized = JSON.stringify(response) ?? '';
  return values.every(value => value !== '' && !serialized.includes(value));
};

/** Every key of `extensions` is one of `allowed`. */
export const keysWithin = (extensions: unknown, allowed: string[]): boolean =>
  extensions !== null &&
  typeof extensions === 'object' &&
  Object.keys(extensions).every(key => allowed.includes(key));

export const isUuid = (value: unknown): boolean =>
  typeof value === 'string' && UUID.test(value);

export const holdsNoUuid = (value: unknown): boolean =>
  typeof value === 'string' && !UUID_ANYWHERE.test(value);

export const samePath = (error: GraphqlError | undefined, path: string[]) =>
  isDeepStrictEqual(error?.path, path);

/** The ids a persona is known by. Phoenix: a user's actor id is its user id. */
export const idsOf = async (user: TestUser): Promise<string[]> => {
  const id = await TestUserManager.id(user);
  if (!id) throw new Error(`set-up: the id of persona ${user} is not loaded`);
  return [id];
};

/**
 * One GraphQL request as `actor` (a persona, a session, or none), whatever the status, with the raw body — the lib's
 * `execute` folds the body into `{ data } | { error }`, and these specs compare whole responses.
 */
export const postGraphqlRawAs = async <TData = unknown>(
  actor: GraphqlActor | undefined,
  query: string,
  variables: Record<string, unknown> = {},
  headers: Record<string, string> = {}
): Promise<RawResponse & { body: { data?: TData | null; errors?: GraphqlError[] } }> => {
  const cookie = actor ? await resolveActorCookie(actor) : undefined;
  const response = await fetch(testConfig.graphqlUrl, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json',
      ...(cookie ? { cookie } : {}),
      ...headers,
    },
    body: JSON.stringify({ query, variables }),
  });
  const text = await response.text();
  let body: { data?: TData | null; errors?: GraphqlError[] };
  try {
    body = JSON.parse(text);
  } catch {
    body = {};
  }
  return { status: response.status, body };
};

/**
 * The legacy memo PDF route, `GET /api/private/rest/memo/<id>/pdf`, is not served by Phoenix (501
 * `unsupported_endpoint`). A document's PDF is at `GET /api/private/rest/document/<id>/pdf` (FC-DOC-PDF; re-checked
 * 2026-12-14 on develop 3f4861a) and is tested in unavailable-entity.it-spec.ts ('memo PDF'). Nothing calls this any
 * more; kept so an old import fails with a pointer and not with a missing export.
 */
export const getMemoPdf = async (_memoId: string, _user: TestUser): Promise<RawResponse> => {
  throw new Error('the legacy memo PDF route is not served; use GET /api/private/rest/document/<id>/pdf (unavailable-entity.it-spec.ts)');
};
