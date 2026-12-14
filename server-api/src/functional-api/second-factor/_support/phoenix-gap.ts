/**
 * What the legacy second-factor suite did through its harness back doors and Phoenix offers no API for
 * (re-checked 2026-12-14 on server-go develop 3f4861a). Each stands here as a placeholder that throws, so a case
 * that needs one stays written in full and names what is missing when it is run.
 *
 * - `ageRuleSince`: the legacy harness moved a rule's switch-on time into the past by SQL. On Phoenix the time is
 *   written by `setSecondFactorRequirement` only (the `security` block of `core.org_settings` /
 *   `core.platform_settings` is read-only to `setSettings`, db/seed/attributes/attribute_type.tsv), and specs here do
 *   not touch the database. Every assertion past a rule's deadline needs it.
 * - `mintBffSession`: the legacy harness wrote session records into Redis (any `acr`, any count of second-step ways,
 *   any creation time). Phoenix sessions come from real sign-ins only (`_support/sessions.ts`), so a session Kratos
 *   would never grant (a password-only session of an enrolled identity, a session with no count, a session begun at
 *   an exact second) cannot be made.
 * - `addressCounters` / `addressCountersExpireAt`: the login proxy's Redis counters; the stack's Redis is not
 *   published to the runner and specs do not read stores.
 */
const gap =
  (what: string): any =>
  () => {
    throw new Error(`PHOENIX GAP: ${what}`);
  };

export const ageRuleSince: (target: { organizationId: string }, days: number) => Promise<void> = gap(
  'a rule cannot be aged through the API (no database access from specs)'
);
export const mintBffSession: any = gap(
  'a platform session cannot be fabricated; sessions come from real sign-ins only'
);
export const addressCounters: () => Promise<{ address: string; value: string | null }[]> = gap(
  "the login proxy's counters cannot be read (no store access from specs)"
);
export const addressCountersExpireAt: () => Promise<number | null> = gap(
  "the login proxy's counters cannot be read (no store access from specs)"
);

/*
 * The legacy names the four `*.measure.ts` files import. Those files are measurements, not cases; they are not ported
 * and run in no project, and they keep compiling against these placeholders. The cases use the real helpers in
 * `kratos.ts`, `graphql.ts`, `sessions.ts`, `throwaway.ts` and `live.ts`.
 */
const notPorted = gap('the measurement files are not ported to Phoenix');
export const awaitLive: any = notPorted;
export const clearAddressCounters: any = notPorted;
export const createPrivateRoom: any = notPorted;
export const createSettingsFlow: any = notPorted;
export const credentialTypes: any = notPorted;
export const enrolTotp: any = notPorted;
export const eventually: any = notPorted;
export const isInvalidCodeVerdict: any = notPorted;
export const kratosErrorId: any = notPorted;
export const loginWithPassword: any = notPorted;
export const passwordLogin: any = notPorted;
export const postToRoom: any = notPorted;
export const recoveryCodesOf: any = notPorted;
export const setOrganizationRule: any = notPorted;
export const startSecondStep: any = notPorted;
export const submitSettings: any = notPorted;
export const submitWrongTotp: any = notPorted;
export const subscribeToRoom: any = notPorted;
export const whoami: any = notPorted;
export const withThrowawayOrganization: any = notPorted;
export const queryHarnessDb = <_T = any>(..._args: any[]): any => notPorted();
export type KratosAnswer = any;
export type RoomSubscription = any;
export type SecondStep = any;
export type ThrowawayUser = any;
