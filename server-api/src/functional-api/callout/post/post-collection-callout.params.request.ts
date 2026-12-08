 
import { TestUser, type GraphqlActor } from '@alkemio/tests-lib';
import { CalloutContributionType, CalloutVisibility, createCalloutOnCalloutsSet } from '../callouts.request.params';
import { createPostOnCallout } from './post.request.params';

/** Legacy post-collection operations on Phoenix: a post accepting `text` responses; a post card is a text response. */
export const createPostCollectionCallout = async (
  calloutsSetID: string,
  _nameID: string,
  displayName: string,
  userRole: GraphqlActor = TestUser.GLOBAL_ADMIN
) =>
  createCalloutOnCalloutsSet(
    calloutsSetID,
    {
      framing: { profile: { displayName, description: 'Post collection callout' } },
      settings: { visibility: CalloutVisibility.Published, contribution: { enabled: true, allowedTypes: [CalloutContributionType.Post] } },
    },
    userRole
  );

export const createPostCardOnCallout = async (calloutID: string, userRole: GraphqlActor = TestUser.GLOBAL_ADMIN) =>
  createPostOnCallout(calloutID, { displayName: '111', description: 'Create Call for Posts\n' }, undefined, userRole);
