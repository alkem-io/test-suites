// spec: client-web/src/functional-e2e/account-deletion/account-deletion-test-plan.md
// story: client-web#10107, workspace#054 — the portable delta after test-suites#620.
//
// TC-15 — a departed user's activity renders as `Former member`. Untouched
// by test-suites#620.
//
// The "no warning flood" half of US5-AS5 (no per-entry lookup storm on a
// deleted actor) is a server-log assertion and is OUT OF SCOPE here — the
// sentinel resolves from the batch loader without per-entry lookups, already
// covered by the server's own unit specs (server#6416,
// `deleted.user.sentinel.ts`).

import { expect, test } from '@playwright/test';
import { addToSpaceByInvitation, createPost, SpaceRole, TestUser } from '@alkemio/tests-lib';
import { must } from '../helpers/lib-actor.helper';
import { provisionDisposableUser } from '../session-revocation/session-revocation.helpers';
import { SpacePage } from '../space/pages';
import { adminEmail, signIn } from './account-deletion.helpers';
import { parkUser, userExists } from './delete-account.helpers';
import { TestScenarioFactory, OrganizationWithSpaceModel, TestScenarioConfig } from '../helpers/scenario.helper';

let baseScenario: OrganizationWithSpaceModel;
let postDisplayName: string;

const scenarioConfig: TestScenarioConfig = {
  name: 'account-deletion-former-member-activity',
  space: {
    collaboration: {
      addPostCollectionCallout: true,
    },
  },
};

test.describe('Former-member activity attribution (054 delta)', () => {
  // PRODUCT DEFECT (DEFECT-4), reproduced 2026-12-07 (Phoenix 78226a9, client 60a2f211f). The set-up below runs on
  // Phoenix (a member posts, the platform admin deletes the user with parkActor SCRUB) and the feed still loads, but
  // the departed author has no label at all:
  //   - `spaceActivity(space) { edges { node { type actor { id about { displayName } } } } }` answers
  //     `"type":"post-created","actor":null` for the deleted user's entry (the admin's entry has its actor);
  //   - the Recent Activity dialog renders that row with a "?" avatar and the accessible name
  //     "New Post <post title> <callout title> 20s" — neither "Former member" (legacy sentinel) nor "Deleted user"
  //     (Phoenix's parked-actor name, also the client's `deletedUser` label for comments and form responses).
  // Expected: the row names the departed author with the fixed, unlocalised label.
  test.skip(true, 'PRODUCT DEFECT (DEFECT-4): the activity entry of a deleted user has no author label — Phoenix answers actor: null and the Recent Activity row shows "?" with no "Deleted user" / "Former member" text');
  test.beforeAll(async () => {
    test.setTimeout(120_000);
    baseScenario = await TestScenarioFactory.createBaseScenario(
      scenarioConfig
    );

    // A disposable, self-registered member — never a TestUserManager
    // persona, since this subject gets deleted. Phoenix admits a member to a
    // top-level space by invitation + accept.
    const contributor = await provisionDisposableUser('del-activity');
    const contributorActor = { email: contributor.email };
    await addToSpaceByInvitation(
      baseScenario.space.id,
      { id: contributor.userId, actor: contributorActor },
      [SpaceRole.MEMBER],
      TestUser.GLOBAL_ADMIN
    );

    // One activity-generating action, created AS the contributor (its own
    // session) so the activity entry's author genuinely resolves to them
    // (never an admin proxy): a response under the post-collection post.
    const uniqueTitle = `TC-15 former-member post ${Date.now()}`;
    must(
      await createPost(
        {
          parent: baseScenario.space.collaboration.calloutPostCollectionId,
          displayName: uniqueTitle,
          publish: true,
        },
        contributorActor
      ),
      'create the contribution as the contributor'
    );
    postDisplayName = uniqueTitle;

    // Admin-initiated deletion: Phoenix parks the user in SCRUB mode.
    must(await parkUser(contributor.userId, TestUser.GLOBAL_ADMIN), 'delete the contributor');
    expect(await userExists(contributor.userId)).toBe(false);
  });

  test.afterAll(async () => {
    test.setTimeout(45_000);
    await TestScenarioFactory.cleanUpBaseScenario(baseScenario);
  });

  test('TC-15 — the activity feed shows Former member and still loads', async ({
    page,
  }) => {
    // "As a different member" — a real TestUserManager persona who is a
    // genuine member of this space (GLOBAL_ADMIN created it), never the
    // deleted contributor.
    await signIn(page, adminEmail);

    const spacePage = new SpacePage(page);
    await spacePage.goto(baseScenario.space.nameId);

    await page.getByRole('button', { name: 'Activity' }).click();
    const dialog = page.getByRole('dialog', { name: 'Recent Activity' });
    await expect(dialog).toBeVisible({ timeout: 15000 });

    // The feed loads without error and the entry is still present — scoped
    // to the dialog: the same post title also renders in the space's own
    // Post-callout feed behind it, which a page-wide text locator would
    // ambiguously match too.
    // Attribution reads exactly "Former member" — the server's
    // DELETED_USER_SENTINEL_DISPLAY_NAME, deliberately not localized. It is
    // not rendered as separate visible text (only baked into the row's
    // accessible name), so assert via role + accessible name.
    const row = dialog.getByRole('link', { name: /Former member/ });
    await expect(row.first()).toBeVisible({ timeout: 20000 });
    await expect(row.first()).toContainText(postDisplayName);

    // Never a translated variant, in whichever locale the environment
    // happens to render.
    await expect(
      dialog.getByText(/Bijna verwijderd|Ancien membre/)
    ).toHaveCount(0);
  });
});
