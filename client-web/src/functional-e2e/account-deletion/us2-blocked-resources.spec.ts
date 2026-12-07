// plan: client-web/src/functional-e2e/account-deletion/account-deletion-test-plan.md
// (US2 — blocked by resources I still own; TC-10 / TC-13 / D-5)
//
// A fresh self-registered identity has no Space entitlement, so the "owns a
// Space" blocker is seeded by the platform admin in two steps: grant the
// feature-beta-tester platform role (its account plan carries the Space
// entitlement), then `createSpace` on the subject's own account — which is
// also how the 26 Spaces of AS3 are seeded without 26 users.
//
// Phoenix (2026-12-07): the pre-check is the native `deletePreflight`; the raw
// bypass is `parkActor(id, mode: SCRUB)` as the subject, refused with CONFLICT
// (Phoenix has no dedicated ACCOUNT_DELETION_BLOCKED code). AS4 stays skipped
// (PHOENIX GAP: no space deletion) and AS5 with it (CLIENT GAP: the confirm
// still sends the legacy `deleteUser`).
//
// One subject carries AS1 → AS2 → AS4 → AS5 on one signed-in page, in that
// order (AS4 removes the blocker AS1/AS2 assert, AS5 adds one mid-flow — the
// TOCTOU race): serial. A second subject carries AS3 (the 25-item cap).
//
// W2 Tier 0 item 3: "nothing was deleted" is read back over GraphQL
// (`lookup.user` as the platform admin, and the subject's own pre-flight
// `me.accountDeletion.canDelete`), not from the audit table; the walk starts
// on the Account tab's Danger Zone, where the card lives since
// client-web#10437. Everything here runs on the shared test cluster.

import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import {
  assignPlan,
  createSpace,
  errorCode,
  HARNESS_ACCOUNT_PLAN,
  PhoenixErrorCode,
  PlanScope,
  PlatformRole,
  readDeletePreflight,
  readPlans,
  setPlatformRoles,
  TestUser,
  UniqueIDGenerator,
} from '@alkemio/tests-lib';
import { must, sessionActor } from '../helpers/lib-actor.helper';
import {
  confirmDeleteButton,
  deleteAccountTriggerButton,
  deleteSubjectIfPresent,
  DisposableSubject,
  loginAsSubject,
  openDeleteAccountSection,
  parkUser,
  provisionSubject,
  runTeardown,
  typedNameField,
  userExists,
} from './delete-account.helpers';

const RUN = UniqueIDGenerator.getID();
const BLOCKER_NAME = `Blocker Space ${RUN}`;
const RACE_NAME = `TOCTOU Race Space ${RUN}`;
const SPACE_COUNT = 26; // one more than the server's 25-item cap

const blockedDialog = (page: Page) =>
  page.getByRole('dialog', { name: "You can't delete your account yet" });

// --- admin set-up -----------------------------------------------------------

const grantSpaceEntitlement = async (actorID: string): Promise<void> => {
  must(
    await setPlatformRoles(actorID, [PlatformRole.FEATURE_BETA_TESTER], TestUser.GLOBAL_ADMIN),
    `grant feature-beta-tester to ${actorID}`
  );
};

/**
 * Room for AS3's 26 Spaces: the beta-tester plan stops at three, so the cap subject's account gets the harness
 * account plan (seeded by the global set-up), assigned through the API as the platform admin (license manager).
 */
const grantHarnessPlan = async (accountID: string): Promise<void> => {
  const plan = must(await readPlans(TestUser.GLOBAL_ADMIN, PlanScope.Account), 'read account plans').plans.find(
    candidate => candidate.name === HARNESS_ACCOUNT_PLAN
  );
  if (!plan) throw new Error(`grantHarnessPlan: no ${HARNESS_ACCOUNT_PLAN} plan on this stack`);
  must(await assignPlan({ plan: plan.id, target: accountID }, TestUser.GLOBAL_ADMIN), `assign the harness plan to ${accountID}`);
};

const createSpaceOn = async (
  accountID: string,
  nameID: string,
  displayName: string
): Promise<string> =>
  must(
    await createSpace({ account: accountID, handle: nameID, displayName }, TestUser.GLOBAL_ADMIN),
    `create space '${displayName}'`
  ).createSpace.node.id;

/** The subject's own server pre-flight, over its browser session. */
const canDeleteNow = async (page: Page, userId: string): Promise<boolean> =>
  must(await readDeletePreflight(userId, await sessionActor(page)), 'read deletePreflight').deletePreflight.allowed;

// --- file-level state and teardown ------------------------------------------

let blockedSubject: DisposableSubject | undefined;
let capSubject: DisposableSubject | undefined;
let blockedContext: BrowserContext | undefined;
let capContext: BrowserContext | undefined;

// File level, so it also runs when a failure retires the worker mid-file.
// PHOENIX GAP: Spaces cannot be deleted, and a user that still hosts one
// cannot be deleted either (CONFLICT), so the seeded Spaces and their two
// subjects stay behind under run-unique names (`deleteSubjectIfPresent`
// reports it).
test.afterAll(async () => {
  test.setTimeout(180_000);
  await runTeardown([
    ['close blocked context', async () => blockedContext?.close()],
    ['close cap context', async () => capContext?.close()],
    [
      'delete blocked subject',
      () => deleteSubjectIfPresent(blockedSubject?.userId),
    ],
    ['delete cap subject', () => deleteSubjectIfPresent(capSubject?.userId)],
  ]);
});

test.describe(
  'Blocked by resources I still own',
  { tag: '@forge-acceptance' },
  () => {
    test.describe.configure({ mode: 'serial' });

    let blockedPage: Page;
    let blockerSpaceId: string;

    test.beforeAll(async ({ browser }) => {
      test.setTimeout(180_000);
      blockedSubject = await provisionSubject('us2blk');
      await grantSpaceEntitlement(blockedSubject.userId);
      blockerSpaceId = await createSpaceOn(
        blockedSubject.accountId,
        `us2-blocker-${RUN}`.toLowerCase(),
        BLOCKER_NAME
      );

      blockedContext = await browser.newContext();
      blockedPage = await blockedContext.newPage();
      await loginAsSubject(blockedPage, blockedSubject.email);
      await openDeleteAccountSection(blockedPage);
    });

    test('US2-AS1: the blocked dialog names the space that blocks deletion; the server refuses even a raw bypass', async () => {
      await deleteAccountTriggerButton(blockedPage).click();

      const dialog = blockedDialog(blockedPage);
      await expect(dialog).toBeVisible();
      await expect(
        dialog.getByText(BLOCKER_NAME, { exact: true })
      ).toBeVisible();
      await expect(dialog.getByText('Space: 1', { exact: true })).toBeVisible();

      // The same session, no UI: the server's refusal is authoritative
      // whatever the client pre-check showed. On Phoenix the deletion is
      // `parkActor(SCRUB)` and a blocked one is refused with CONFLICT (there
      // is no dedicated ACCOUNT_DELETION_BLOCKED code).
      const bypass = await parkUser(
        blockedSubject!.userId,
        await sessionActor(blockedPage)
      );
      expect(bypass.data).toBeUndefined();
      expect(errorCode(bypass)).toBe(PhoenixErrorCode.CONFLICT);
      expect(await userExists(blockedSubject!.userId)).toBe(true);
      expect(await canDeleteNow(blockedPage, blockedSubject!.userId)).toBe(false);
    });

    test('US2-AS2: the primary action links to the account resources; support is offered beside it', async () => {
      const dialog = blockedDialog(blockedPage);
      await expect(dialog).toBeVisible();

      await expect(
        dialog.getByRole('link', { name: 'Contact support', exact: true })
      ).toHaveAttribute('href', 'mailto:support@alkem.io');

      const resolveLink = dialog.getByRole('link', {
        name: 'Manage my account resources',
        exact: true,
      });
      // The resources live on the same Account tab the card sits on, so the
      // URL alone proves nothing: check the target, follow it, and find the
      // blocker in the resources list once the dialog is gone.
      await expect(resolveLink).toHaveAttribute('href', /\/settings\/account$/);
      await resolveLink.click();
      await expect(dialog).toBeHidden();
      await expect(
        blockedPage.getByRole('main').getByText(BLOCKER_NAME, { exact: true })
      ).toBeVisible();
    });

    test('US2-AS4: once the blocking space is deleted, deletion proceeds to the confirm step', async () => {
      // Evidence (2026-12-07, Phoenix 78226a9): no `deleteSpace` (or any space
      // deletion) in internal/adapter/graphql/schema/*.graphql; the client's
      // own `V2DeleteHostedSpace` document says "not available yet until the
      // server serves it". The blocker `blockerSpaceId` cannot be removed.
      test.skip(true, 'PHOENIX GAP: no space deletion (no deleteSpace in the Phoenix schema), so the blocking Space cannot be removed');
      expect(blockerSpaceId).toBeTruthy();
      expect(await canDeleteNow(blockedPage, blockedSubject!.userId)).toBe(true);

      await openDeleteAccountSection(blockedPage);
      await deleteAccountTriggerButton(blockedPage).click();

      // The client ran a fresh pre-flight and found nothing blocking.
      await expect(typedNameField(blockedPage)).toBeVisible();
      await expect(blockedDialog(blockedPage)).toHaveCount(0);
    });

    test('US2-AS5: a space created after the pre-check refuses the confirm with the fresh authoritative state', async () => {
      // Two blockers: the walk continues from US2-AS4's confirm step (PHOENIX
      // GAP: no space deletion), and the confirm itself sends the legacy
      // `deleteUser`, which Phoenix rejects with VALIDATION before any blocker
      // is looked at (see US1-AS3), so the dialog cannot re-render as blocked.
      test.skip(true, 'CLIENT GAP: the own-account confirm sends the legacy `deleteUser` mutation (rejected by Phoenix with VALIDATION), so a blocker that appears after the pre-check is never reported; also follows US2-AS4 (PHOENIX GAP: no space deletion)');
      await typedNameField(blockedPage).fill(blockedSubject!.displayName);
      const confirmButton = confirmDeleteButton(blockedPage);
      await expect(confirmButton).toBeEnabled();

      // The "other tab": a blocker appears after the pre-check, before confirm.
      await createSpaceOn(
        blockedSubject!.accountId,
        `us2-toctou-${RUN}`.toLowerCase(),
        RACE_NAME
      );

      await confirmButton.click();

      // Never a silent success: the dialog re-renders as blocked, naming the
      // new space, from a fresh pre-flight…
      const dialog = blockedDialog(blockedPage);
      await expect(dialog).toBeVisible();
      await expect(dialog.getByText(RACE_NAME, { exact: true })).toBeVisible();
      // …and nothing was deleted.
      expect(await userExists(blockedSubject!.userId)).toBe(true);
    });
  }
);

test.describe(
  'Capped blocker list with an accurate total and an explicit truncation indicator',
  { tag: '@forge-acceptance' },
  () => {
    test.beforeAll(async () => {
      // 26 sequential admin creates on one account.
      test.setTimeout(300_000);
      capSubject = await provisionSubject('us2cap');
      await grantHarnessPlan(capSubject.accountId);
      for (let i = 0; i < SPACE_COUNT; i++) {
        await createSpaceOn(
          capSubject.accountId,
          `us2-cap-${i}-${RUN}`.toLowerCase(),
          `Cap Space ${i} ${RUN}`
        );
      }
    });

    test('US2-AS3: the blocked dialog shows the 25-item cap, an accurate total, and a truncation indicator', async ({
      browser,
    }) => {
      capContext = await browser.newContext();
      const page = await capContext.newPage();
      await loginAsSubject(page, capSubject!.email);
      await openDeleteAccountSection(page);
      await deleteAccountTriggerButton(page).click();

      const dialog = blockedDialog(page);
      await expect(dialog).toBeVisible();
      await expect(
        dialog.getByText(`Space: ${SPACE_COUNT}`, { exact: true })
      ).toBeVisible();
      await expect(
        dialog.getByText(`Showing the first 25 of ${SPACE_COUNT} items.`, {
          exact: true,
        })
      ).toBeVisible();
      await expect(dialog.getByRole('listitem')).toHaveCount(25);
    });
  }
);
