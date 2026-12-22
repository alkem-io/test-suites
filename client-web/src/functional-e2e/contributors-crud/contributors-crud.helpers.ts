import { expect, type Locator, type Page } from '@playwright/test';
import {
  deleteIdentity,
  execute,
  readMembers,
  readViewer,
  registerTestUser,
  TestUser,
  UniqueIDGenerator,
  type GraphqlActor,
  type TestUserAccount,
} from '@alkemio/tests-lib';
import { readRoute } from '@alkemio/tests-lib/domain/crud';
import { parkActor, ParkMode } from '@alkemio/tests-lib/domain/organizations';
import { must } from '../helpers/lib-actor.helper';
import {
  addOrganizationAssociate,
  createTestOrganization,
  type TestOrganization,
} from '../helpers/organization.helper';
import {
  baseUrl,
  expectMutationAnswered,
  teardownScenario,
} from '../helpers/space-access.helper';
import { TestScenarioFactory, type TestScenarioConfig, type OrganizationWithSpaceModel } from '../helpers/scenario.helper';

/**
 * Shared set-up, teardown and locators for the contributors CRUD walks
 * (alkem-io/alkemio#1699). Every walk owns its data: disposable users for
 * anything that is edited. The harness personas are only ever read.
 *
 * Phoenix (78226a9, probed 2026-12-07): organisations are created with
 * `createOrganization` and deleted by parking them (`parkActor`, SCRUB: the id
 * stays, the organisation no longer resolves or lists); virtual contributors are
 * created with `createAgent`. PHOENIX GAP: a virtual contributor cannot be
 * deleted (`parkActor` answers VALIDATION for an agent: parking is declared for
 * users, guests and organisations only), so `deleteVcIfPresent` stays a no-op.
 */

export { baseUrl };

/** One id per file run; every display name and nameID carries it. */
export const runId = (): string => UniqueIDGenerator.getID();

// ---------------------------------------------------------------- seeding

/**
 * An "organisation scenario". The Phoenix scenario factory does not create an
 * organisation (it hosts the Space on the platform admin's account), so this
 * builds the factory's space-only scenario and its `organization` is an empty
 * placeholder; a walk that needs a run-owned organisation uses
 * `seedOrganization`. Kept for the importers that only need a scenario.
 */
export const seedOrganizationScenario = async (
  name: string,
  config: Partial<TestScenarioConfig> = {}
): Promise<OrganizationWithSpaceModel> => {
  const scenario = await TestScenarioFactory.createBaseScenarioOrganization({
    name,
    ...config,
  });
  expect(scenario.scenarioSetupSucceeded, `scenario '${name}' set up`).toBe(
    true
  );
  return scenario;
};

export { teardownScenario };

export type DisposableUser = {
  id: string;
  email: string;
  /** The user's handle (`/user/<nameId>`). */
  nameId: string;
  displayName: string;
};

/** The accounts registered in this worker, so a delete can reach the Kratos identity and a read the session. */
const accounts = new Map<string, TestUserAccount>();

/**
 * A verified Kratos identity + Phoenix user (Kratos self-service registration +
 * mailed verification) that can sign in with the harness password. Use it for
 * every walk that edits a user: the shared personas are never mutated.
 */
export const registerDisposableUser = async (
  label: string
): Promise<DisposableUser> => {
  const token = label.toLowerCase().replace(/[^a-z0-9]+/g, '');
  const account = await registerTestUser({
    prefix: `crud-${token}`,
    name: { first: 'Crud', last: token },
  });
  accounts.set(account.id, account);
  const actor = must(
    await readViewer({ session: account.session }),
    `viewer of ${account.email}`
  ).viewer.actor;
  return {
    id: account.id,
    email: account.email,
    nameId: account.handle ?? (actor as { handle?: string } | null)?.handle ?? '',
    displayName: actor?.about?.displayName ?? '',
  };
};

/** The account (the host of Spaces, virtual contributors and packs) of a disposable user registered in this worker. */
export const disposableAccountId = (user: DisposableUser): string => {
  const account = accounts.get(user.id);
  if (!account) throw new Error(`disposableAccountId: ${user.email} was not registered in this worker`);
  return account.accountId;
};

/** The lib actor of a disposable user registered in this worker (its own session), else its email. */
export const disposableActor = (user: DisposableUser): GraphqlActor => {
  const account = accounts.get(user.id);
  return account ? { session: account.session } : { email: user.email };
};

/**
 * Removes a disposable user; a no-op for undefined. PHOENIX GAP: there is no
 * user deletion, so only the Kratos identity is deleted (the address can be
 * registered again); the Phoenix user stays.
 */
export const deleteDisposableUser = async (
  user: DisposableUser | undefined
): Promise<void> => {
  if (!user) return;
  const account = accounts.get(user.id);
  if (!account) return;
  await deleteIdentity(account.identityId);
  accounts.delete(user.id);
};

/**
 * A run-owned organisation, created by the platform admin (who becomes its
 * associate and admin; a new organisation has no owner). `displayName` must be
 * run-unique: display names are unique among organisations, and the handle
 * (`nameID`) is derived from it.
 */
export const seedOrganization = (displayName: string): Promise<TestOrganization> =>
  createTestOrganization({ displayName });

export type { TestOrganization };

/**
 * Makes a disposable user an Associate of an organisation the way Phoenix
 * admits one: the platform admin invites, the user accepts (there is no
 * direct grant; the organisation id is the resource, the legacy roleSetId).
 */
export const associateUser = async (
  user: DisposableUser,
  organizationId: string
): Promise<void> => {
  await addOrganizationAssociate(organizationId, {
    id: user.id,
    actor: disposableActor(user),
  });
};

/** Ids of the users holding `role` (e.g. 'associate', 'admin') on an organisation (its members, Phoenix-side). */
export const usersInOrgRole = async (
  organizationId: string,
  role: string
): Promise<string[]> =>
  must(
    await readMembers(organizationId, TestUser.GLOBAL_ADMIN, {
      role: role.toLowerCase(),
      actorType: 'user',
    }),
    `members(${organizationId}, ${role})`
  ).members.edges.map(e => e.node.actor.id);

/**
 * The id behind an organisation nameID (handle), read by the platform admin,
 * or null when nothing resolves at `/organization/<nameId>` (never created, or
 * deleted: a parked organisation no longer resolves).
 */
export const organizationIdByNameId = async (
  nameId: string
): Promise<string | null> => {
  const node = must(
    await readRoute(`/organization/${nameId}`, TestUser.GLOBAL_ADMIN),
    `resolve(/organization/${nameId})`
  ).resolve.node;
  return node && node.entityType.toLowerCase() === 'organization' ? node.id : null;
};

// eslint-disable-next-line no-restricted-syntax -- Phoenix port: the lib has no user settings / notificationPrefs read yet (listed as a wanted lib addition)
const USER_RECORD = /* GraphQL */ `
  query CrudUserRecord($ids: [UUID!]) {
    actors(filter: { ids: $ids }, first: 1) {
      edges {
        node {
          id
          ... on User {
            handle
            about {
              displayName
              tagline
            }
            settings
            notificationPrefs
          }
        }
      }
    }
  }
`;

export type UserRecord = {
  id: string;
  handle: string;
  about: { displayName: string; tagline: string | null };
  /** e.g. `{ user_contact: 'any_registered' | 'nobody', … }` */
  settings: Record<string, unknown>;
  /** `{ <event>: { email, inapp, push } }`, e.g. `post_published`. */
  notificationPrefs: Record<string, { email?: boolean; inapp?: boolean; push?: boolean }>;
};

/**
 * A user as the platform admin reads it (Phoenix serves no `node` read for a
 * user here — "node removed read path reader-2" — so the directory is read by id).
 */
export const readUserRecord = async (id: string): Promise<UserRecord> => {
  const node = must(
    await execute<{ actors: { edges: { node: UserRecord }[] } }, { ids: string[] }>(
      USER_RECORD,
      { ids: [id] },
      TestUser.GLOBAL_ADMIN
    ),
    `user record ${id}`
  ).actors.edges[0]?.node;
  if (!node) throw new Error(`user record ${id}: not found`);
  return node;
};

/**
 * Deletes an organisation a walk created, if it still exists: on Phoenix the
 * platform admin parks it (SCRUB). A no-op for undefined or for a nameID that
 * no longer resolves. An organisation that still hosts a Space or a virtual
 * contributor is refused (CONFLICT) and stays.
 */
export const deleteOrganizationIfPresent = async (
  nameId: string | undefined
): Promise<void> => {
  if (!nameId) return;
  const id = await organizationIdByNameId(nameId);
  if (!id) return;
  must(await parkActor(id, TestUser.GLOBAL_ADMIN, ParkMode.SCRUB), `park organisation ${nameId}`);
};

/**
 * Deletes a VC a walk seeded. PHOENIX GAP: a virtual contributor cannot be
 * deleted (see the file header), so the VC stays; a documented no-op.
 */
export const deleteVcIfPresent = async (_id: string | undefined): Promise<void> => {
  return;
};

/**
 * Runs cleanup steps in order, never skipping one because an earlier one
 * threw; the failures are re-thrown together at the end. One failed
 * `deleteUser` must not leave the organisation (or a VC that blocks its
 * account's deletion) behind on a shared environment.
 */
export const runCleanup = async (
  steps: Array<[what: string, step: () => Promise<unknown>]>
): Promise<void> => {
  const failures: string[] = [];
  for (const [what, step] of steps) {
    try {
      await step();
    } catch (error) {
      failures.push(`${what}: ${error instanceof Error ? error.message : error}`);
    }
  }
  if (failures.length > 0) {
    throw new Error(
      `cleanup: ${failures.length} of ${steps.length} steps failed\n${failures.join('\n')}`
    );
  }
};

// --------------------------------------------------------------- locators

/** A settings tab in the user / organisation / VC settings shell. */
export const settingsTab = (page: Page, name: string): Locator =>
  page
    .getByRole('main')
    .getByRole('tablist')
    .getByRole('tab', { name, exact: true });

/** The exact, ordered tab strip of a settings shell. */
export const expectSettingsTabs = async (page: Page, names: string[]) => {
  await expect(
    page.getByRole('main').getByRole('tablist').getByRole('tab')
  ).toHaveText(names);
};

/**
 * An Account-tab resource section by its full heading, e.g.
 * "Virtual Contributors 0/3" or "Custom Homepages Not available". The
 * heading text carries the used/limit capacity, so an exact name pins it.
 */
export const accountSection = (page: Page, heading: string): Locator =>
  page.getByRole('heading', { level: 3, name: heading, exact: true });

/** The tab-wide "Unsaved changes" bar every CRD settings tab commits through. */
export const unsavedChangesBar = (page: Page): Locator =>
  page.getByRole('region', { name: 'Unsaved changes' });

/** Saves through the bar and waits for the toast and the bar to go away. */
export const saveChanges = async (page: Page) => {
  const bar = unsavedChangesBar(page);
  await expect(bar).toBeVisible();
  await bar.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(page.getByText('Changes saved', { exact: true })).toBeVisible();
  await expect(bar).toBeHidden();
};

/** The notice client-web#10398 puts wherever a VC used to be created, added or mentioned. */
export const VC_PAUSED_TITLE =
  'Virtual Contributors are getting an upgrade! 🚀';
export const vcPausedNotice = (page: Page): Locator =>
  page.getByRole('region', { name: VC_PAUSED_TITLE, exact: true });

export const orgSettingsUrl = (nameId: string, tab: string) =>
  `${baseUrl}/organization/${nameId}/settings/${tab}`;
export const userSettingsUrl = (nameId: string, tab: string) =>
  `${baseUrl}/user/${nameId}/settings/${tab}`;

/** The row for one organisation in Administration → Organisations, found by its display name. */
export const adminOrganizationRow = async (
  page: Page,
  displayName: string
): Promise<Locator> => {
  await page.goto(`${baseUrl}/admin/organizations`);
  // The list filters server-side on displayName.
  await page.getByRole('searchbox', { name: 'Search…' }).fill(displayName);
  return page.getByRole('row').filter({
    has: page.getByRole('link', { name: displayName, exact: true }),
  });
};

/** Deletes an organisation from Administration → Organisations and waits for its row to go. */
export const deleteOrganizationInAdmin = async (
  page: Page,
  displayName: string
) => {
  const row = await adminOrganizationRow(page, displayName);
  await expect(row).toHaveCount(1);
  await row.getByRole('button', { name: 'Delete', exact: true }).click();
  const confirm = page.getByRole('alertdialog', {
    name: `Delete ${displayName}?`,
  });
  // The row leaves the list before the delete round trip has finished: wait
  // for the mutation's answer, or a read-back right after races the delete.
  // Phoenix deletes an organisation by parking it (NativeAdminParkOrganization:
  // parkActor, mode SCRUB).
  const deleted = expectMutationAnswered(page, 'parkActor');
  await confirm.getByRole('button', { name: 'Delete', exact: true }).click();
  await deleted();
  await expect(confirm).toBeHidden();
  await expect(row).toHaveCount(0);
};

/** The Account tab's resource-section headings (the collapsible triggers), in page order. */
export const accountSectionHeadings = (page: Page): Locator =>
  page
    .getByRole('main')
    .getByRole('heading', { level: 3 })
    .filter({ has: page.getByRole('button') });

/**
 * Exact count, order and accessible names of a locator's matches. The
 * Account-tab headings render their capacity badge as a separate node, so
 * textContent reads "Hosted Spaces0/0" while the accessible name — what a
 * user hears and what `accountSection` matches — is "Hosted Spaces 0/0".
 */
export const expectAccessibleNames = async (
  locator: Locator,
  names: string[]
) => {
  await expect(locator).toHaveCount(names.length);
  for (const [index, name] of names.entries()) {
    await expect(locator.nth(index)).toHaveAccessibleName(name);
  }
};

/** A literal string as a RegExp source (display names may carry `.`, `(`, `+` …). */
export const escapeRegExp = (value: string): string =>
  value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
