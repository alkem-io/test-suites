import { testConfig } from '../config/config';
import { markMailbox, waitForRecoveryLink, waitForVerificationLink } from '../mail/swarmail';

/**
 * Identities on Phoenix live in Kratos. There is no `createUser` mutation: core creates the Alkemio user
 * (with its account) when it captures a Kratos registration, and a login needs a verified address
 * (`require_verified_address`). So a harness user is made the way `phoenix/deploy/dev/dev-accounts.sh` makes
 * the development accounts: self-service registration through the Kratos API flow, then the verification
 * link from the mail.
 */

export type RegisteredIdentity = {
  identityId: string;
  email: string;
};

export type NameTraits = { first: string; last: string };

const json = { 'content-type': 'application/json', accept: 'application/json' };

/** Kratos's "an account with the same identifier exists" message id. */
const DUPLICATE_IDENTIFIER = 4000007;

export class KratosError extends Error {
  constructor(
    message: string,
    readonly body?: unknown,
  ) {
    super(message);
  }
}

const hasMessageId = (body: unknown, id: number): boolean =>
  JSON.stringify(body ?? {}).includes(`"id":${id}`);

/**
 * Self-service registration (API flow). Returns `undefined` when the address already has an identity.
 * Kratos mails the verification link; core captures the registration.
 */
export const registerIdentity = async (
  email: string,
  name: NameTraits,
  password: string = testConfig.password,
): Promise<RegisteredIdentity | undefined> => {
  const flow = (await (await fetch(`${testConfig.kratosPublicUrl}/self-service/registration/api`, { headers: json })).json()) as { id: string };
  const response = await fetch(`${testConfig.kratosPublicUrl}/self-service/registration?flow=${flow.id}`, {
    method: 'POST',
    headers: json,
    body: JSON.stringify({
      method: 'password',
      password,
      traits: { email, name, accepted_terms: true },
    }),
  });
  const body = (await response.json()) as { identity?: { id: string } };
  if (body.identity?.id) return { identityId: body.identity.id, email };
  if (hasMessageId(body, DUPLICATE_IDENTIFIER)) return undefined;
  throw new KratosError(`registration of ${email} failed (${response.status}): ${JSON.stringify(body).slice(0, 400)}`, body);
};

/** Completes a Kratos verification or recovery link through the API (method `link`). */
const completeLinkFlow = async (link: string, kind: 'verification' | 'recovery') => {
  const url = new URL(link);
  const flow = url.searchParams.get('flow');
  const token = url.searchParams.get('token');
  if (!flow || !token) throw new KratosError(`not a Kratos ${kind} link: ${link}`);
  const response = await fetch(`${testConfig.kratosPublicUrl}/self-service/${kind}?flow=${flow}`, {
    method: 'POST',
    headers: json,
    body: JSON.stringify({ method: 'link', token }),
  });
  return { status: response.status, body: (await response.json().catch(() => ({}))) as { state?: string } };
};

/** Verifies an address with the link Kratos mailed to it. */
export const verifyWithLink = async (link: string): Promise<void> => {
  const { status, body } = await completeLinkFlow(link, 'verification');
  if (body.state !== 'passed_challenge') {
    throw new KratosError(`verification did not pass (${status}): ${JSON.stringify(body).slice(0, 300)}`, body);
  }
};

/**
 * Registers and verifies a new identity. Returns `undefined` when the address already had one (left as it is).
 */
export const registerVerifiedIdentity = async (
  email: string,
  name: NameTraits,
  password: string = testConfig.password,
): Promise<RegisteredIdentity | undefined> => {
  const since = await markMailbox();
  const identity = await registerIdentity(email, name, password);
  if (!identity) return undefined;
  await verifyWithLink(await waitForVerificationLink(email, since));
  return identity;
};

/** Asks Kratos to mail a new verification link (self-service verification flow) and completes it. */
export const reverifyIdentity = async (email: string): Promise<void> => {
  const since = await markMailbox();
  const flow = (await (await fetch(`${testConfig.kratosPublicUrl}/self-service/verification/api`, { headers: json })).json()) as { id: string };
  const response = await fetch(`${testConfig.kratosPublicUrl}/self-service/verification?flow=${flow.id}`, {
    method: 'POST',
    headers: json,
    body: JSON.stringify({ method: 'link', email }),
  });
  if (response.status >= 400) {
    throw new KratosError(`verification request for ${email} failed (${response.status}): ${(await response.text()).slice(0, 300)}`);
  }
  await verifyWithLink(await waitForVerificationLink(email, since));
};

/**
 * Makes sure `email` has a verified identity: registers and verifies a new one, or re-verifies an existing one
 * whose address is still unverified (e.g. left by an interrupted run). Needs the Kratos admin API for the check.
 */
export const ensureVerifiedIdentity = async (
  email: string,
  name: NameTraits,
  password: string = testConfig.password,
): Promise<'created' | 'existing' | 'reverified'> => {
  if (await registerVerifiedIdentity(email, name, password)) return 'created';
  if (!testConfig.kratosAdminUrl) return 'existing';
  const identity = await findIdentityByEmail(email);
  const address = identity?.verifiable_addresses?.find(a => a.value.toLowerCase() === email.toLowerCase());
  if (address && !address.verified) {
    await reverifyIdentity(email);
    return 'reverified';
  }
  return 'existing';
};

/** Starts self-service recovery for an address (Kratos mails the link); returns the link. */
export const requestRecoveryLink = async (email: string): Promise<string> => {
  const since = await markMailbox();
  const flow = (await (await fetch(`${testConfig.kratosPublicUrl}/self-service/recovery/api`, { headers: json })).json()) as { id: string };
  const response = await fetch(`${testConfig.kratosPublicUrl}/self-service/recovery?flow=${flow.id}`, {
    method: 'POST',
    headers: json,
    body: JSON.stringify({ method: 'link', email }),
  });
  if (response.status >= 400) {
    throw new KratosError(`recovery request for ${email} failed (${response.status}): ${(await response.text()).slice(0, 300)}`);
  }
  return waitForRecoveryLink(email, since);
};

// ── Kratos admin API (direct; never exposed through the gateway) ────────────────────────────────────────────

export type KratosIdentity = {
  id: string;
  traits: { email: string; name?: NameTraits };
  verifiable_addresses?: { value: string; verified: boolean }[];
  state?: string;
};

const admin = (path: string) => {
  if (!testConfig.kratosAdminUrl) throw new KratosError('KRATOS_ADMIN_URL is not set');
  return `${testConfig.kratosAdminUrl}/admin${path}`;
};

export const findIdentityByEmail = async (email: string): Promise<KratosIdentity | undefined> => {
  const response = await fetch(admin(`/identities?credentials_identifier=${encodeURIComponent(email)}`), { headers: json });
  if (!response.ok) throw new KratosError(`identity lookup failed (${response.status})`);
  const list = (await response.json()) as KratosIdentity[];
  return list[0];
};

/** Deletes a Kratos identity. The Alkemio user stays (Phoenix has no user deletion mutation yet). */
export const deleteIdentity = async (identityId: string): Promise<void> => {
  const response = await fetch(admin(`/identities/${identityId}`), { method: 'DELETE' });
  if (response.status !== 204 && response.status !== 404) {
    throw new KratosError(`identity delete failed (${response.status})`);
  }
};

/** An admin-minted recovery link (no mail). */
export const adminRecoveryLink = async (identityId: string): Promise<string> => {
  const response = await fetch(admin('/recovery/link'), {
    method: 'POST',
    headers: json,
    body: JSON.stringify({ identity_id: identityId }),
  });
  const body = (await response.json()) as { recovery_link?: string };
  if (!body.recovery_link) throw new KratosError(`admin recovery link failed (${response.status})`, body);
  return body.recovery_link;
};
