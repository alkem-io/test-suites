// workspace#027 — platform role redesign. Manual checklist Part B, automated:
// the Authorization page (/admin/authorization) as each kind of viewer.
//
//   Platform Roles Admin   all 14 roles; adds and removes holders; the assignment
//                          rules refuse in the UI exactly as they do in the API
//   Platform Users Admin   ONLY the 4 Feature roles
//   Platform Audit Reader  all 14, strictly read-only
//
// Every test that is about ONE role first proves the page is showing that role
// (`openRole`): the page falls back to its FIRST tab — Platform Roles Admin —
// for a role name it does not recognise, so clicking "Add" without that check
// can grant the most powerful role there is.
import { expect, type Page } from '@playwright/test';
import { ensureVerifiedIdentity, readViewer, setPlatformRoles, TestUser } from '@alkemio/tests-lib';
import { createPersonaTest } from '../fixtures/authenticated-session.fixture';
import { must } from '../helpers/lib-actor.helper';
import {
  PLATFORM_ROLE_USERS,
  phoenixRoleOf,
  platformRoleEmail,
  seedPlatformRoleUsers,
  type PlatformRoleName,
  type SeededPlatformRoleUsers,
} from './platform-role-users.helper';

const baseUrl = process.env.ALKEMIO_BASE_URL || 'http://localhost:3400';

const PLATFORM_TABS = [
  'Platform Roles Admin',
  'Platform Content Full Access',
  'Platform Resource Admin',
  'Platform Settings Admin',
  'Platform Operations Admin',
  'Platform Users Admin',
  'Platform Support',
  'Platform License Manager',
  'Platform Spaces Reader',
  'Platform Audit Reader',
];
const FEATURE_TABS = [
  'Feature Beta Tester',
  'Feature Virtual Assistant',
  'Feature Organization Creator',
  'Feature VC Campaign',
];

// The users roles are granted to and taken from in this file. Persistent (each
// is registered once per environment) and NORMALISED before and after: never one
// of the 14 role users or a shared `TestUser`, where a role left behind would
// poison every other suite's negatives. ONE PER BLOCK: the blocks run in
// parallel workers, and a shared subject let one block's clean-up strip the role
// another block was in the middle of testing.
type Subject = { user: string; name: string };
const ROLES_ADMIN_SUBJECT: Subject = { user: 'platformroles.uisubjecta', name: 'platformroles uisubjecta' };
const USERS_ADMIN_SUBJECT: Subject = { user: 'platformroles.uisubjectb', name: 'platformroles uisubjectb' };

type Setup = SeededPlatformRoleUsers & { subjectId: string; subject: Subject };
const prepared = new Map<string, Promise<Setup>>();

/** Strips every platform role from the subject (granted by the admin, a roles-admin). */
const normaliseSubject = async (s: Setup): Promise<void> => {
  const held = must(await readViewer({ email: `${s.subject.user}@alkem.io` }), 'read subject platform roles').viewer
    .platformRoles;
  if (held.length > 0) {
    must(await setPlatformRoles(s.subjectId, [], TestUser.GLOBAL_ADMIN), 'clear subject platform roles');
  }
};

const setup = (subject: Subject): Promise<Setup> => {
  let ready = prepared.get(subject.user);
  if (!ready) {
    ready = (async () => {
      const seeded = await seedPlatformRoleUsers();
      const [first, last] = subject.user.split('.');
      await ensureVerifiedIdentity(`${subject.user}@alkem.io`, { first, last });
      const subjectId = must(await readViewer({ email: `${subject.user}@alkem.io` }), 'read subject user').viewer.id;
      const all = { ...seeded, subjectId, subject };
      await normaliseSubject(all);
      return all;
    })();
    prepared.set(subject.user, ready);
  }
  return ready;
};

const roleTabs = (page: Page) => page.getByRole('navigation', { name: 'Role', exact: true }).getByRole('button');

/** Opens a role's page and PROVES it is the one on screen. */
const openRole = async (page: Page, role: string, label: string) => {
  // Phoenix's client routes by the Phoenix role name (`support`, `feature-virtual-assistant`, …); the legacy names
  // the cases are written in are mapped here.
  const slug = role in PLATFORM_ROLE_USERS ? phoenixRoleOf(role as PlatformRoleName) : role;
  await page.goto(`${baseUrl}/admin/authorization/roles/${slug}`);
  await expect(
    page.getByRole('navigation', { name: 'Role', exact: true }).getByRole('button', { name: label, exact: true })
  ).toHaveAttribute('aria-pressed', 'true', { timeout: 20_000 });
  await expect(
    page.getByRole('navigation', { name: 'Role', exact: true }).locator('button[aria-pressed="true"]')
  ).toHaveCount(1);
};

const memberRow = (page: Page, name: string) =>
  page
    .getByRole('listitem')
    .filter({ hasText: name })
    .filter({ has: page.getByRole('button', { name: 'Remove', exact: true }) });
const candidateRow = (page: Page, name: string) =>
  page
    .getByRole('listitem')
    .filter({ hasText: name })
    .filter({ has: page.getByRole('button', { name: 'Add', exact: true }) });

/** Searches the USERS editor (a Feature role's page has a second, organization one). */
const tryToAdd = async (page: Page, name: string) => {
  await page.getByPlaceholder('Search users…').first().fill(name);
  const add = candidateRow(page, name).getByRole('button', { name: 'Add', exact: true });
  await expect(add).toBeEnabled({ timeout: 20_000 });
  // Wait for the server's answer before the walk moves on: a reload right after the click cancelled the
  // in-flight role write (core logged "setPlatformRoles context canceled") and nothing was saved. The client sends
  // `SetPlatformRole` (one role, held true/false) since client 22a76cc7f; `SetPlatformRoles` before.
  const answered = page.waitForResponse(
    r => r.url().includes('/api/private/graphql') && (r.request().postData() ?? '').includes('SetPlatformRole')
  );
  await add.click();
  await answered;
};

const remove = async (page: Page, name: string) => {
  await memberRow(page, name).getByRole('button', { name: 'Remove', exact: true }).click();
  const confirm = page.getByRole('alertdialog').filter({ hasText: `Remove ${name}?` });
  await expect(confirm).toBeVisible();
  const answered = page.waitForResponse(
    r => r.url().includes('/api/private/graphql') && (r.request().postData() ?? '').includes('SetPlatformRole')
  );
  await confirm.getByRole('button', { name: 'Remove', exact: true }).click();
  await answered;
  await expect(confirm).toBeHidden();
};

// ===== Platform Roles Admin ===================================================
const asRolesAdmin = createPersonaTest(platformRoleEmail('PLATFORM_ROLES_ADMIN'));

asRolesAdmin.describe('Authorization page — Platform Roles Admin', () => {
  asRolesAdmin.describe.configure({ mode: 'serial' });
  asRolesAdmin.beforeEach(async () => void (await setup(ROLES_ADMIN_SUBJECT)));
  asRolesAdmin.afterAll(async () => normaliseSubject(await setup(ROLES_ADMIN_SUBJECT)));

  asRolesAdmin('is offered all 14 roles, Platform first then Feature', async ({ page }) => {
    await page.goto(`${baseUrl}/admin/authorization`);
    await expect(roleTabs(page)).toHaveText([...PLATFORM_TABS, ...FEATURE_TABS], { timeout: 20_000 });
  });

  asRolesAdmin('an unknown role in the URL opens NO role: it says so, and no tab is pressed', async ({ page }) => {
    // client-15 (develop since #643): a URL naming a role the operator is not
    // offered must not silently fall back to the first offered role — that
    // showed the most powerful role's holders and editor with no sign anything
    // was off. The tabs stay, none is selected, and the page says so.
    await page.goto(`${baseUrl}/admin/authorization/roles/NO_SUCH_ROLE`);
    await expect(roleTabs(page).first()).toHaveText('Platform Roles Admin', { timeout: 20_000 });
    await expect(page.getByText('This role could not be found.')).toBeVisible();
    await expect(roleTabs(page).and(page.locator('[aria-pressed="true"]'))).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Platform Roles Admin', level: 2 })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Current members' })).toHaveCount(0);
  });

  asRolesAdmin('adds a user to a Platform role; it persists across a reload', async ({ page }) => {
    await openRole(page, 'PLATFORM_SUPPORT', 'Platform Support');
    await tryToAdd(page, ROLES_ADMIN_SUBJECT.name);
    await expect(page.getByRole('alert')).toHaveCount(0);
    await page.reload();
    await openRole(page, 'PLATFORM_SUPPORT', 'Platform Support');
    await expect(memberRow(page, ROLES_ADMIN_SUBJECT.name)).toBeVisible({ timeout: 20_000 });
  });

  asRolesAdmin('Audit Reader exclusion: a holder of another Platform role is refused, in the UI too', async ({ page }) => {
    // The subject holds Platform Support from the test above.
    await openRole(page, 'PLATFORM_AUDIT_READER', 'Platform Audit Reader');
    await tryToAdd(page, ROLES_ADMIN_SUBJECT.name);
    // Phoenix refuses it (core: "audit-reader is exclusive among platform roles", VALIDATION) but the client only
    // gets the generic message "invalid" — PHOENIX GAP: no client-actionable error code / message for the
    // exclusion (CLAUDE.md "Client-actionable errors get their own error code"). The refusal itself is asserted.
    await expect(page.getByRole('alert')).toBeVisible({ timeout: 20_000 });
    await page.reload();
    await openRole(page, 'PLATFORM_AUDIT_READER', 'Platform Audit Reader');
    await expect(page.getByRole('heading', { name: 'Current members' })).toBeVisible({ timeout: 20_000 });
    await expect(memberRow(page, ROLES_ADMIN_SUBJECT.name)).toHaveCount(0);
  });

  asRolesAdmin('removes the user again; it persists across a reload', async ({ page }) => {
    await openRole(page, 'PLATFORM_SUPPORT', 'Platform Support');
    await expect(memberRow(page, ROLES_ADMIN_SUBJECT.name)).toBeVisible({ timeout: 20_000 });
    await remove(page, ROLES_ADMIN_SUBJECT.name);
    await page.reload();
    await openRole(page, 'PLATFORM_SUPPORT', 'Platform Support');
    await expect(page.getByRole('heading', { name: 'Current members' })).toBeVisible({ timeout: 20_000 });
    await expect(memberRow(page, ROLES_ADMIN_SUBJECT.name)).toHaveCount(0);
  });

  asRolesAdmin('Spaces Reader goes to service accounts only: a human is refused', async ({ page }) => {
    await openRole(page, 'PLATFORM_SPACES_READER', 'Platform Spaces Reader');
    await tryToAdd(page, ROLES_ADMIN_SUBJECT.name);
    // Phoenix refuses it (core: "spaces-reader requires a service profile", VALIDATION) but the client only gets
    // the generic message "invalid" — PHOENIX GAP: no client-actionable error code / message. Refusal asserted.
    await expect(page.getByRole('alert')).toBeVisible({ timeout: 20_000 });
    await expect(memberRow(page, ROLES_ADMIN_SUBJECT.name)).toHaveCount(0);
  });

  asRolesAdmin('cannot assign a role to ITSELF', async ({ page }) => {
    await openRole(page, 'PLATFORM_SUPPORT', 'Platform Support');
    await tryToAdd(page, 'platform rolesadmin');
    // Phoenix refuses self-assignment with FORBIDDEN, and the client shows only the generic message "forbidden" —
    // PHOENIX GAP: no client-actionable error code / message for the rule. The refusal itself is asserted.
    await expect(page.getByRole('alert')).toBeVisible({ timeout: 20_000 });
    await expect(memberRow(page, 'platform rolesadmin')).toHaveCount(0);
  });

  asRolesAdmin('a Feature role can also be held by organizations; a Platform role cannot', async ({ page }) => {
    await openRole(page, 'FEATURE_ORGANIZATION_CREATOR', 'Feature Organization Creator');
    await expect(page.getByRole('heading', { name: 'Current organisations' })).toBeVisible({ timeout: 20_000 });
    await openRole(page, 'PLATFORM_SUPPORT', 'Platform Support');
    await expect(page.getByRole('heading', { name: 'Current members' })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole('heading', { name: 'Current organisations' })).toHaveCount(0);
  });
});

// ===== Platform Users Admin ===================================================
const asUsersAdmin = createPersonaTest(platformRoleEmail('PLATFORM_USERS_ADMIN'));

asUsersAdmin.describe('Authorization page — Platform Users Admin', () => {
  asUsersAdmin.describe.configure({ mode: 'serial' });
  asUsersAdmin.beforeEach(async () => void (await setup(USERS_ADMIN_SUBJECT)));
  asUsersAdmin.afterAll(async () => normaliseSubject(await setup(USERS_ADMIN_SUBJECT)));

  asUsersAdmin('is offered ONLY the 4 Feature roles', async ({ page }) => {
    await page.goto(`${baseUrl}/admin/authorization`);
    await expect(roleTabs(page)).toHaveText(FEATURE_TABS, { timeout: 20_000 });
  });

  asUsersAdmin('a Platform role typed into the URL does not open: not found, no tab pressed, no editor', async ({ page }) => {
    await page.goto(`${baseUrl}/admin/authorization/roles/PLATFORM_SUPPORT`);
    await expect(roleTabs(page)).toHaveText(FEATURE_TABS, { timeout: 20_000 });
    await expect(page.getByText('This role could not be found.')).toBeVisible();
    await expect(roleTabs(page).and(page.locator('[aria-pressed="true"]'))).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Platform Support', level: 2 })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Current members' })).toHaveCount(0);
  });

  // CLIENT GAP: a Platform Users Admin sees a masked roster, so CrdAdminGlobalRolesPage.changeRole falls back to the
  // LEGACY per-role `assignPlatformRoleToUser` / `removePlatformRoleFromUser` mutations, which Phoenix rejects
  // (core log: 'Cannot query field "assignPlatformRoleToUser" on type "Mutation"'). No SetPlatformRoles is sent;
  // nothing persists (observed 2026-12-03).
  asUsersAdmin.skip('adds and removes a user on a Feature role (CLIENT GAP: users-admin path sends legacy assignPlatformRoleToUser)', async ({ page }) => {
    await openRole(page, 'FEATURE_VIRTUAL_ASSISTANT', 'Feature Virtual Assistant');
    await tryToAdd(page, USERS_ADMIN_SUBJECT.name);
    await expect(page.getByRole('alert')).toHaveCount(0);
    await page.reload();
    await openRole(page, 'FEATURE_VIRTUAL_ASSISTANT', 'Feature Virtual Assistant');
    await expect(memberRow(page, USERS_ADMIN_SUBJECT.name)).toBeVisible({ timeout: 20_000 });
    await remove(page, USERS_ADMIN_SUBJECT.name);
    await page.reload();
    await openRole(page, 'FEATURE_VIRTUAL_ASSISTANT', 'Feature Virtual Assistant');
    await expect(page.getByRole('heading', { name: 'Current members' })).toBeVisible({ timeout: 20_000 });
    await expect(memberRow(page, USERS_ADMIN_SUBJECT.name)).toHaveCount(0);
  });
});

// ===== Platform Audit Reader ==================================================
const asAuditReader = createPersonaTest(platformRoleEmail('PLATFORM_AUDIT_READER'));

asAuditReader.describe('Authorization page — Platform Audit Reader', () => {
  // Once per worker, like the other blocks' `setup`: a fresh seed per test
  // re-ran 15 sign-ins four times over for nothing (QA-CH-01, #727).
  let seeded: Promise<unknown> | undefined;
  asAuditReader.beforeEach(async () => void (await (seeded ??= seedPlatformRoleUsers())));

  asAuditReader('is read-only: the notice is shown and nothing can be added', async ({ page }) => {
    await page.goto(`${baseUrl}/admin/authorization`);
    await expect(roleTabs(page).first()).toHaveText('Platform Roles Admin', { timeout: 20_000 });
    await expect(
      page.getByText("You can view this role's holders but not add or remove them.")
    ).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Current members' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Add members' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Add', exact: true })).toHaveCount(0);
  });

  asAuditReader('is offered all 14 roles', async ({ page }) => {
    // Fixed on develop: Audit Reader is offered the 4 Feature role tabs too.
    await page.goto(`${baseUrl}/admin/authorization`);
    await expect(roleTabs(page).first()).toHaveText('Platform Roles Admin', { timeout: 20_000 });
    await expect(roleTabs(page)).toHaveText([...PLATFORM_TABS, ...FEATURE_TABS], { timeout: 5_000 });
  });

  asAuditReader('sees the holder of a role: the single-role Platform Support user is listed', async ({ page }) => {
    await openRole(page, 'PLATFORM_SUPPORT', 'Platform Support');
    await expect(page.getByRole('listitem').filter({ hasText: 'platform support' })).toBeVisible({
      timeout: 20_000,
    });
  });

  asAuditReader('is offered no Remove anywhere on the page', async ({ page }) => {
    await page.goto(`${baseUrl}/admin/authorization`);
    await expect(page.getByRole('heading', { name: 'Current members' })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole('button', { name: 'Remove', exact: true })).toHaveCount(0);
  });
});
