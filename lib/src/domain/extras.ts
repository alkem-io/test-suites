import { execute, type GraphqlResult } from '../client/graphql';
import type { GraphqlActor } from '../client/actor';
import { resolveActorCookie } from '../client/actor';
import { testConfig } from '../config/config';
import {
  ClassificationTemplatesDocument,
  ContributorsOfPostDocument,
  TaskBoardDocument,
  UserSettingsDocument,
} from '../generated/graphql';

/** The CLASSIFICATION templates of a scope with their choice-set facet (`core.classification`). */
export const readClassificationTemplates = (scope: string, actor: GraphqlActor) =>
  execute(ClassificationTemplatesDocument, { scope }, actor);

/** A Contributors post's content: settings, the contributors the reader may see, and the per-type counts. */
export const readContributorsOfPost = (id: string, actor: GraphqlActor) =>
  execute(ContributorsOfPostDocument, { id }, actor);

/** A task board post: its columns and every task's placement. */
export const readTaskBoard = (id: string, actor: GraphqlActor) => execute(TaskBoardDocument, { id }, actor);

const VIEWER_PROBE = 'query ViewerProbe { viewer { id session { authenticated } } }';

/**
 * `viewer { id session { authenticated } }` sent with exactly the actor's Cookie header, returning the raw HTTP
 * status and body text — for walks that assert the byte-exact answer (an ended session vs a forged cookie).
 */
export const probeViewer = async (actor: GraphqlActor): Promise<{ status: number; body: string }> => {
  const cookie = await resolveActorCookie(actor);
  const response = await fetch(testConfig.graphqlUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: JSON.stringify({ query: VIEWER_PROBE }),
  });
  return { status: response.status, body: await response.text() };
};

export type UserSettingsRead = { user: { id: string; settings: any; notificationPrefs: any } | null };

/** A user's settings (`core.*` namespaces as one JSON) and notification preferences; `user` is null when unreadable. */
export const readUserSettings = async (id: string, actor: GraphqlActor): Promise<GraphqlResult<UserSettingsRead>> => {
  const result = await execute(UserSettingsDocument, { id }, actor);
  if (result.error) return { error: result.error };
  const node = result.data.node as { id: string; settings?: unknown; notificationPrefs?: unknown } | null;
  return {
    data: { user: node ? { id: node.id, settings: node.settings ?? null, notificationPrefs: node.notificationPrefs ?? null } : null },
  };
};
