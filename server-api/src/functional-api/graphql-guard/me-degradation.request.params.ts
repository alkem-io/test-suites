/**
 * Helpers for the "viewer for a caller without an account" specs (legacy `me` degradation, server#6315 / PR #6324,
 * graphql-guard.md GQL-01/02/04/06/20/21).
 *
 * Phoenix's `me` is `viewer` (with `unread`, `pendingInvitations`/`pendingApplications`, `matrix`) plus the
 * top-level `notifications` connection; conversations are native Matrix, reached through `viewer.matrix`. A caller is
 * identified by the BFF session cookie only (no bearer). The specs need the raw HTTP answer (status, Set-Cookie,
 * body), so the transport here is a plain `fetch` with an arbitrary Cookie header.
 */
import { testConfig } from '@alkemio/tests-lib';

/** One request touching every viewer field that must degrade for a caller with no account. */
export const viewerCompositeQuery = `
  query ViewerDegradationComposite {
    viewer {
      id
      actor { id }
      platformRoles
      platformPrivileges
      matrix { userId }
      session { authenticated fresh authMethods }
      unread { notifications byCategory { category count } }
      pendingInvitations { id }
      pendingApplications { id }
      recentSpaces { space { id } }
    }
    notifications(first: 5) {
      totalCount
      pageInfo { hasNextPage hasPreviousPage startCursor endCursor }
      edges { node { id } }
    }
  }
`;

/** The notifications page on its own, with the full pageInfo the empty-page contract specifies. */
export const notificationsPageQuery = `
  query ViewerDegradationNotificationsPage {
    notifications(first: 10) {
      totalCount
      pageInfo { hasNextPage hasPreviousPage startCursor endCursor }
      edges { node { id } }
    }
  }
`;

/** The conversation access (Matrix) on its own. */
export const viewerMatrixQuery = `
  query ViewerDegradationMatrix {
    viewer { id matrix { userId sessionBaseUrl expiresAt } }
  }
`;

/** The smallest probe: who the server takes the caller for. */
export const viewerIdentityProbeQuery = `
  query ViewerIdentityProbe {
    viewer { id actor { id } session { authenticated } unread { notifications } }
  }
`;

export type ViewerCompositeData = {
  viewer: {
    id: string;
    actor: { id: string } | null;
    platformRoles: string[];
    platformPrivileges: string[];
    matrix: { userId: string } | null;
    session: { authenticated: boolean; fresh: boolean; authMethods: string[] };
    unread: { notifications: number; byCategory: { category: string; count: number }[] };
    pendingInvitations: { id: string }[];
    pendingApplications: { id: string }[];
    recentSpaces: { space: { id: string } }[];
  };
  notifications: NotificationsPage;
};

export type NotificationsPage = {
  totalCount: number | null;
  pageInfo: { hasNextPage: boolean; hasPreviousPage: boolean; startCursor: string | null; endCursor: string | null };
  edges: { node: { id: string } }[];
};

export type ViewerMatrixData = {
  viewer: { id: string; matrix: { userId: string; sessionBaseUrl: string; expiresAt: string } | null };
};

export type ViewerIdentityProbeData = {
  viewer: {
    id: string;
    actor: { id: string } | null;
    session: { authenticated: boolean };
    unread: { notifications: number };
  };
};

export type RawGraphqlResponse<TData> = {
  status: number;
  setCookie: string[];
  body: {
    data?: TData | null;
    errors?: { message: string; extensions?: { code?: string } }[];
  };
  raw: string;
};

/** The anonymous viewer id Phoenix answers for a caller without an account. */
export const ANONYMOUS_VIEWER_ID = '00000000-0000-0000-0000-000000000000';

/** POSTs a document to the private GraphQL endpoint with exactly the given Cookie header (or none). */
export const postGraphqlRaw = async <TData>(query: string, cookieHeader?: string): Promise<RawGraphqlResponse<TData>> => {
  const response = await fetch(testConfig.graphqlUrl, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json',
      ...(cookieHeader ? { cookie: cookieHeader } : {}),
    },
    body: JSON.stringify({ query }),
  });
  const raw = await response.text();
  let body: RawGraphqlResponse<TData>['body'] = {};
  try {
    body = JSON.parse(raw);
  } catch {
    body = {};
  }
  return { status: response.status, setCookie: response.headers.getSetCookie(), body, raw };
};
