 
import { execute, react, TestUser, type GraphqlActor, type GraphqlResult } from '@alkemio/tests-lib';

/**
 * Callout reactions on Phoenix: `react(post, emoji)` sets (or swaps) the caller's reaction and `react(post, null)`
 * clears it; the post's `reactions` is the summary `{ total, emojis, myReactionEmoji, allowed, reactors }`.
 * Results keep the legacy field names (`reactionsSummary.allowedEmojis`, `reactions[].user.profile.displayName`,
 * `reactions[].updatedDate`).
 */

const summaryOf = (r: any) =>
  r ? { total: r.total, emojis: r.emojis, myReactionEmoji: r.myReactionEmoji, allowedEmojis: r.allowed } : undefined;

const legacy = (result: GraphqlResult<any>, map: (d: any) => any) =>
  'error' in result && result.error ? { error: result.error, data: undefined as any } : { data: map((result as any).data), error: undefined };

/** Adds or swaps the caller's reaction on a callout. */
export const addReactionToCallout = async (calloutID: string, emoji: string, userRole: GraphqlActor = TestUser.GLOBAL_ADMIN) =>
  legacy(await react(calloutID, emoji, userRole), d => ({
    addReactionToCallout: { id: d.react.id, reactionsSummary: summaryOf(d.react.reactions) },
  }));

/** Removes the caller's own reaction (Phoenix `react(post, null)`). */
export const removeReactionFromCallout = async (calloutID: string, userRole: GraphqlActor = TestUser.GLOBAL_ADMIN) =>
  legacy(await react(calloutID, null, userRole), d => ({
    removeReactionFromCallout: { id: d.react.id, reactionsSummary: summaryOf(d.react.reactions) },
  }));

const READ = `query PostReactions($id: UUID!) {
  post(id: $id) {
    id
    reactions { total emojis myReactionEmoji allowed reactors { actor { id about { displayName } } emoji at } }
  }
}`;

/** The summary: distinct emojis, total distinct reactors, the caller's own choice, the allowed set. */
export const getCalloutReactionsSummary = async (calloutId: string, userRole: GraphqlActor = TestUser.GLOBAL_ADMIN) =>
  legacy(await execute<any, any>(READ, { id: calloutId }, userRole), d => ({
    lookup: { callout: d.post ? { id: d.post.id, reactionsSummary: summaryOf(d.post.reactions) } : null },
  }));

/** The who-reacted list (Phoenix `reactions.reactors`; null without READ_USERS). */
export const getCalloutReactions = async (calloutId: string, userRole: GraphqlActor = TestUser.GLOBAL_ADMIN) =>
  legacy(await execute<any, any>(READ, { id: calloutId }, userRole), d => ({
    lookup: {
      callout: d.post
        ? {
            id: d.post.id,
            reactions: (d.post.reactions.reactors ?? []).map((r: any) => ({
              id: r.actor.id,
              emoji: r.emoji,
              updatedDate: r.at,
              user: { id: r.actor.id, profile: { displayName: r.actor.about?.displayName } },
            })),
          }
        : null,
    },
  }));
