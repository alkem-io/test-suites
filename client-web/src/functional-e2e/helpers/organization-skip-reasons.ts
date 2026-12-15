/**
 * Skip reasons of the organisation cases that are ported with a full body and kept skipped (test-suites#799).
 * Each names the server-go or client-web fact that blocks it, at the pinned revisions, so the day it closes the
 * `test.skip(true, REASON)` line is the only thing to delete. Register of the blockers:
 * `docs/qa-knowledge/deferred.md`.
 *
 * Pins: server-go `origin/develop` 8483734, client-web `origin/develop` 65fec90, unless a reason names its own.
 *
 * Closed and removed on 2026-12-15 (server-go 8d96a74, client-web 1f54b50c5): DEFECT-2 (Admin or Owner in an
 * organization invitation, server-go#143), DEFECT-11 (the organization invitation mail is sent), the disabled
 * "Respond to invitation" (client-web#10800) and the resend-throttle wording (client-web#10815).
 */
export const SELF_TARGET_GAP =
  'PHOENIX GAP: server-go emits no PLATFORM_SUPPORT_SELF_TARGET error code (none under internal/ @8483734), and the client shows the dedicated message only for that code (client-web selfTargetRefusal.ts). The refusal itself is pinned by server-api support-org-community-scope.it-spec.ts › "it cannot give itself a role"';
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

/**
 * Found on 2026-12-15 (server-go 8d96a74, client-web 1f54b50c5) once server-go#143 let an organization invitation
 * offer Admin or Owner (DEFECT-2 closed) and the organization invitation mail was sent (DEFECT-11 closed).
 */
export const DEFECT_EMAIL_INVITE_CAP =
  'PHOENIX DEFECT (Issue Register PHX-119): with six admins, an email invitation offering Admin to an unregistered address is answered EXTRA_ROLE_LIMIT_REACHED and creates nothing (server-go internal/app/membership_invite.go treats the address as a user at invite time); workspace spec 081 FR-004 applies the cap at accept';
export const DEFECT_MAIL_ROLE_WORDING =
  'PHOENIX DEFECT (Issue Register PHX-120): the organization invitation mail names the offered roles as the raw list "associate, admin" (server-go internal/kind/notification_invitation.go joins the role keys); workspace spec 081 FR-009 expects "Associate + Admin"';
export const CLIENT_DEFECT_OFFERED_ROLE =
  'CLIENT DEFECT (Issue Register CLI-48): the Respond-to-invitation dialog on an organisation profile shows "Offered role: Associate" for an invitation offering Associate + Admin or Associate + Owner (client-web CrdOrganizationProfilePage.tsx upper-cases the roles before the lookup)';
export const FOLLOWS_MAIL_CASE =
  'NOT RE-EXAMINED: continues from the invitation and the mail of the case before it in this file, which is skipped on Issue Register PHX-120 (the mail names the roles "associate, admin"); run it when that case runs';

/** A case blocked by two reasons names both. */
export const alsoBlockedBy = (first: string, second: string): string => `${first}; also ${second}`;
