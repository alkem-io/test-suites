import { apply, readPendingMemberships, readViewer, respondToRequest, TestUser, type GraphqlActor } from '@alkemio/tests-lib';
import { getCommunityApplicationsInvitations } from '../roleset.request.params';

/** The viewer's actor id. */
export const actorIdOf = async (actor: GraphqlActor): Promise<string> => {
  const res = await readViewer(actor);
  const id = res.data?.viewer.actor?.id;
  if (!id) throw new Error(`no viewer actor: ${JSON.stringify(res.error)}`);
  return id;
};

/** Phoenix checks answers against the space's current form (`applicationForm`); no answers is accepted. */
export const DEFAULT_ANSWERS: unknown[] = [];

/** `userRole` applies to the space `roleSetID` with one answer (Phoenix `apply(actor, target, answers)`). */
export const createApplication = async (
  roleSetID: string,
  userRole: GraphqlActor = TestUser.QA_USER,
  answers: unknown[] = DEFAULT_ANSWERS
) => apply(roleSetID, await actorIdOf(userRole), answers, userRole);

/**
 * Ends an open application (Phoenix has no delete). By default with `reject`, which an admin and the applicant may
 * both send and which leaves the request REJECTED; pass `cancel` for the applicant's withdrawal, which leaves it
 * CANCELLED (server-go 9d5f345, 10 December 2026).
 */
export const deleteApplication = (applicationId: string, userRole: GraphqlActor = TestUser.GLOBAL_ADMIN, event = 'reject') =>
  respondToRequest(applicationId, event, userRole);

export const getRoleSetInvitationsApplications = getCommunityApplicationsInvitations;

/** The viewer's pending invitations and applications (legacy `me.communityApplications/Invitations`). */
export const meQuery = (userRole: GraphqlActor = TestUser.GLOBAL_ADMIN) => readPendingMemberships(userRole);

/** PHOENIX GAP: organizations cannot be created, so there is no organization to apply to. */
export const applyToAssociateWithOrganization = async (roleSetID: string, message?: string, userRole: GraphqlActor = TestUser.QA_USER) =>
  apply(
    roleSetID,
    await actorIdOf(userRole),
    message === undefined ? [] : [{ question: 'What makes you want to join?', value: message, sort_order: 1 }],
    userRole
  );
