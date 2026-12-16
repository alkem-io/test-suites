import {
  delay,
  invite,
  readPlatformConfig,
  readRequests,
  registerTestUser,
  RequestEvent,
  resendInvitation,
  respondToRequest,
  setSetting,
  TestUser,
  TestUserManager,
  UniqueIDGenerator,
  VerificationEvent,
  type GraphqlActor,
  type GraphqlResult,
  type TestUserAccount,
} from '@alkemio/tests-lib';
import { setOrganizationVerification } from '@alkemio/tests-lib/domain/organizations';
import { must } from '../helpers/lib-actor.helper';
import { mailsTo, type MailItem } from '../helpers/mail.helper';
import { createTestOrganization, type TestOrganization } from '../helpers/organization.helper';

/**
 * Local GraphQL/mailbox helpers for the email invitation acceptance walks, ported to Phoenix.
 *
 * Phoenix has one membership-request model for every resource: an email invitation is a `MembershipRequest` with
 * `email` set, created by `invite(resource, { emails })`, listed by `requests(resource)`, resent by
 * `resendInvitation(id)` and revoked by `respondToRequest(id, "cancel")`. The legacy role-set / platform-invitation
 * calls map onto those, so the helpers work for a space and an organization alike (the organization id is the
 * resource, as the space id is). Organization fixtures come from ../helpers/organization.helper.
 *
 * Two things differ for an organization today (probed 2026-12-07; see the specs' PHOENIX DEFECT notes): an
 * organization email invitation sends no email, and an organization invitation cannot offer Admin or Owner.
 * The pre-port helpers (domain verification, the legacy SDK) are in git history
 * (git show d0a79b7:client-web/src/functional-e2e/organization-email-invitations/organization-email-invitations.helpers.ts).
 *
 * A "token" is kept in the signatures for the external callers; on Phoenix it is the acting persona's email
 * (there are no bearer tokens — every call is a cookie session, resolved by `actorOf`).
 *
 * Every mail assertion is a per-address DELTA (count before, act, count after): invitee addresses are unique per
 * run, so no walk prunes the shared mailbox and no walk reads another walk's mail.
 */

export { TestUser, TestUserManager };

export const baseUrl = process.env.ALKEMIO_BASE_URL || 'http://localhost:3400';

export const runSuffix = UniqueIDGenerator.getID();

export const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// ─── Actors ───────────────────────────────────────────────────────────────

const PERSONAS = new Set<string>(Object.values(TestUser));

/** The actor behind a "token": a persona email resolves to its managed session, anything else signs in by email. */
export const actorOf = (token: string): GraphqlActor => {
  const local = token.replace(/@alkem\.io$/i, '');
  return PERSONAS.has(local) ? (local as TestUser) : { email: token };
};

/** The platform admin's "token" (its persona email; the harness persona, never a UI session). */
export const adminToken = async (): Promise<string> => {
  await TestUserManager.ensure();
  return TestUserManager.users.globalAdmin.email;
};

// ─── Result shape ─────────────────────────────────────────────────────────

export type ApiResult<T> = {
  data: T | undefined;
  errors: Array<{ message?: string; extensions?: { code?: string } }>;
  raw: string;
};

const toApiResult = <T>(result: GraphqlResult<T>): ApiResult<T> =>
  result.error
    ? {
        data: undefined,
        errors: result.error.errors.map(e => ({ message: e.message, extensions: { code: e.code } })),
        raw: JSON.stringify(result.error),
      }
    : { data: result.data, errors: [], raw: JSON.stringify(result.data) };

export const errorCodeOf = (result: { errors: ApiResult<unknown>['errors'] }): string | undefined =>
  result.errors[0]?.extensions?.code;

/** Phoenix's refusal for a resend inside the recipient's interval (app.ErrResendTooSoon). */
export const RESEND_TOO_SOON_CODE = 'INVITATION_RESEND_TOO_SOON';

// ─── Email invitations ────────────────────────────────────────────────────

/** `invite` with picked actors and/or typed emails; one outcome per invitee. */
export const inviteRaw = async (
  resourceId: string,
  token: string,
  options: { actorIds?: string[]; emails?: string[]; roles?: string[]; message?: string; language?: string }
) =>
  toApiResult(
    await invite(
      resourceId,
      {
        actors: options.actorIds ?? [],
        emails: options.emails ?? [],
        roles: options.roles ?? [],
        message: options.message ?? `E2E invitation ${runSuffix}`,
        language: options.language,
      },
      actorOf(token)
    )
  );

/** Creates one email invitation on `resourceId` as `token` and returns its request id (throws otherwise). */
export const createEmailInvitation = async (
  resourceId: string,
  email: string,
  token: string,
  options: { roles?: string[]; message?: string } = {}
): Promise<string> => {
  const res = await inviteRaw(resourceId, token, { emails: [email], ...options });
  const outcome = res.data?.invite[0];
  if (res.errors.length > 0 || outcome?.outcome !== 'SENT' || !outcome.request?.id) {
    throw new Error(`email invitation for ${email} on ${resourceId} was not created: ${res.raw}`);
  }
  return outcome.request.id;
};

type RequestRow = NonNullable<Awaited<ReturnType<typeof readRequests>>['data']>['requests']['edges'][number]['node'];

const PENDING_STATES = new Set(['INVITED', 'OPEN', 'NEW']);

export type OpenEmailInvitation = { id: string; email: string; roles: string[]; state: string | null | undefined };

/** Every membership request of a resource, read as `token` (the list the pending tables render). */
export const listRequestsRaw = async (resourceId: string, token: string): Promise<ApiResult<RequestRow[]>> => {
  const res = toApiResult(await readRequests({ resource: resourceId }, actorOf(token)));
  return { ...res, data: res.data?.requests.edges.map(e => e.node) };
};

/** The resource's OPEN email invitations, in the legacy `lookup.roleSet.platformInvitations` shape. */
export const listOpenEmailInvitations = async (
  roleSetId: string,
  token: string
): Promise<ApiResult<{ lookup: { roleSet: { platformInvitations: OpenEmailInvitation[] } } }>> => {
  const res = await listRequestsRaw(roleSetId, token);
  const platformInvitations = (res.data ?? [])
    .filter((r): r is RequestRow & { email: string } => !!r.email && PENDING_STATES.has(String(r.state)))
    .map(r => ({ id: r.id, email: r.email, roles: r.roles, state: r.state }));
  return { ...res, data: res.data ? { lookup: { roleSet: { platformInvitations } } } : undefined };
};

export const openEmailAddresses = async (roleSetId: string, token: string): Promise<string[]> => {
  const res = await listOpenEmailInvitations(roleSetId, token);
  if (res.errors.length > 0) throw new Error(`listing open email invitations failed: ${res.raw}`);
  return (res.data?.lookup.roleSet.platformInvitations ?? []).map(p => p.email);
};

/** One request of a resource by id (Phoenix has no single-request lookup), or undefined. */
export const lookupRequest = async (resourceId: string, id: string, token: string): Promise<RequestRow | undefined> => {
  const res = await listRequestsRaw(resourceId, token);
  if (res.errors.length > 0) throw new Error(`listing requests of ${resourceId} failed: ${res.raw}`);
  return res.data?.find(r => r.id === id);
};

/** Revokes an email invitation (Phoenix: the request's `cancel` event, as the pending table's Revoke does). */
export const deleteEmailInvitationRaw = async (id: string, token: string) =>
  toApiResult(await respondToRequest(id, RequestEvent.CANCEL, actorOf(token)));

export const resendEmailInvitationRaw = async (id: string, token: string) =>
  toApiResult(await resendInvitation(id, actorOf(token)));

// ─── Mail (Swarmail, per address) ─────────────────────────────────────────

export type { MailItem };

/** How often the inbox is re-read while a walk waits on mail. */
const MAIL_POLL_MS = 500;
/** Delivery is fire-and-forget: "no (more) mail" only means something once nothing new has arrived for the address
 * for this long, and "exactly N" only once the count has held for this long. */
export const MAIL_QUIET_MS = 4_000;
/** Upper bound on waiting for mail that is expected to arrive at all. */
export const MAIL_DELIVERY_TIMEOUT_MS = 45_000;

export { mailsTo };

/**
 * Polls the mails to `address` until there are `expected` of them and that number has held for a full quiet
 * period — the one read behind every exact count and every "no more mail" claim. More than `expected` ends the poll
 * at once (the claim is already broken); fewer keeps polling until the delivery bound. Without `expected` it simply
 * waits for the address's mail to stop changing, for a settled baseline. Returns whatever is there at the end, so
 * the caller's own assertion carries the message.
 */
export const settledMailsTo = async (address: string, expected?: number): Promise<MailItem[]> => {
  const deadline = Date.now() + MAIL_DELIVERY_TIMEOUT_MS;
  let found = await mailsTo(address);
  let stableSince = Date.now();
  for (;;) {
    const now = Date.now();
    if (expected !== undefined && found.length > expected) return found;
    if ((expected === undefined || found.length >= expected) && now - stableSince >= MAIL_QUIET_MS) return found;
    if (now >= deadline) return found;
    // eslint-disable-next-line no-restricted-syntax -- poll interval of a quiet-window mailbox reader
    await delay(MAIL_POLL_MS);
    const next = await mailsTo(address);
    if (next.length !== found.length) stableSince = Date.now();
    found = next;
  }
};

/** Undoes quoted-printable transfer encoding so links, markup and names match as written: soft line breaks removed,
 * every `=XX` byte decoded, the bytes read as UTF-8. Swarmail already serves decoded parts, for which this is a
 * no-op unless the text itself contains `=XX`. */
export const decodeMailBody = (body: string | undefined): string =>
  Buffer.from(
    (body ?? '')
      .replace(/=\r?\n/g, '')
      .replace(/=([0-9A-F]{2})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16))),
    'latin1'
  ).toString('utf8');

// ─── Restored from the pre-port helpers (test-suites#799, H-4) ─────────────

/**
 * The subject of the organization invitation mail, as server-go drafts it (`notification_mail/subjects.txt`,
 * `organization_email_invitation`) and workspace spec 081 FR-009 prescribes it.
 */
export const organizationInvitationSubject = (organizationName: string) =>
  `You are invited to join ${organizationName} on Alkemio`;

/** The invitation entry link in an invitation mail (`/home?dialog=invitations`, the same one the Space mail carries). */
export const invitationLinkFromMail = (body: string | undefined): string | undefined =>
  decodeMailBody(body)
    .match(/href="([^"]*dialog=invitations[^"]*)"/)?.[1]
    ?.replace(/&amp;/g, '&');

/** Registers a throwaway user at an address the walk invented (an invited-by-email address that then signs up). */
export const registerUserAtAddress = (email: string, firstName: string): Promise<TestUserAccount> =>
  registerTestUser({ email, name: { first: firstName, last: 'E2E' } });

/** The invitations of a resource addressed to a registered user (actor rows), as `token` reads them. */
export const listInvitations = async (resourceId: string, token: string) =>
  ((await listRequestsRaw(resourceId, token)).data ?? []).filter(r => !!r.actor);

/**
 * An organization that admits users of `domain` on its own: the domain is on the record, a platform admin verifies
 * it and the "matching domain may join" setting is on (`allow_domain_join`, `org_settings`).
 */
export const createDomainJoinOrganization = async (label: string, domain: string): Promise<TestOrganization> => {
  const organization = await createTestOrganization({
    displayName: `${label} ${runSuffix}`,
    domain,
  });
  // Verification cannot be skipped: an organization is verified from a pending request only.
  must(
    await setOrganizationVerification(organization.id, VerificationEvent.Request, TestUser.GLOBAL_ADMIN),
    `request verification of ${organization.id}`
  );
  must(
    await setOrganizationVerification(organization.id, VerificationEvent.Verify, TestUser.GLOBAL_ADMIN),
    `verify ${organization.id}`
  );
  must(
    await setSetting(organization.id, 'core', 'org_settings', { allow_domain_join: true }, TestUser.GLOBAL_ADMIN),
    `allow domain join on ${organization.id}`
  );
  return organization;
};

/** The language the invite dialog can suggest: an eligible one that is not the default, read from the same config. */
export const readEligibleLanguage = async (): Promise<{ eligible: string | undefined; all: string[] }> => {
  const config = must(await readPlatformConfig(), 'platform config').config;
  const all = (config.languages ?? []) as string[];
  return { eligible: all.find(code => code !== config.defaultLanguage), all };
};

/** The endonyms the language select renders (crd-common `languages.<code>`). */
export const LANGUAGE_ENDONYMS: Record<string, string> = {
  bg: 'Български',
  de: 'Deutsch',
  en: 'English',
  es: 'Español',
  fr: 'Français',
  nl: 'Nederlands',
  pt: 'Português (Brasil)',
  ua: 'Українська',
};
