import { expect } from '@playwright/test';
import type { GraphqlActor } from '@alkemio/tests-lib';
import { CalloutVisibility, findCalloutByTitle } from '../callouts/callout-posts.helper';

export { CalloutVisibility };

/**
 * The stored visibility (DRAFT / PUBLISHED) of the callout titled `title`, as `actor` is allowed to list it —
 * `undefined` when the server does not list it for that actor.
 *
 * Phoenix: a callout is a post in the space; its visibility is the post's `status` (DRAFT / PUBLISHED / ARCHIVED),
 * read from `spacePosts(space)`. `calloutsSetId` is the space id (scenario.helper maps it so).
 */
export async function readCalloutVisibilityByTitle(
  calloutsSetId: string,
  title: string,
  actor: GraphqlActor
): Promise<CalloutVisibility | undefined> {
  const post = await findCalloutByTitle(calloutsSetId, title, actor);
  return post?.status as CalloutVisibility | undefined;
}

/**
 * Wait until the callout titled `title` reads back with `expected` for `actor` (`undefined` = not listed for that
 * actor). Polls: a UI publish answers after its confirm dialog has already closed.
 */
export async function expectStoredCalloutVisibility(
  calloutsSetId: string,
  title: string,
  actor: GraphqlActor,
  expected: CalloutVisibility | undefined,
  what: string
): Promise<void> {
  await expect
    .poll(() => readCalloutVisibilityByTitle(calloutsSetId, title, actor), {
      message: what,
    })
    .toBe(expected);
}
