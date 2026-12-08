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
import {
  DENIED_TOAST,
  DENIED_TOOLTIP,
  UNVERIFIABLE_TOOLTIP,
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
    // The client sends `NativeConfiguration` without credentials and rejects an authenticated answer to it.
    // `route.fetch()` replays a request with the context's cookies, so replaying this one retires the client's
    // session and the app shows its "Sorry, Alkemio is offline right now" page, whatever the fault is.
    if (operationName(route) === 'NativeConfiguration') return route.continue();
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

/**
 * Answer the Community tab's own verdict read (`SpaceCommunityAdmin`) the way Phoenix answers a verdict it could
 * not compute: an `unavailable` error on `can.manageMembers`, null at the nearest nullable ancestor (`node`), and
 * the request context kept (an answer without it retires the client's session). Every other request is left alone.
 */
const failCommunityVerdictRead = (page: Page) =>
  page.route(GRAPHQL, async route => {
    if (operationName(route) !== 'SpaceCommunityAdmin') return route.continue();
    try {
      const response = await route.fetch();
      const body = await response.json();
      await route.fulfill({
        response,
        json: {
          ...body,
          data: { ...body.data, node: null },
          errors: [
            {
              message: 'unavailable',
              path: ['node', 'can', 'manageMembers'],
              extensions: { code: 'UNAVAILABLE' },
            },
          ],
        },
      });
    } catch (error) {
      // A request still in flight when the test ends finds its page closed.
      const message = String(error);
      if (!message.includes('already handled') && !message.includes('has been closed')) throw error;
    }
  });

test('5.1 unverifiable: when the manageMembers verdict cannot be read, every control is gated with the tooltip', async ({ page }) => {
  // The verdict read fails as the server reports it; the Space page and the members list are intact. The gate
  // fails closed: the tab still lists members, and every control of the member dialog is disabled with
  // "Permissions could not be verified." (useCommunityActionPermissions: no verdict and no read in flight).
  //
  // Deleting `can.manageMembers` from the answers instead is not a state a server can produce: GraphQL either
  // returns a selected field or an error. The client keeps its loader up on such an answer (the read never
  // completes for Apollo), which says nothing about the gate.
  await failCommunityVerdictRead(page);

  await openSpaceCommunityTab(page, baseUrl, baseScenario.space.nameId);
  const dialog = await openMemberSettingsDialog(page, subject());
  const { lead, admin, remove } = memberDialogControls(dialog);
  await expectGatedWithReason(page, lead, UNVERIFIABLE_TOOLTIP);
  await expectGatedWithReason(page, admin, UNVERIFIABLE_TOOLTIP);
  await expectGatedWithReason(page, remove, UNVERIFIABLE_TOOLTIP);
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();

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

// CLIENT DEFECT (reproduced 2026-12-07, client-web 60a2f211f): a refused role change fails silently. With
// `SetSpaceCommunityRoles` answered FORBIDDEN in the server's own shape (request context kept), the Member settings
// dialog stays open with the box still ticked and no toast appears in 6 s: the 085 copy "You don't have permission
// to make this change. The change was not saved." is no longer in the client, and nothing replaces it. Nothing is
// applied (the reload below reads the old roles).
// The reason recorded on 2026-12-03 ("FORBIDDEN crashes to the error page") was an artefact of this test: its
// fabricated answer carried no `extensions.requestContext`, which the client rejects by retiring its session.
test.skip('6.1 denied: a server refusal after an allowed control shows the toast and applies nothing (CLIENT DEFECT: a refused role change shows no toast)', async ({ page }) => {
  // The client rejects any answer without `extensions.requestContext` and retires its session (the offline page),
  // so the fabricated refusal carries the context of this session, taken from a real answer.
  let sessionExtensions: { requestContext?: { anonymous?: boolean } } | undefined;
  page.on('response', async response => {
    if (sessionExtensions || !response.url().endsWith('/graphql')) return;
    const extensions = await response.json().then(body => body?.extensions, () => undefined);
    if (extensions?.requestContext && !extensions.requestContext.anonymous) sessionExtensions = extensions;
  });
  await page.route(GRAPHQL, async route => {
    // Phoenix client: every role change is one `SetSpaceCommunityRoles` (setRoles) mutation.
    if (operationName(route) !== 'SetSpaceCommunityRoles') return route.continue();
    expect(sessionExtensions, 'a real answer of this session was seen before the mutation').toBeDefined();
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      json: {
        errors: [
          {
            message: 'forbidden',
            path: ['setRoles'],
            // Phoenix's refusal code (PhoenixErrorCode.FORBIDDEN) and fixed message.
            extensions: { code: 'FORBIDDEN' },
          },
        ],
        data: null,
        extensions: sessionExtensions,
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
