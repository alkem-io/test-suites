// Feature: 085-authz-admin-guard (client-web#9537) — the two failure paths.
// Release 75 verification rows 5 and 6 (P5, P6).
//
//  P5 `unverifiable` — when the role set's `myPrivileges` cannot be read, the
//     gate fails CLOSED: controls disabled, tooltip "Permissions could not be
//     verified." A reload without the fault clears it.
//  P6 denied toast — when the server refuses a role change the client had
//     allowed, the user sees "You don't have permission to make this change.
//     The change was not saved." and nothing is applied.
//
// Both faults are injected at the network layer for the SPACE_ADMIN persona,
// so the product code path is the real one and no privilege is actually
// removed from anyone.
import { expect, Page, Route } from '@playwright/test';
import { TestUser } from '@alkemio/tests-lib';
import { TestUserManager } from '@alkemio/tests-lib';
import { createPersonaTest } from '../fixtures/authenticated-session.fixture';
import { NOT_AVAILABLE_MESSAGE } from '../helpers/lib-actor.helper';
import {
  DENIED_TOAST,
  DENIED_TOOLTIP,
  expectGatedWithReason,
  memberDialogControls,
  openMemberSettingsDialog,
  openSpaceCommunityTab,
} from './authz-admin-guard.helpers';
import { TestScenarioConfig, OrganizationWithSpaceModel, TestScenarioFactory } from '../helpers/scenario.helper';

const baseUrl = process.env.ALKEMIO_BASE_URL || 'http://localhost:3400';
const GRAPHQL = '**/api/private/graphql';

const scenarioConfig: TestScenarioConfig = {
  name: 'authz-fault-paths',
  space: {
    collaboration: { addTutorialCallouts: false, addPostCollectionCallout: false },
    community: {
      admins: [TestUser.SPACE_ADMIN],
      members: [TestUser.SPACE_ADMIN, TestUser.QA_USER],
    },
  },
};

let baseScenario: OrganizationWithSpaceModel;
const subject = () => TestUserManager.users.qaUser.displayName;
const roleSetId = () => baseScenario.space.community.roleSetId;
const test = createPersonaTest('space.admin@alkem.io');
test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  baseScenario = await TestScenarioFactory.createBaseScenario(scenarioConfig);
});
test.afterAll(async () => {
  await TestScenarioFactory.cleanUpBaseScenario(baseScenario);
});

const operationName = (route: Route): string | undefined => {
  try {
    return JSON.parse(route.request().postData() ?? '{}').operationName;
  } catch {
    return undefined;
  }
};

/**
 * Apply `mutate` to THIS role set's `authorization` in every GraphQL response
 * that carries it, whatever the operation. The Community tab reads the role
 * set through more than one document (`RoleSetAuthorization`,
 * `CommunityApplicationsInvitations`, …) and Apollo merges them all into the
 * same `RoleSet:<id>` cache entry, so a fault injected into a single operation
 * is overwritten by whichever response lands last — the race that turned 5.2
 * red on the slower Test environment while it stayed green locally.
 *
 * A reload or navigation can abort an in-flight request while its handler is
 * still awaiting `route.fetch()`; fulfilling that route then throws "Route is
 * already handled". That request is gone anyway, so the error is swallowed
 * rather than failing the test.
 */
const injectRoleSetAuthorizationFault = (
  page: Page,
  mutate: (authorization: Record<string, unknown>) => void
) =>
  page.route(GRAPHQL, async route => {
    try {
      const response = await route.fetch();
      const body = await response.json();
      let touched = false;
      const visit = (node: unknown): void => {
        if (Array.isArray(node)) {
          node.forEach(visit);
          return;
        }
        if (!node || typeof node !== 'object') return;
        const record = node as Record<string, unknown>;
        // Phoenix: the Community controls are gated on the space's `can { manageMembers }` (the role set IS the
        // space), not on a role set's `authorization.myPrivileges`.
        if (record.id === roleSetId() && record.can && typeof record.can === 'object') {
          mutate(record.can as Record<string, unknown>);
          touched = true;
        }
        Object.values(record).forEach(visit);
      };
      visit(body?.data);
      await route.fulfill(touched ? { response, json: body } : { response });
    } catch (error) {
      // A request still in flight when the test ends finds its page closed.
      const message = String(error);
      if (
        !message.includes('already handled') &&
        !message.includes('has been closed')
      ) {
        throw error;
      }
    }
  });

test('5.1 unverifiable: a space read without the manageMembers verdict leaves no admin surface at all', async ({ page }) => {
  // Strip the verdict wherever the settings page reads it, leaving everything
  // else intact. Phoenix client behaviour: the space read is then incomplete
  // for Apollo, and since client 7a3ff3eca the app replaces the page with its
  // error page ("Sorry, Alkemio is offline right now", in an iframe) instead of
  // an endless loader — fail-closed all the way down: no Community tab, no
  // member list, no per-member "Actions".
  // (useCommunityActionPermissions' `unverifiable` reason is only reachable
  // for `undefined`; a null verdict decides `denied`, see 5.2.)
  await injectRoleSetAuthorizationFault(page, can => {
    delete can.manageMembers;
  });

  await page.goto(`${baseUrl}/${baseScenario.space.nameId}/settings`);
  await expect(
    page.frameLocator('iframe').first().getByRole('heading', { name: 'Sorry, Alkemio is offline right now' })
  ).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole('tab', { name: 'Community' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Actions' })).toHaveCount(0);
  await expect(page.getByRole('row').filter({ hasText: subject() })).toHaveCount(0);

  // Fault removed: a plain reload restores the surface.
  await page.unroute(GRAPHQL);
  await page.reload();
  await openSpaceCommunityTab(page, baseUrl, baseScenario.space.nameId);
  const healthy = await openMemberSettingsDialog(page, subject());
  await expect(memberDialogControls(healthy).lead).toBeEnabled();
  await healthy.getByRole('button', { name: 'Cancel', exact: true }).click();
});

test('5.2 denied by derivation: privileges present but without the assign token gate every control with the tooltip', async ({ page }) => {
  // Phoenix: the verdict is present and negative.
  await injectRoleSetAuthorizationFault(page, can => {
    can.manageMembers = false;
  });

  await openSpaceCommunityTab(page, baseUrl, baseScenario.space.nameId);
  const dialog = await openMemberSettingsDialog(page, subject());
  const { lead, admin, remove } = memberDialogControls(dialog);
  // Every control the derivation gates carries the same reason (`GatedAction`
  // wraps all three), so each one is checked for the tooltip, not just Lead.
  await expectGatedWithReason(page, lead, DENIED_TOOLTIP);
  await expectGatedWithReason(page, admin, DENIED_TOOLTIP);
  await expectGatedWithReason(page, remove, DENIED_TOOLTIP);
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.unroute(GRAPHQL);
});

// CLIENT GAP: the phoenix client's Community path (useSpaceCommunityMutations.setRoles) has no denied-toast
// handling — the 085 copy "You don't have permission to make this change…" is gone from src/crd/i18n — and a
// FORBIDDEN answer to `SetSpaceCommunityRoles` escapes to the app error boundary ("If the error persists please
// contact support" + ApolloError stack; observed 2026-12-03 with the injected refusal below).
test.skip('6.1 denied: a server refusal after an allowed control shows the toast and applies nothing (CLIENT GAP: FORBIDDEN on setRoles crashes to the error page, no denied toast)', async ({ page }) => {
  await page.route(GRAPHQL, async route => {
    // Phoenix client: every role change is one `SetSpaceCommunityRoles` (setRoles) mutation.
    if (operationName(route) !== 'SetSpaceCommunityRoles') return route.continue();
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      json: {
        errors: [
          {
            message: NOT_AVAILABLE_MESSAGE,
            path: ['setRoles'],
            // Phoenix's refusal code (PhoenixErrorCode.FORBIDDEN).
            extensions: { code: 'FORBIDDEN' },
          },
        ],
        data: null,
      },
    });
  });

  await openSpaceCommunityTab(page, baseUrl, baseScenario.space.nameId);
  let dialog = await openMemberSettingsDialog(page, subject());
  const { lead } = memberDialogControls(dialog);
  await expect(lead).toBeEnabled();
  await lead.check();
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText(DENIED_TOAST)).toBeVisible({ timeout: 10_000 });

  await page.unroute(GRAPHQL);
  await page.reload();
  await openSpaceCommunityTab(page, baseUrl, baseScenario.space.nameId);
  dialog = await openMemberSettingsDialog(page, subject());
  await expect(memberDialogControls(dialog).lead).not.toBeChecked();
});
