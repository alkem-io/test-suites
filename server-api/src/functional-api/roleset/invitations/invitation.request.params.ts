import { invite, resendInvitation, respondToRequest, TestUser, type GraphqlActor } from '@alkemio/tests-lib';
import { getCommunityApplicationsInvitations } from '../roleset.request.params';

/**
 * Invitations over Phoenix: `invite(resource, { actors, emails, roles, message, language })` returns one outcome per
 * invitee. A space's role set is the space (`roleSetId` = space id). Phoenix has no invitation deletion: a pending
 * invitation is withdrawn with the `cancel` event (the request ends CANCELLED).
 */
export const inviteForEntryRoleOnRoleSet = (
  roleSetId: string,
  invitedActorIds: string[],
  invitedUserEmails: string[],
  welcomeMessage: string,
  extraRoles: string[],
  userRole: GraphqlActor = TestUser.GLOBAL_ADMIN,
  suggestedLanguage?: string
) =>
  invite(
    roleSetId,
    {
      actors: invitedActorIds.length ? invitedActorIds : undefined,
      emails: invitedUserEmails.length ? invitedUserEmails : undefined,
      roles: extraRoles,
      message: welcomeMessage || undefined,
      language: suggestedLanguage,
    },
    userRole
  );

/** Withdraws a pending invitation (Phoenix: `cancel`; there is no delete). */
export const deleteInvitation = (invitationId: string, userRole: GraphqlActor = TestUser.GLOBAL_ADMIN) =>
  respondToRequest(invitationId, 'cancel', userRole);

/** Withdraws a pending email invitation (Phoenix: `cancel`; there is no delete). */
export const deleteExternalInvitation = deleteInvitation;

/** Sends a pending email invitation's mail again (FC-N4). */
export const resendPlatformInvitation = (invitationId: string, userRole: GraphqlActor = TestUser.GLOBAL_ADMIN) =>
  resendInvitation(invitationId, userRole);

/** The space's user invitations. */
export const getSpaceInvitation = async (spaceId: string, userRole: GraphqlActor = TestUser.GLOBAL_ADMIN) => {
  const res = await getCommunityApplicationsInvitations(spaceId, userRole);
  return res.error ? res : { data: { invitations: res.data.lookup.roleSet.invitations } };
};
