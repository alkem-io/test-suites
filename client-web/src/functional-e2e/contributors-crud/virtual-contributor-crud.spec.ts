// spec: client-web/src/functional-e2e/contributors-crud/contributors-crud-test-plan.md
// Story: alkem-io/alkemio#1699 (QA P1: Contributors - CRUD Full), section "Virtual Contributor".
//
// Since alkem-io/client-web#10398 (shipped) VCs are paused: nobody can
// create one, add one to a Space or mention one, while existing VCs stay
// visible and editable. So the VCs here are seeded over the API, the cases
// for the paused steps pin the pause itself (they go red the day VCs come
// back, which is the signal to restore the story's original flow), and every
// other case drives the UI that still exists. Writes are proven by the
// reloaded page AND the API.
//
// Phoenix port (78226a9, client 60a2f211f, probed 2026-12-07):
// - `createAgent` creates a VC on an account that has VC slots. The legacy
//   walks hosted their VCs on the scenario organisation; the Phoenix scenario
//   has no organisation and an organisation's own pages are the error page
//   (DEFECT-1), so the host here is a run-owned user whose account gets the
//   ACCOUNT_LICENSE_PLUS plan (3 VC slots) through `assignPlan`. The Account
//   tab walked in 3.1 is therefore the user's (`/user/<handle>/settings/account`),
//   not the organisation's.
// - A VC of another account joins a Space by invitation: a Space admin
//   invites the VC, its host accepts (a direct `setRoles` by the Space admin
//   is FORBIDDEN).
// - Still blocked, each with its evidence at the skip: the knowledge-base
//   page offers no Add (3.2, 3.3: DEFECT-15), a VC's pages are refused to
//   everyone but its host and platform admins (3.6, 3.8: DEFECT-14), the
//   "Hide knowledge-base content" switch is not wired (3.7b), and a VC cannot
//   be deleted (3.9).

import { test, expect, type Locator, type Page } from '@playwright/test';
import {
  addToSpaceByInvitation,
  assignPlan,
  PlanScope,
  readPlans,
  SpaceRole,
  TestUser,
  TestUserManager,
} from '@alkemio/tests-lib';
import {
  createVirtualContributorOrFail,
  readVirtualContributor,
  SearchVisibility,
  updateVirtualContributorDiscovery,
  type CreatedVirtualContributor,
} from '@alkemio/tests-lib/domain/crud';
import { must } from '../helpers/lib-actor.helper';
import {
  openPersonaPage,
  type PersonaPage,
} from '../helpers/space-access.helper';
import {
  SpacePrivacyMode,
  TestScenarioFactory,
  type OrganizationWithSpaceModel,
} from '../helpers/scenario.helper';
import {
  baseUrl,
  deleteDisposableUser,
  disposableAccountId,
  disposableActor,
  expectSettingsTabs,
  registerDisposableUser,
  runCleanup,
  runId,
  teardownScenario,
  userSettingsUrl,
  vcPausedNotice,
  type DisposableUser,
} from './contributors-crud.helpers';

const RUN = runId();

/** The account plan the legacy factory gave a scenario organisation: 3 Spaces, 3 VCs, 3 packs, 1 hub. */
const HOST_PLAN = 'ACCOUNT_LICENSE_PLUS';

type SeededVc = CreatedVirtualContributor & { name: string };

let scenario: OrganizationWithSpaceModel | undefined;
let host: DisposableUser | undefined;
let hostPage: PersonaPage | undefined;
let member: PersonaPage | undefined;
/** Additive cases only (listing, Space membership, mention). */
let vcMain: SeededVc | undefined;
/** 3.7 hides it. */
let vcHidden: SeededVc | undefined;

/** A VC with its own knowledge base on the host's account, visible to everyone. */
const seedVc = async (label: string): Promise<SeededVc> => {
  const name = `Crud VC ${label} ${RUN}`;
  const vc = await createVirtualContributorOrFail(
    disposableAccountId(host!),
    { displayName: name, description: `About ${name}` },
    disposableActor(host!),
    `crud-vc-${label}-${RUN}`.toLowerCase()
  );
  must(
    await updateVirtualContributorDiscovery(
      vc.id,
      { searchVisibility: SearchVisibility.PUBLIC },
      disposableActor(host!)
    ),
    `make ${name} public`
  );
  return { ...vc, name };
};

test.beforeAll(async ({ browser }) => {
  test.setTimeout(180_000);
  scenario = await TestScenarioFactory.createBaseScenario({
    name: `vc-crud-${RUN}`,
    space: {
      collaboration: { addPostCallout: true, addTutorialCallouts: false },
      community: {
        admins: [TestUser.SPACE_ADMIN],
        members: [TestUser.SPACE_MEMBER],
      },
      settings: { privacy: { mode: SpacePrivacyMode.Public } },
    },
  });
  expect(scenario.scenarioSetupSucceeded, 'VC scenario set up').toBe(true);

  host = await registerDisposableUser(`vchost ${RUN}`);
  const plan = must(
    await readPlans(TestUser.GLOBAL_ADMIN, PlanScope.Account),
    'account plans'
  ).plans.find(p => p.name === HOST_PLAN);
  expect(plan, `the ${HOST_PLAN} plan exists`).toBeTruthy();
  must(
    await assignPlan(
      { target: disposableAccountId(host), plan: plan!.id },
      TestUser.GLOBAL_ADMIN
    ),
    `assign ${HOST_PLAN} to the host's account`
  );
  vcMain = await seedVc('main');
  vcHidden = await seedVc('hidden');
  // vcMain joins the scenario Space, so the Space lists it (3.4) and its
  // members can look it up in a mention (3.5).
  await addToSpaceByInvitation(
    scenario.space.id,
    { id: vcMain.id, actor: disposableActor(host) },
    [SpaceRole.MEMBER],
    TestUser.GLOBAL_ADMIN
  );
  hostPage = await openPersonaPage(browser, host.email);
  member = await openPersonaPage(
    browser,
    TestUserManager.users.spaceMember.email
  );
});

// File level, so it also runs when a failure retires the worker mid-file.
test.afterAll(async () => {
  // PHOENIX GAP: a VC cannot be deleted, so the two seeded VCs stay (and with
  // them the host's Phoenix user: only its Kratos identity is removed).
  await runCleanup([
    ['close host', () => hostPage?.close() ?? Promise.resolve()],
    ['close member', () => member?.close() ?? Promise.resolve()],
    ['delete host', () => deleteDisposableUser(host)],
    ['teardown scenario', () => teardownScenario(scenario)],
  ]);
});

/**
 * One suggestion of the comment box's "@" list, by the display name it shows.
 * The option's accessible name starts with the avatar's fallback initial when
 * the contributor has no avatar ("S space admin"), so it is found by its name
 * text, not by a name prefix.
 */
const mentionOption = (page: Page, displayName: string): Locator =>
  page
    .getByRole('listbox')
    .getByRole('option')
    .filter({ has: page.getByText(displayName, { exact: true }) });

test.describe('Contributors CRUD — Virtual Contributor', () => {
  // CLIENT GAP: this is the author's recorded click path through the creation
  // wizard, without assertions, skipped since it was recorded. The wizard
  // cannot be opened at all while VCs are paused (client-web#10398): the
  // Account tab shows the upgrade notice in place of the create action
  // (client-web userAccountMapper.ts `createPaused`), which 3.1 pins. Phoenix
  // itself serves the creation (`createAgent`, used by this file's set-up).
  test.skip('3.0 Manually go through whole flow - all flows together (CLIENT GAP: VC creation is paused in the client, client-web#10398 — the wizard this recorded path walks cannot be opened)', async () => {});

  test("3.1 creating a VC is paused (client-web#10398): the Account tab lists the host's VCs and shows the upgrade notice instead of a create action", async () => {
    const page = hostPage!.page;
    await page.goto(userSettingsUrl(host!.nameId, 'account'));
    await page
      .getByRole('heading', { level: 3, name: /^Virtual Contributors / })
      .getByRole('button')
      .click();
    for (const vc of [vcMain!, vcHidden!]) {
      await expect(
        page.getByRole('main').getByRole('link', { name: vc.name, exact: true })
      ).toBeVisible();
    }
    await expect(vcPausedNotice(page)).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Create new contributor', exact: true })
    ).toHaveCount(0);
    // Positive control: the same account still offers to create a template pack.
    await page
      .getByRole('heading', { level: 3, name: /^Template Packs / })
      .getByRole('button')
      .click();
    await expect(
      page.getByRole('button', { name: 'Create new pack', exact: true })
    ).toBeVisible();
  });

  // PHOENIX DEFECT (DEFECT-15): the knowledge-base page (`/vc/<handle>/knowledge-base`)
  // offers its host no "Add" action, so no post or document can be added
  // through the page. Probed 2026-12-07 as the VC's host (and as the platform
  // admin): the page shows the heading, the description and the posts, and no
  // Add button. The client shows Add when the knowledge base's `privileges`
  // hold CREATE_CALLOUT and reads them with
  // `subtree(root: <vc>, maxDepth: 1, types: ["knowledge_base"])`, where Phoenix
  // answers `["READ","READ_META"]`; `node(id: <knowledge base>)` answers the
  // same reader `["CONTRIBUTE","CREATE","CREATE_CALLOUT","DELETE",…,"UPDATE"]`,
  // and `createPost(parent: <knowledge base>)` from the host is accepted. The
  // legacy reason for these two skips (client-web#10125: knowledge-base posts
  // never rendered) is gone: posts created over the API are listed on the page.
  // Pre-port bodies: git show d0a79b7:client-web/src/functional-e2e/contributors-crud/virtual-contributor-crud.spec.ts
  test.skip('3.2 the host adds a text post to the VC knowledge base; it is stored and listed there (PHOENIX DEFECT (DEFECT-15): the knowledge-base page offers its host no Add action — subtree reports only READ on the knowledge base)', async () => {});
  test.skip('3.3 the host adds a document to the VC knowledge base; it is stored as a file link and listed there (PHOENIX DEFECT (DEFECT-15): the knowledge-base page offers its host no Add action — subtree reports only READ on the knowledge base)', async () => {});

  test('3.4 adding a VC to a Space is paused (client-web#10398): Space settings › Community lists its VCs and shows the upgrade notice instead of the add actions', async ({
    browser,
  }) => {
    const admin = await openPersonaPage(
      browser,
      TestUserManager.users.spaceAdmin.email
    );
    try {
      const page = admin.page;
      await page.goto(
        `${baseUrl}/${scenario!.space.nameId}/settings/community`
      );
      // Positive control: the members table of the same tab rendered.
      await expect(
        page.getByRole('heading', { level: 3, name: /^Space Members / })
      ).toBeVisible();
      await page
        .getByRole('heading', { level: 3, name: /^Virtual Contributors / })
        .getByRole('button')
        .click();
      // The Space's VC has its row in the section's table (on Phoenix the
      // set-up can make one a member). The Space Members table lists the VC
      // too, so the section's row is the one with the VC's remove action.
      const vcRow = page
        .getByRole('main')
        .getByRole('row')
        .filter({
          has: page.getByRole('link', { name: vcMain!.name, exact: true }),
        })
        .filter({
          has: page.getByRole('button', {
            name: 'Remove virtual contributor',
            exact: true,
          }),
        });
      await expect(vcRow).toHaveCount(1);
      await expect(vcRow).toBeVisible();
      await expect(vcPausedNotice(page)).toBeVisible();
      await expect(
        page.getByRole('button', {
          name: 'Add Virtual Contributor',
          exact: true,
        })
      ).toHaveCount(0);
      await expect(
        page.getByRole('button', {
          name: 'Invite External Virtual Contributor',
          exact: true,
        })
      ).toHaveCount(0);
    } finally {
      await admin.close();
    }
  });

  test('3.5 mentioning a VC is paused (client-web#10398): the comment box offers the VC as "Temporarily unavailable" and picking it inserts nothing', async () => {
    const page = member!.page;
    await page.goto(`${baseUrl}/${scenario!.space.nameId}`);
    const callout = page
      .getByRole('region', { name: 'Space content feed' })
      .getByRole('heading', {
        level: 3,
        name: scenario!.space.collaboration.calloutPostDisplayName,
        exact: true,
      });
    await expect(callout).toBeVisible();
    await callout.click();
    const dialog = page.getByRole('dialog', {
      name: scenario!.space.collaboration.calloutPostDisplayName,
    });
    const comment = dialog
      .getByRole('textbox', { name: 'Add a comment...' })
      .or(dialog.getByRole('combobox', { name: 'Add a comment...' }));
    await expect(comment).toBeVisible();

    // Positive control first: a user is offered and picking them inserts the mention.
    await comment.click();
    await comment.pressSequentially('@space');
    const userOption = mentionOption(page, 'space admin');
    await expect(userOption).toBeVisible();
    await userOption.click();
    await expect(comment).toHaveValue(/@space admin/);

    await comment.fill('');
    const typed = '@Crud VC main';
    await comment.pressSequentially(typed);
    const vcOption = mentionOption(page, vcMain!.name);
    await expect(vcOption).toBeVisible();
    await expect(vcOption.getByText(/^Temporarily unavailable/)).toBeVisible();
    await vcOption.click();
    await expect(comment).toHaveValue(typed);
  });

  // PHOENIX DEFECT (DEFECT-14): a signed-in visitor can neither find the VC on
  // its host's profile nor open the VC's profile. Probed 2026-12-07 as
  // space.member, on a PUBLIC VC that is a member of a Space the visitor
  // belongs to:
  // - `/vc/<handle>` shows "Access Restricted": `resolve(url)` answers
  //   `state: FORBIDDEN` and the visitor's privileges on the VC are
  //   `["CREATE_MESSAGE","READ_META"]` (anonymous: `["READ_META"]`); only the
  //   host and platform admins get `state: OK`. The same holds for the
  //   platform's own Guidance VC.
  // - the host's profile lists no VC: its "Other Resources" read
  //   (NativePublicProfileHosted, `User.hosted` / `Organization.hosted`) is
  //   answered UNAVAILABLE for every reader, and an organisation host's page
  //   is the error page anyway (DEFECT-1).
  test.skip("3.6 a signed-in user reaches the VC profile from its host's profile; it shows the name, the host and the Body of Knowledge (PHOENIX DEFECT (DEFECT-14): a VC's profile is refused to everyone but its host and platform admins, and the host's profile lists no VC — hosted is answered UNAVAILABLE)", async () => {});

  test('3.7 the host sets a VC to Hidden on its Settings tab; it is saved and survives a reload', async () => {
    const page = hostPage!.page;
    await page.goto(`${baseUrl}${vcHidden!.url}/settings/settings`);
    await expectSettingsTabs(page, ['Profile', 'Membership', 'Settings']);
    const hidden = page.getByRole('radio', { name: /^Hidden / });
    await expect(page.getByRole('radio', { name: /^Public / })).toBeChecked();
    await hidden.click();
    await expect(hidden).toBeChecked();
    await expect
      .poll(
        async () =>
          must(
            await readVirtualContributor(vcHidden!.id, TestUser.GLOBAL_ADMIN),
            'VC visibility'
          ).node?.searchVisibility
      )
      .toBe(SearchVisibility.HIDDEN);
    await page.reload();
    await expect(page.getByRole('radio', { name: /^Hidden / })).toBeChecked();
  });

  // CLIENT GAP: the switch is not wired in the Phoenix client. Probed
  // 2026-12-07 as the host: it renders unchecked whatever is stored, with
  // "This content is not available yet." beside it; a click sends no request,
  // shows the toast "This content is not available yet." and leaves it
  // unchecked (client-web useVcSettingsTabData.ts: `contentVisible: undefined`,
  // `onToggleContentVisible` is the "unavailable" notice). Phoenix declares a
  // `contents_visible` fact on the knowledge base but no write the client
  // could send. The legacy reason (QA-PF-02, the switch wrote the opposite of
  // its label) cannot be re-checked until the switch reads and writes.
  test.skip('3.7b the host\'s "Hide knowledge-base content from non-members" switch reads ON exactly when the content is hidden, before and after a toggle (CLIENT GAP: the switch is not wired — it reads no stored value and a click only says "This content is not available yet.")', async () => {});

  // PHOENIX DEFECT (DEFECT-14): the visitor's walk starts on the VC's profile
  // and ends on its knowledge base, and both are "Access Restricted" for a
  // signed-in user who is not the host (see 3.6): `resolve("/vc/<handle>")` is
  // FORBIDDEN and the knowledge base does not read back (`subtree` has no
  // edge, `node` is null). There is also no way to open the knowledge base to
  // non-members first, which the legacy walk did (3.7b). The knowledge itself
  // can be seeded: `createAgent` takes initial posts and the host reads them
  // on the page.
  test.skip('3.8 a signed-in user visits the Body of Knowledge from the VC profile and reads the knowledge in it (PHOENIX DEFECT (DEFECT-14): the VC profile and its knowledge base are refused to a signed-in visitor)', async () => {});

  // PHOENIX GAP: a VC cannot be deleted. Probed 2026-12-07 as the host on the
  // Account tab: the VC card's More actions → Delete → confirm sends the legacy
  // `deleteVirtualContributor(deleteData: {ID})`, which Phoenix does not have
  // (HTTP 422, VALIDATION); the page says "This action is not available yet."
  // and the VC stays listed. Phoenix serves no agent deletion at all:
  // `parkActor(<vc>, SCRUB)` answers VALIDATION (parking is declared for users,
  // guests and organisations only) and `deleteCatalogue(<vc>)` NOT_FOUND, while
  // `deletePreflight(<vc>)` answers `allowed: true` and the card reads
  // `can { delete }` true.
  test.skip('3.9 the host deletes a VC from the Account tab; it leaves the list and the platform (PHOENIX GAP: a VC cannot be deleted — the client sends the legacy deleteVirtualContributor, refused VALIDATION, and parkActor does not take an agent)', async () => {});
});
