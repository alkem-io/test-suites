import { resolveActorCookie, testConfig, type GraphqlActor } from '@alkemio/tests-lib';

/**
 * The second-factor GraphQL surface of Phoenix, sent raw: the cases assert on the HTTP status and on
 * `errors[].extensions.code` as much as on data.
 *
 * Phoenix names (server-go internal/adapter/graphql/schema): `viewer.secondFactorRequirement`, the one rule switch
 * `setSecondFactorRequirement(id, required)` for the platform (`id` = the platform's id) and for an organization,
 * `adminResetUserSecondFactor`, and the audit trail `auditEntries` (PLATFORM_AUDIT_READ: Platform Audit Reader only).
 */
export type RawGraphqlResponse<T> = {
  status: number;
  body: { data?: T | null; errors?: { message: string; path?: (string | number)[]; extensions?: Record<string, unknown> }[] };
  /** The response text, for failure messages. Never holds a credential: the suite's documents select none. */
  raw: string;
};

export const postGraphqlRawAs = async <T = any>(
  actor: GraphqlActor,
  query: string,
  variables?: Record<string, unknown>
): Promise<RawGraphqlResponse<T>> => {
  const cookie = await resolveActorCookie(actor);
  const response = await fetch(testConfig.graphqlUrl, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json',
      ...(cookie ? { cookie } : {}),
    },
    body: JSON.stringify({ query, variables }),
    signal: AbortSignal.timeout(30_000),
  });
  const raw = await response.text();
  let body: RawGraphqlResponse<T>['body'];
  try {
    body = JSON.parse(raw);
  } catch {
    body = {};
  }
  return { status: response.status, body, raw: raw.slice(0, 600) };
};

/**
 * The refusal code of a response: `extensions.code` of every GraphQL error, or — when the gateway's admission
 * refused the request before GraphQL ran (401, 403, 503) — the code of its JSON body.
 */
export const errorCodes = (response: RawGraphqlResponse<unknown>): string[] => {
  const fromErrors = (response.body?.errors ?? []).map(e => String(e.extensions?.code));
  if (fromErrors.length > 0) return fromErrors;
  const admission = (response.body as { error?: { code?: string }; code?: string }) ?? {};
  const code = admission.error?.code ?? admission.code;
  return code ? [String(code)] : [];
};

export type SecondFactorRequirement = {
  covered: boolean;
  deadline: string | null;
  satisfied: boolean;
  secondWayNeeded: boolean;
};

export type ServedViewer = {
  viewer: { id: string; session: { authenticated: boolean; authMethods: string[] } };
};

/** Who the server serves `actor` as: `viewer.session.authenticated` is false for an anonymous read. */
export const readServedUser = (actor: GraphqlActor) =>
  postGraphqlRawAs<ServedViewer>(actor, 'query { viewer { id session { authenticated authMethods } } }');

export const readSecondFactorRequirement = (actor: GraphqlActor) =>
  postGraphqlRawAs<{ viewer: { secondFactorRequirement: SecondFactorRequirement } }>(
    actor,
    'query { viewer { secondFactorRequirement { covered deadline satisfied secondWayNeeded } } }'
  );

const SET_RULE = 'mutation($id: UUID!, $required: Boolean!) { setSecondFactorRequirement(id: $id, required: $required) }';

/** The platform's id, from the public configuration. */
export const platformId = async (): Promise<string> => {
  const answer = await postGraphqlRawAs<{ config: { platformId: string } }>('anonymous', 'query { config { platformId } }');
  const id = answer.body.data?.config?.platformId;
  if (!id) throw new Error(`second-factor: the platform id could not be read: ${answer.raw}`);
  return id;
};

/** Switches the platform rule (platform roles must hold a second factor). */
export const setPlatformRule = async (on: boolean, actor: GraphqlActor) =>
  postGraphqlRawAs<{ setSecondFactorRequirement: string }>(actor, SET_RULE, {
    id: await platformId(),
    required: on,
  });

/** Switches an organization's rule (its owners, admins and associates must hold a second factor). */
export const setOrganizationRule = (organizationID: string, on: boolean, actor: GraphqlActor) =>
  postGraphqlRawAs<{ setSecondFactorRequirement: string }>(actor, SET_RULE, { id: organizationID, required: on });

/** The organization rule's switch as the server stores it (`settings.security.second_factor_required`). */
export const readOrganizationSecondFactorRequired = async (
  organizationID: string,
  actor: GraphqlActor
): Promise<boolean> => {
  const response = await postGraphqlRawAs<{
    node: { settings?: { security?: { second_factor_required?: boolean } } } | null;
  }>(actor, 'query($id: UUID!) { node(id: $id) { ... on Organization { settings } } }', { id: organizationID });
  const value = response.body.data?.node?.settings?.security?.second_factor_required;
  if (typeof value !== 'boolean') {
    throw new Error(`second-factor: read organisation rule failed: ${response.raw}`);
  }
  return value;
};

export type ResetResult = {
  removedCredentialTypes: string[];
  sessionsRevoked: number;
  passwordInvalidated: boolean;
};

/** `adminResetUserSecondFactor`; `invalidatePassword` has no default. */
export const resetSecondFactor = (userID: string, actor: GraphqlActor, options: { invalidatePassword: boolean }) =>
  postGraphqlRawAs<{ adminResetUserSecondFactor: ResetResult }>(
    actor,
    `mutation($resetData: AdminResetUserSecondFactorInput!) {
       adminResetUserSecondFactor(resetData: $resetData) {
         removedCredentialTypes sessionsRevoked passwordInvalidated
       }
     }`,
    { resetData: { userID, invalidatePassword: options.invalidatePassword } }
  );

// ---------------------------------------------------------------- audit trail

export type AuthenticationAuditRow = {
  id: string;
  action: string;
  outcome: string | null;
  payload: Record<string, any>;
  correlationId: string | null;
  subjectId: string | null;
  initiatorId: string | null;
  initiatorRole: string | null;
  createdAt: string;
};

const AUDIT = `query($subject: UUID, $from: DateTime, $after: String) {
  auditEntries(subject: $subject, category: "authentication", from: $from, first: 100, after: $after) {
    pageInfo { hasNextPage endCursor }
    edges { node { id action outcome payload correlationId subjectId initiator { id } initiatorRole createdAt } }
  }
}`;

/**
 * `authentication` audit entries, oldest first, read through the API as `reader` (a Platform Audit Reader). With no
 * subject, the entries about the platform itself and about everyone are returned together: bound them with `from` and
 * filter by `action` and `payload.scope`.
 */
export const authenticationAuditRows = async (
  filter: { subjectId?: string; action?: string; from?: Date },
  reader: GraphqlActor
): Promise<AuthenticationAuditRow[]> => {
  type Page = {
    auditEntries: {
      pageInfo: { hasNextPage: boolean; endCursor?: string | null };
      edges: { node: Omit<AuthenticationAuditRow, 'initiatorId'> & { initiator: { id: string } | null } }[];
    };
  };
  const rows: AuthenticationAuditRow[] = [];
  let after: string | undefined;
  for (;;) {
    const page = await postGraphqlRawAs<Page>(reader, AUDIT, { subject: filter.subjectId, from: filter.from?.toISOString(), after });
    const entries = page.body.data?.auditEntries;
    if (!entries) throw new Error(`second-factor: the audit trail could not be read: ${page.raw}`);
    for (const { node } of entries.edges) {
      const { initiator, ...rest } = node;
      rows.push({ ...rest, initiatorId: initiator?.id ?? null });
    }
    if (!entries.pageInfo.hasNextPage || !entries.pageInfo.endCursor) break;
    after = entries.pageInfo.endCursor;
  }
  return rows
    .filter(row => filter.action === undefined || row.action === filter.action)
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
};
