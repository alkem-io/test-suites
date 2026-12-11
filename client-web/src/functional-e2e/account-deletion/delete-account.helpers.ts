// Shared scaffolding for the delete-own-account walks (US1
// `us1-delete-own-account.spec.ts`, US2 `us2-blocked-resources.spec.ts`, US3
// `us3-reauth-freshness.spec.ts`).
//
// W2 Tier 0 item 3: subjects are provisioned and read back through named
// `@alkemio/tests-lib` functions only — public Kratos registration with the
// subject's own verification mail (`registerTestUser`), then `node(id)` and the
// admin's actor directory. No SQL, so everything here runs on the shared test
// cluster. The audit-row reader (`getAuditRowsFor`) is the one exception and is
// used only by `@local-stack` cases.
//
// Phoenix: a user is deleted by `parkActor(id, mode: SCRUB)` — by the user
// (self) or by a platform admin. It ends every session, removes the sign-in
// identity and makes `node(id)` answer nothing (probed 2026-12-07). A user
// that still hosts a Space is refused with CONFLICT, and Spaces cannot be
// deleted yet, so such a subject is left behind by the teardown.
//
// Since client-web#10437 (054 FR-001 amended 2026-10-23) the Delete-account
// card lives in the collapsed "Danger Zone" section at the end of the user
// settings **Account** tab, not on the Security tab.

import { expect, type Page } from '@playwright/test';
import {
  errorCode,
  listActors,
  queryHarnessDb,
  readNode,
  readViewer,
  registerTestUser,
  TestUser,
  UniqueIDGenerator,
  type GraphqlActor,
  type ParkMode,
} from '@alkemio/tests-lib';
import { parkActor } from '@alkemio/tests-lib/domain/organizations';
// PHOENIX GAP: legacy-only call, stubbed (see legacy-gap.ts); only the `@local-stack` us3 walk reaches it.
import { getUserToken } from './legacy-gap';
import { testConfiguration } from '@src/config/test.configuration';
import { userMenuAvatar } from '../authentication/common-authentication-page-elements';
import { answeredNothing, must } from '../helpers/lib-actor.helper';
import { openSettingsSection } from '../helpers/settings-section.helper';
import { signIn } from './account-deletion.helpers';

export const baseUrl = (
  process.env.ALKEMIO_BASE_URL || 'http://localhost:3400'
).replace(/\/$/, '');

// `registerInKratosOrFail` stores the harness admin password for every
// identity it creates; sign in with the same config value.
export const harnessPassword = testConfiguration.identities.admin.password;
export const adminEmail = process.env.AUTH_ADMIN_EMAIL || 'admin@alkem.io';

/** contracts/deleteuser-self-branch.md §2 — the 15-minute privileged window,
 * mirrored so US3 can age a real session "just outside" it. */
export const PRIVILEGED_SESSION_WINDOW_S = 15 * 60;

export interface DisposableSubject {
  email: string;
  displayName: string;
  userId: string;
  accountId: string;
}

/**
 * Registers + verifies a fresh disposable identity through public Kratos (its
 * own verification mail, read by recipient), lets its first sign-in create
 * the Alkemio user, and reads back the id, account and the display name the
 * typed-name confirm requires.
 */
export const provisionSubject = async (
  label: string
): Promise<DisposableSubject> => {
  const uniqueId = UniqueIDGenerator.getID();
  const first = `Del${uniqueId}`;
  const last = `${label}Fixture`;
  const account = await registerTestUser({
    email: `del-${label}-${uniqueId}@test.alkem.io`,
    name: { first, last },
  });
  const viewer = must(await readViewer({ session: account.session }), `read the new subject ${label}`).viewer;
  const displayName = viewer.actor?.about?.displayName;
  if (viewer.id !== account.id || !account.accountId || !displayName) {
    throw new Error(`provisionSubject(${label}): incomplete user read back`);
  }
  return {
    email: account.email,
    displayName,
    userId: account.id,
    accountId: account.accountId,
  };
};

/** Signs `email` in through the real SPA form in `page`'s own context, so
 * the session the delete flow gates on is genuinely fresh. */
export const loginAsSubject = (page: Page, email: string): Promise<void> =>
  signIn(page, email, harnessPassword);

/**
 * Reaches the Delete-account card the way a user does: header avatar menu →
 * "My Account" (the settings Account tab) → expand "Danger Zone". Idempotent:
 * an already-open section stays open.
 */
export const openDeleteAccountSection = async (page: Page): Promise<void> => {
  await userMenuAvatar(page).click();
  await page.getByRole('menuitem', { name: 'My Account', exact: true }).click();
  await page.waitForURL(/\/settings\/account(\?|$)/);
  await expect(
    page
      .getByRole('main')
      .getByRole('tablist')
      .getByRole('tab', { name: 'Account', exact: true })
  ).toHaveAttribute('aria-selected', 'true');
  await openSettingsSection(page, /^Danger Zone/);
  await expect(deleteAccountTriggerButton(page)).toBeVisible();
};

export const deleteAccountTriggerButton = (page: Page) =>
  page.getByRole('button', { name: 'Delete account', exact: true });
export const typedNameField = (page: Page) =>
  page.getByPlaceholder('Type your name to confirm');
export const confirmDeleteButton = (page: Page) =>
  page.getByRole('button', { name: 'Delete my account', exact: true });
export const logInHeaderLink = (page: Page) =>
  page.getByRole('link', { name: 'Log in', exact: true });
export const notificationsButton = (page: Page) =>
  page
    .getByRole('banner')
    .getByRole('button', { name: 'Notifications', exact: true });

let adminTokenPromise: Promise<string> | undefined;
export const getAdminToken = (): Promise<string> => {
  if (!adminTokenPromise) {
    adminTokenPromise = getUserToken(adminEmail);
  }
  return adminTokenPromise;
};

/**
 * Whether the platform still holds this user, read by the platform admin:
 * `node(id)` resolves it (true) or answers nothing (false: a null node, or
 * only NOT_FOUND / FORBIDDEN). Any other answer is an error, never a silent
 * "gone". The server answers a missing user and one the reader may not see
 * alike, so `false` proves a deletion only after a `true` from this same read
 * and beside `userListed` turning false.
 */
export const userExists = async (userId: string): Promise<boolean> => {
  const result = await readNode(userId, TestUser.GLOBAL_ADMIN);
  if (result.data?.node?.id === userId) return true;
  if (answeredNothing(result, data => data.node)) {
    return false;
  }
  throw new Error(
    `userExists(${userId}): unexpected answer ${JSON.stringify(result.error?.errors ?? result.data)}`
  );
};

/** Whether the platform admin's user search by email still lists the subject. */
export const userListed = async (
  subject: Pick<DisposableSubject, 'email' | 'userId'>
): Promise<boolean> =>
  must(
    await listActors({ email: subject.email }, TestUser.GLOBAL_ADMIN, 10),
    'search users by email'
  ).actors.edges.some(edge => edge.node.id === subject.userId);

/**
 * Deletes a user through `parkActor`, as `actor` (the user itself, or a platform admin). Returns the raw result so
 * a walk can assert a refusal. The mode defaults to the library's (KEPT). A user deleting itself must send SCRUB,
 * as the client does: the server refuses a self-sent KEPT with FORBIDDEN before it looks at anything else
 * (server-go#38).
 */
export const parkUser = (userId: string, actor: GraphqlActor, mode?: ParkMode) => parkActor(userId, actor, mode);

/** The code the server gives when a user or an organisation that still hosts resources is deleted (server-go Wave 5). */
export const ACCOUNT_DELETION_BLOCKED = 'ACCOUNT_DELETION_BLOCKED';

/**
 * Teardown: delete the subject with its sign-in identity unless the walk
 * already did (the node then answers nothing — the expected outcome after a
 * green deletion walk). A subject that still hosts a Space cannot be deleted
 * (CONFLICT) and Spaces cannot be deleted on Phoenix yet, so that subject is
 * left behind under its run-unique address. Anything else fails the hook.
 */
export const deleteSubjectIfPresent = async (
  userId?: string
): Promise<void> => {
  if (!userId) return;
  if (!(await userExists(userId))) return;
  const result = await parkUser(userId, TestUser.GLOBAL_ADMIN);
  if (!result.error) return;
  // Since server-go Wave 5 the refusal carries its own code (it was CONFLICT before).
  if (errorCode(result) === ACCOUNT_DELETION_BLOCKED) {
    console.info(`[teardown] subject ${userId} still hosts a Space — left in place`);
    return;
  }
  throw new Error(
    `teardown: deleting subject ${userId} failed: ${JSON.stringify(result.error.errors)}`
  );
};

/**
 * Runs every teardown step and fails once at the end if any did, so one
 * failure never hides (or skips) the others.
 */
export const runTeardown = async (
  steps: Array<[what: string, step: () => Promise<unknown>]>
): Promise<void> => {
  const failures: string[] = [];
  for (const [what, step] of steps) {
    try {
      await step();
    } catch (error) {
      failures.push(`${what}: ${(error as Error).message}`);
    }
  }
  if (failures.length > 0) {
    throw new Error(`teardown failed:\n${failures.join('\n')}`);
  }
};

// --- @local-stack only ------------------------------------------------------

export type AuditRow = {
  category: string;
  initiatorRole: string;
  outcome: string;
  details: Record<string, unknown> | null;
};

/**
 * The account-deletion audit rows for a subject. The audit trail has no
 * GraphQL read surface, so this needs loopback Postgres (HARNESS_POSTGRES_*):
 * only `@local-stack` cases call it.
 */
export const getAuditRowsFor = (subjectUserId: string): Promise<AuditRow[]> =>
  queryHarnessDb<AuditRow>(
    `SELECT category, "initiatorRole", outcome, details
     FROM platform_audit_entry
     WHERE "subjectUserId" = $1
     ORDER BY "createdDate" ASC`,
    [subjectUserId]
  );
