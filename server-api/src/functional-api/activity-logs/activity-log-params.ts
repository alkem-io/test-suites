import {
  readActivity,
  readSpaceActivity,
  type ActivityQueryVariables,
  type GraphqlActor,
} from '@alkemio/tests-lib';

/**
 * Activity on Phoenix: `spaceActivity(space, types)` is one space's log (legacy `activityLogOnCollaboration`), and
 * `activity(space, mine, roles, types, excludeTypes)` is the caller's feed (legacy `activityFeed` /
 * `activityFeedGrouped`). Entry types are kebab-case (`config.activityKinds`): member-joined, callout-published,
 * post-created, post-comment, discussion-comment, update-sent, subspace-created, whiteboard-created, memo-created,
 * callout-link-added, calendar-event-created, whiteboard-content-modified.
 */
export const ActivityType = {
  MemberJoined: 'member-joined',
  CalloutPublished: 'callout-published',
  PostCreated: 'post-created',
  PostComment: 'post-comment',
  DiscussionComment: 'discussion-comment',
  UpdateSent: 'update-sent',
  SubspaceCreated: 'subspace-created',
  WhiteboardCreated: 'whiteboard-created',
  MemoCreated: 'memo-created',
  LinkAdded: 'callout-link-added',
} as const;

export type ActivityEntry = {
  id: string;
  type: string;
  payload: any;
  createdAt: string;
  actor: { id: string } | null;
  subject: { id: string } | null;
  space: { id: string } | null;
};

/** One space's log as `actor`: the entries, or the refusal. */
export const getSpaceActivity = async (space: string, actor: GraphqlActor, types?: string[]) => {
  const res = await readSpaceActivity(space, actor, types);
  return {
    error: res.error,
    entries: (res.data?.spaceActivity.edges.map(e => e.node) ?? []) as ActivityEntry[],
  };
};

/** The caller's activity feed. */
export const getActivityFeed = async (variables: ActivityQueryVariables, actor: GraphqlActor) => {
  const res = await readActivity(variables, actor);
  return {
    error: res.error,
    entries: (res.data?.activity.edges.map(e => e.node) ?? []) as ActivityEntry[],
  };
};

/** The ids an entry references (actor and subjects), from its payload refs. */
export const refsOf = (entry: ActivityEntry): string[] => [
  ...(entry.payload?.refs?.actors ?? []),
  ...(entry.payload?.refs?.subjects ?? []),
];

/** Activity is written in the background (ACT-16): polls the log until `predicate` holds or the timeout passes. */
export const waitForSpaceActivity = async (
  space: string,
  actor: GraphqlActor,
  predicate: (entries: ActivityEntry[]) => boolean,
  timeoutMs = 15_000
) => {
  const deadline = Date.now() + timeoutMs;
  let last = await getSpaceActivity(space, actor);
  while (!predicate(last.entries) && Date.now() < deadline) {
    await new Promise(r => setTimeout(r, 500));
    last = await getSpaceActivity(space, actor);
  }
  return last;
};
