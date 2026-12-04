import { TestUser, resolveUrl, type GraphqlActor } from '@alkemio/tests-lib';

/**
 * Legacy `urlResolver(url)`. Phoenix: `resolve(url)` → `data.resolve` with `state` (OK / NOT_FOUND / FORBIDDEN),
 * `node`, `space`, `ancestors` and `closestReadable`. A path (`/<l0>/challenges/<l1>`) or a full URL is accepted.
 */
export const urlResolver = (url: string, userRole: GraphqlActor = TestUser.GLOBAL_ADMIN) => resolveUrl(url, userRole);
