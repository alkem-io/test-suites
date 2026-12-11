/**
 * Skip reasons of the organisation cases that are ported with a full body and kept skipped (test-suites#799).
 * Each names the server-go or client-web fact that blocks it, at the pinned revisions, so the day it closes the
 * `test.skip(true, REASON)` line is the only thing to delete. Register of the blockers:
 * `docs/qa-knowledge/deferred.md`.
 *
 * Pins: server-go `origin/develop` 8483734, client-web `origin/develop` 65fec90.
 */
export const DEFECT_2 =
  'PHOENIX DEFECT (DEFECT-2): an organization invitation offering Admin or Owner is refused NOT_ALLOWED (server-go db/schema.sql:6000,6002 @8483734: the organization admin/owner roles have no invite entry mode)';
export const DEFECT_11 =
  'PHOENIX DEFECT (DEFECT-11): an organization email invitation sends no email (server-go notification_intake.sql:119 @8483734 drafts the invitation mail for a Space only)';
export const CLIENT_GAP_THROTTLE =
  'CLIENT GAP: "Already resent recently" is shown only for ROLESET_INVITATION_RESEND_THROTTLED (client-web resendPlatformInvitationFeedback.ts:16); server-go answers INVITATION_RESEND_TOO_SOON (internal/app/membership_invite.go:29)';
export const RESEND_WINDOW =
  'ENVIRONMENT LIMIT: the server-go resend interval is 300 s in platform config (db/schema.sql:5967 message_budgets.invitation-resend-interval) with no override a walk can set';
export const SUPPORT_REPAIR = `${DEFECT_2}; and Platform Support cannot promote an associate to Admin afterwards (server-api support-org-community-scope.it-spec.ts › "today: promoting, removing, approving and revoking are refused for Support"; e2e authz-admin-guard 4.2)`;
export const SELF_TARGET_GAP =
  'PHOENIX GAP: server-go emits no PLATFORM_SUPPORT_SELF_TARGET error code (none under internal/ @8483734), and the client shows the dedicated message only for that code (client-web selfTargetRefusal.ts). The refusal itself is pinned by server-api support-org-community-scope.it-spec.ts › "it cannot give itself a role"';
/**
 * Found while porting U1-AS7 and U3-AS2/AS3/AS4/AS8 (test-suites#799, reproduced 2026-12-10, probed through the DOM):
 * the pending-requests table of the organization Associates tab offers View only. Its Revoke / Approve / Reject need
 * nextEvents to include "CANCEL" / "APPROVE" / "REJECT" (client-web useOrgAssociatesTabData.ts:273-274,300,321, over the
 * uppercase ApplicationEvent / InvitationEvent constants), and server-go's `availableEvents` are lowercase ("cancel",
 * "approve", "reject"). The same mismatch kept Revoke off the pending organisation row of Space settings › Member
 * Organisations.
 *
 * Run of 2026-12-11 (server-go ccd5b48, client-web d44a8b193): the actions are offered again on both surfaces, and
 * U1-AS7, U3-AS2c, U3-AS8 (decision), SI-AS8b and SI-US1-AS6 run. U3-AS3 keeps this reason until it has passed in file
 * order (with every skip lifted that day it did not find its row); U3-AS4 (decision) is skipped on its own reason
 * (not stable, see the case).
 */
export const CLIENT_GAP_PENDING_ACTIONS =
  'CLIENT GAP (client-web#10799): the pending-requests table of the organisation Associates tab offers View only, no Approve / Reject / Revoke: they need nextEvents to include "APPROVE" / "REJECT" / "CANCEL" (client-web useOrgAssociatesTabData.ts:273-274,300,321) and server-go availableEvents are lowercase ("approve", "reject", "cancel")';

/**
 * Found while porting U2-AS3 (test-suites#799, reproduced 2026-12-10, probed through the API): the organization
 * profile hero's "Respond to invitation" renders disabled for an invitee. The client resolves the pending invitation
 * from `Organization.membership.request` only when `direction === INBOUND` (CrdOrganizationProfilePage.tsx:132), and
 * server-go reports an invitation as OUTBOUND (an application is INBOUND), so the invitation never resolves.
 */
export const CLIENT_DEFECT_RESPOND_DISABLED =
  'CLIENT DEFECT (client-web#10800): the organisation profile hero\'s "Respond to invitation" stays disabled for an invitee: the client resolves the pending invitation only for direction INBOUND (client-web CrdOrganizationProfilePage.tsx:132) while server-go reports an invitation as OUTBOUND (Organization.membership.request), so the invitation never resolves';

/**
 * Found while porting U3-AS2 (probe P-5, reproduced 2026-12-10): the mail every organization admin gets for a new
 * application ("<applicant> applied to associate with <organisation>") does not carry the applicant's note, which
 * the application form collects and the Associates tab shows (the legacy mail carried it in the body). The mail
 * template is drawn up in server-go internal/kind/notification_membership.go (purpose organization_associate_application).
 */
export const DEFECT_APPLICATION_NOTE_NOT_MAILED =
  'PHOENIX DEFECT (server-go#29, found by test-suites#799 probe P-5): the application mail to the organization admins ("<applicant> applied to associate with <organisation>", server-go internal/kind/notification_membership.go purpose organization_associate_application) does not carry the applicant\'s note in its body';

/**
 * Found while porting U5-AS3 (test-suites#799, reproduced 3 of 3 on 2026-12-10, each case run on its own): the row
 * editor turns a refused role change into readable copy only from the error MESSAGE text (client-web
 * orgAssociatesMapper.ts:90-104: "admin: membership role capacity reached", "at least N holder(s) of owner required",
 * "Max limit ... role 'admin'"). server-go answers the seventh Admin and the fourth Owner `CONFLICT` with the message
 * "conflict", and the removal of the last Owner `VALIDATION` with "invalid" (code only, no detail), so the editor shows
 * the generic "Operation not allowed" toast and never `org.associates.errors.limitAdmin` / `limitOwner` / `minOwner`.
 * The server does refuse correctly: nothing is granted or removed.
 */
export const CLIENT_SERVER_CONTRACT_ROLE_LIMITS =
  'CLIENT/SERVER CONTRACT GAP (client-web#10801): the row editor maps a refused role change to its readable copy from the error message text (client-web orgAssociatesMapper.ts:90-104) while server-go answers CONFLICT "conflict" (seventh Admin, fourth Owner) and VALIDATION "invalid" (last Owner) with a code only, so the generic "Operation not allowed" toast is shown instead of org.associates.errors.limitAdmin / limitOwner / minOwner; the refusal itself is correct (nothing is granted or removed)';

/** A case blocked by two reasons names both. */
export const alsoBlockedBy = (first: string, second: string): string => `${first}; also ${second}`;
