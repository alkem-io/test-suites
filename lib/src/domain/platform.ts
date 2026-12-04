import { execute } from '../client/graphql';
import type { GraphqlActor } from '../client/actor';
import {
  ActivityDocument,
  AssignPlanDocument,
  AuditEntriesDocument,
  EnablePushDocument,
  ForumDocument,
  IdentitiesDocument,
  MarkNotificationsDocument,
  NotificationsDocument,
  PlansDocument,
  RevokePlanDocument,
  SpaceActivityDocument,
  SubscribePushDocument,
  UnsubscribePushDocument,
  type ActivityQueryVariables,
  type AuditEntriesQueryVariables,
  type IdentityVerificationFilter,
  type NotificationCategory,
  type NotificationState,
  type PlanAssignInput,
  type PlanScope,
} from '../generated/graphql';

// ── notifications & activity ───────────────────────────────────────────────────────────────────────────────

/** The viewer's in-app notifications (inbox capped at 100 items / 90 days, FC-N). */
export const readNotifications = (actor: GraphqlActor, categories?: NotificationCategory[], first = 100) =>
  execute(NotificationsDocument, { categories, first }, actor);

export const markNotifications = (
  state: NotificationState,
  actor: GraphqlActor,
  target: { ids?: string[]; categories?: NotificationCategory[] } = {},
) => execute(MarkNotificationsDocument, { state, ...target }, actor);

export const readActivity = (variables: ActivityQueryVariables, actor: GraphqlActor) =>
  execute(ActivityDocument, { first: 100, ...variables }, actor);

export const readSpaceActivity = (space: string, actor: GraphqlActor, types?: string[]) =>
  execute(SpaceActivityDocument, { space, types, first: 100 }, actor);

export const subscribePush = (
  args: { transport: string; endpoint: string; keys?: unknown; userAgent?: string },
  actor: GraphqlActor,
) => execute(SubscribePushDocument, args, actor);

export const unsubscribePush = (id: string, actor: GraphqlActor) => execute(UnsubscribePushDocument, { id }, actor);

export const enablePush = (id: string, actor: GraphqlActor) => execute(EnablePushDocument, { id }, actor);

// ── licensing ──────────────────────────────────────────────────────────────────────────────────────────────

export const readPlans = (actor: GraphqlActor, scope?: PlanScope) => execute(PlansDocument, { scope }, actor);

/** Not mounted in core yet (answers UNAVAILABLE); harness setup uses `grantHarnessAccountPlan`. */
export const assignPlan = (input: PlanAssignInput, actor: GraphqlActor) =>
  execute(AssignPlanDocument, { input }, actor);

export const revokePlan = (id: string, actor: GraphqlActor) => execute(RevokePlanDocument, { id }, actor);

// ── admin ──────────────────────────────────────────────────────────────────────────────────────────────────

export const readAuditEntries = (variables: AuditEntriesQueryVariables, actor: GraphqlActor) =>
  execute(AuditEntriesDocument, { first: 100, ...variables }, actor);

/** Kratos identities as the platform sees them (PLATFORM_USERS_ADMIN). */
export const readIdentities = (actor: GraphqlActor, verification?: IdentityVerificationFilter) =>
  execute(IdentitiesDocument, { verification, first: 100 }, actor);

/** The forum (`config.pointers.forumSpace`) or one of its categories, with its discussions. */
export const readForum = (id: string, actor: GraphqlActor) => execute(ForumDocument, { id }, actor);
