import {
  assignPlan,
  HARNESS_ACCOUNT_PLAN,
  invite,
  PlanScope,
  readMembers,
  readPlans,
  readRequests,
  RequestEvent,
  respondToRequest,
  setRoles,
  TestUser,
  UniqueIDGenerator,
  type GraphqlActor,
} from '@alkemio/tests-lib';
import {
  createOrganizationOrFail,
  type CreatedActor,
  type OrganizationInit,
} from '@alkemio/tests-lib/domain/organizations';
import { must } from './lib-actor.helper';

/**
 * Organization fixtures for the walks that need a run-owned organization on Phoenix.
 *
 * What Phoenix does (probed on the local stack, 2026-12-07):
 * - `createOrganization` makes the creator associate + admin; a new organization has no owner;
 * - a user becomes an associate only by invitation + accept or application + approve (no direct grant: `setRoles`
 *   for a non-associate answers FORBIDDEN); Admin and Owner are then set with `setRoles` on the associate;
 * - the organization id is the resource for roles, invitations and applications (the legacy `roleSetId`);
 * - organizations cannot be deleted, so every display name and handle is run-unique.
 */

export const OrganizationRole = { ASSOCIATE: 'associate', ADMIN: 'admin', OWNER: 'owner' } as const;
export type OrganizationRole = (typeof OrganizationRole)[keyof typeof OrganizationRole];

export type TestOrganization = CreatedActor & {
  /** Legacy alias of `handle`: the organization's URL segment (`/organization/<nameID>`). */
  nameID: string;
};

/** A run-unique suffix for names and handles (organization display names are unique platform-wide). */
export const orgRunSuffix = (): string => UniqueIDGenerator.getID().slice(0, 8).toLowerCase();

/**
 * Creates an organization as `actor` (default: the platform admin, who becomes its associate + admin).
 * `displayName` must already be run-unique; the handle is derived from it.
 */
export const createTestOrganization = async (
  init: OrganizationInit,
  actor: GraphqlActor = TestUser.GLOBAL_ADMIN
): Promise<TestOrganization> => {
  const handle = init.displayName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60);
  const created = await createOrganizationOrFail(init, actor, handle);
  return { ...created, nameID: created.handle };
};

/**
 * Makes `user` an associate of the organization the way Phoenix allows (invite as `inviter`, accept as the user),
 * then sets any extra roles (Admin, Owner) directly. Idempotent for an existing associate.
 */
export const addOrganizationAssociate = async (
  organizationId: string,
  user: { id: string; actor: GraphqlActor },
  extraRoles: OrganizationRole[] = [],
  inviter: GraphqlActor = TestUser.GLOBAL_ADMIN
): Promise<void> => {
  const members = must(await readMembers(organizationId, inviter), `members(${organizationId})`).members.edges;
  const held = members.find(e => e.node.actor.id === user.id)?.node.roles ?? [];
  if (!held.includes(OrganizationRole.ASSOCIATE)) {
    const outcome = must(
      await invite(organizationId, { actors: [user.id], roles: [OrganizationRole.ASSOCIATE] }, inviter),
      `invite ${user.id} to ${organizationId}`
    ).invite[0];
    const requestId = outcome?.request?.id;
    if (outcome?.outcome !== 'SENT' || !requestId) {
      throw new Error(`addOrganizationAssociate: invite outcome ${outcome?.outcome} for ${user.id}`);
    }
    must(await respondToRequest(requestId, RequestEvent.ACCEPT, user.actor), `accept ${requestId}`);
  }
  const wanted = [...new Set([...held, OrganizationRole.ASSOCIATE, ...extraRoles])];
  if (wanted.length !== new Set([...held, OrganizationRole.ASSOCIATE]).size) {
    must(await setRoles(organizationId, user.id, wanted, inviter), `setRoles(${wanted.join('+')}) on ${organizationId}`);
  }
};

/** Sets the exact roles of an existing associate (e.g. `['associate', 'owner']`; `[]` removes them). */
export const setOrganizationRoles = async (
  organizationId: string,
  userId: string,
  roles: OrganizationRole[],
  actor: GraphqlActor = TestUser.GLOBAL_ADMIN
): Promise<void> => {
  must(await setRoles(organizationId, userId, roles, actor), `setRoles(${roles.join('+')}) on ${organizationId}`);
};

/** The organization's open and decided requests (invitations OUTBOUND, applications INBOUND), as `actor`. */
export const readOrganizationRequests = async (organizationId: string, actor: GraphqlActor = TestUser.GLOBAL_ADMIN) =>
  must(await readRequests({ resource: organizationId }, actor), `requests(${organizationId})`).requests.edges.map(
    e => e.node
  );

/**
 * Gives an account (a new organization's, a throwaway user's) room to host Spaces, packs and virtual contributors:
 * the harness account plan the global set-up seeds, assigned through the API as the platform admin (license
 * manager). A new organization's account has no Space entitlement of its own ("Hosted Spaces 0/0"), so creating a
 * Space on it, or transferring one to it, is refused with ENTITLEMENT until it has a plan.
 */
export const grantHarnessPlanTo = async (accountId: string): Promise<void> => {
  const plan = must(await readPlans(TestUser.GLOBAL_ADMIN, PlanScope.Account), 'read account plans').plans.find(
    candidate => candidate.name === HARNESS_ACCOUNT_PLAN
  );
  if (!plan) throw new Error(`grantHarnessPlanTo: no ${HARNESS_ACCOUNT_PLAN} plan on this stack`);
  must(
    await assignPlan({ plan: plan.id, target: accountId }, TestUser.GLOBAL_ADMIN),
    `assign the harness plan to ${accountId}`
  );
};
