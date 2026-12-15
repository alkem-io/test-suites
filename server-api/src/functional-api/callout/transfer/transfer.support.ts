/**
 * What the transfer specs of this directory share.
 *
 * Phoenix: a callout is a post in a space and its flow state is the post's stage. The legacy
 * `transferCallout(calloutID, targetCalloutsSetID)` is `movePost(id, { parent: <the other space> })`; like the legacy
 * mutation it names no state, so the server picks the stage in the destination.
 */
import { createPost, movePost, readSpacePosts, TestUser, unwrap, type GraphqlResult } from '@alkemio/tests-lib';
import { flowOf } from '../../templates/template-capture.support';

const ADMIN = TestUser.GLOBAL_ADMIN;

/** The flow state names of a space, in flow order; the first is the default state. */
export const stateNamesOf = async (spaceId: string): Promise<string[]> => (await flowOf(spaceId)).stages.map(stage => stage.name);

/** The callout as the space lists it: whether it is there, and the name of the flow state it is on. */
export const calloutInSpace = async (spaceId: string, calloutId: string): Promise<{ found: boolean; state: string | undefined }> => {
  const res = unwrap(await readSpacePosts({ space: spaceId, first: 100 }, ADMIN), `posts of ${spaceId}`);
  const post = res.spacePosts.edges.map(edge => edge.node).find(node => node.id === calloutId);
  return { found: !!post, state: post?.stage?.name ?? undefined };
};

/** A published callout in `spaceId`: on the flow state named `state`, or on the default state when none is named. */
export const createCalloutIn = async (spaceId: string, displayName: string, state?: string): Promise<string> => {
  const stages = (await flowOf(spaceId)).stages;
  const stage = state === undefined ? undefined : stages.find(s => s.name === state)?.id;
  if (state !== undefined && !stage) throw new Error(`space ${spaceId} has no flow state "${state}" (it has ${stages.map(s => s.name).join(', ')})`);
  return unwrap(await createPost({ parent: spaceId, stage, displayName, publish: true }, ADMIN), `callout ${displayName}`).createPost.node.id;
};

export type Transfer = {
  calloutId: string;
  /** The state the callout was on in the source space, read before the transfer. */
  sourceState: string | undefined;
  /** The destination's states, read before the transfer. */
  destStates: string[];
  result: GraphqlResult<any>;
  /** The callout as the SOURCE space lists it after the transfer. */
  inSource: { found: boolean; state: string | undefined };
  /** The callout as the DESTINATION space lists it after the transfer. */
  inDestination: { found: boolean; state: string | undefined };
};

/** Creates a callout in `sourceId` (on `state`, else the default state) and transfers it to `destinationId`. */
export const transferNewCallout = async (sourceId: string, destinationId: string, displayName: string, state?: string): Promise<Transfer> => {
  const destStates = await stateNamesOf(destinationId);
  const calloutId = await createCalloutIn(sourceId, displayName, state);
  const sourceState = (await calloutInSpace(sourceId, calloutId)).state;
  const result = await movePost(calloutId, { parent: destinationId }, ADMIN);
  return {
    calloutId,
    sourceState,
    destStates,
    result,
    inSource: await calloutInSpace(sourceId, calloutId),
    inDestination: await calloutInSpace(destinationId, calloutId),
  };
};
