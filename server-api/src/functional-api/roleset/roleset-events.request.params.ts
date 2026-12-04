import { respondToRequest, TestUser, type GraphqlActor } from '@alkemio/tests-lib';

/**
 * Phoenix has one lifecycle mutation for every membership request: `respondToRequest(id, event)`. Event names are
 * lower-case (`approve`, `reject`, `accept`, `cancel`, `archive`); the legacy upper-case names are mapped.
 */
const phoenixEvent = (eventName: string) => eventName.toLowerCase();

export const eventOnRoleSetApplication = (
  applicationID: string,
  eventName: string,
  userRole: GraphqlActor = TestUser.GLOBAL_ADMIN
) => respondToRequest(applicationID, phoenixEvent(eventName), userRole);

export const eventOnRoleSetInvitation = (
  invitationID: string,
  eventName: string,
  userRole: GraphqlActor = TestUser.GLOBAL_ADMIN
) => respondToRequest(invitationID, phoenixEvent(eventName), userRole);
