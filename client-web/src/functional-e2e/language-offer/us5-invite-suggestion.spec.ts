// Feature 029-detect-signup-language — US5: an inviter suggests Dutch for the
// person they invite. This spec covers the COMPOSE-TIME half that is drivable on
// this stack: as an admin, open the space-community invite dialog and exercise
// the "Suggested language for invitee" control (FR-014/FR-014a/FR-015).
//
//   US5-AS1: mark the invitee as expecting Dutch -> invitation records it.
//   US5-AS6: send without touching the language control -> nothing recorded.
//
// Both walks assert the SERVER outcome (the persisted PlatformInvitation read
// back over GraphQL), not just the dialog's own success feedback.
//
// The INVITEE-facing half (AS2/AS3/AS4: an emailed invitee signs up and lands in
// Dutch) requires completing the Kratos email-invite -> signup flow, which does
// not drive reliably headless on this stack (see us1-signup-offer.spec.ts) and is
// recorded as infeasible-headless — it is better covered at the API layer against
// alkem-io/server (registration seeding), see language-offer-test-plan.md.
//
// spec source: specs/029-detect-signup-language/repos.yaml -> tracks (US5)

import { test, expect, Page } from '@playwright/test';
import { respondToRequest, RequestEvent, readRequests } from '@alkemio/tests-lib';
import { BASE_URL, languageConfig } from './helpers';
import { ADMIN_STATE } from './authState';
import { must, sessionActor } from '../helpers/lib-actor.helper';
import { TestScenarioConfig, TestScenarioFactory, OrganizationWithSpaceModel } from '../helpers/scenario.helper';

// Endonyms for the eligible language codes, as the Select renders them
// (crd-common `languages.<code>`).
const LANGUAGE_ENDONYMS: Record<string, string> = {
  bg: 'Български',
  de: 'Deutsch',
  en: 'English',
  es: 'Español',
  fr: 'Français',
  nl: 'Nederlands',
  pt: 'Português (Brasil)',
  ua: 'Українська',
};

/** crd-community `inviteMembers.dialog.suggestedLanguagePlaceholder` (also the reset option). */
const NO_PREFERENCE_LABEL = 'No preference';
/** crd-community `inviteMembers.results.sent` — the exact success outcome label. */
const SENT_LABEL = 'Invitation sent';

// The space the admin invites into is THIS file's own: seeded through the API
// in beforeAll (the harness admin creates it, so it administers it) and deleted
// in afterAll. Scanning the platform's spaces for "one the admin administers"
// made the walk depend on every space on the environment being readable — one
// space with a broken authorization policy failed the whole query, and with it
// both walks, on the 2026-10-08 nightly.
const scenarioConfig: TestScenarioConfig = {
  name: 'lang-offer-us5',
  space: { collaboration: { addTutorialCallouts: false } },
};
let baseScenario: OrganizationWithSpaceModel;
let spaceNameId = '';
let spaceRoleSetId = '';

/** Invitations created by this file, removed in afterAll so runs stay idempotent. */
const createdInvitationIds: string[] = [];

// The invite dialog's suggested-language control (InviteMembersDialog.tsx),
// labelled by crd-community `inviteMembers.dialog.suggestedLanguageLabel`.
const suggestedLanguageSelect = (page: Page) =>
  page.getByRole('combobox', { name: /Suggested language for invitee|Voorgestelde taal voor de genodigde/i });

/** The seeded space (nameID + roleSetID). */
async function resolveSpace(_page: Page): Promise<{ nameId: string; roleSetId: string }> {
  expect(spaceNameId && spaceRoleSetId, 'the US5 space is seeded in beforeAll').toBeTruthy();
  return { nameId: spaceNameId, roleSetId: spaceRoleSetId };
}

/**
 * Server-side read-back of the invitation the walk just created (a brand-new
 * email takes the PlatformInvitation path — R-5). Returns the recorded
 * suggestedLanguage, or null when none was recorded.
 */
async function readSuggestedLanguage(page: Page, email: string): Promise<string | null> {
  // Phoenix: an email invitation is a MembershipRequest on the space carrying
  // `email` and `language` (both in the lib's MembershipRequestFields).
  const { roleSetId: spaceId } = await resolveSpace(page);
  const data = must(await readRequests({ resource: spaceId }, await sessionActor(page)), 'read the space invitations');
  const invite = data.requests.edges
    .map(edge => edge.node)
    .find(node => node.email?.toLowerCase() === email.toLowerCase());
  expect(invite, `no invitation was persisted for ${email}`).toBeTruthy();
  createdInvitationIds.push(invite!.id);
  return invite!.language ?? null;
}

async function openInviteDialog(page: Page): Promise<void> {
  // The invite affordance moved from the space Community tab to
  // Space Settings -> Community (CrdSpaceSettingsPage wires
  // SpaceSettingsCommunityView's onInviteUsers -> InviteMembersDialogConnector).
  // The community tab's old "Invite Member" button is gone; the settings
  // button is spaceSettings:community.members.invite — "Invite" (en) /
  // "Uitnodigen" (nl).
  const { nameId } = await resolveSpace(page);
  await page.goto(`${BASE_URL}/${nameId}/settings`);
  await page.getByRole('tab', { name: 'Community' }).click();
  const inviteButton = page.getByRole('button', { name: /^(Invite|Uitnodigen)$/ });
  await inviteButton.waitFor({ state: 'visible', timeout: 25_000 });
  await inviteButton.click();
  await expect(page.getByRole('dialog', { name: /Invite others to join/i })).toBeVisible({ timeout: 15_000 });
}

/** Add a brand-new email invitee as a chip and send the invitation. */
async function sendInvitationTo(page: Page, email: string): Promise<void> {
  const search = page.getByRole('textbox', { name: /Search for users by name or email/i });
  await search.fill(email);
  await search.press('Enter');

  const send = page.getByRole('button', { name: /^Send$/i });
  await expect(send).toBeEnabled({ timeout: 10_000 });
  await send.click();

  // Exact outcome label from the result view (crd-community
  // `inviteMembers.results.sent`) — a substring match would also accept
  // "Invitation not sent"/"Invitation failed."
  await expect(page.getByText(SENT_LABEL, { exact: true })).toBeVisible({ timeout: 20_000 });
  // ... and no failure row is present alongside it.
  await expect(page.getByText(/Invitation failed\.|Can't invite/i)).toHaveCount(0);
}

test.describe('US5 — inviter suggests Dutch (compose-time)', () => {
  // Session comes from the `auth-setup` project (.auth/ storage state); the walk
  // never drives the login UI itself.
  test.use({ locale: 'en-US', storageState: ADMIN_STATE });

  test.beforeAll(async () => {
    test.setTimeout(120_000);
    baseScenario = await TestScenarioFactory.createBaseScenario(scenarioConfig);
    spaceNameId = baseScenario.space.nameId;
    spaceRoleSetId = baseScenario.space.community.roleSetId;
  });

  // The walks create real PlatformInvitations; remove them, then the space and
  // its organization, so a run leaves the environment as it found it.
  test.afterAll(async ({ browser }) => {
    test.setTimeout(120_000);
    try {
      if (createdInvitationIds.length > 0) {
        const ctx = await browser.newContext({ storageState: ADMIN_STATE });
        try {
          const actor = await sessionActor(ctx);
          for (const id of createdInvitationIds) {
            // Phoenix: no invitation delete — the inviter cancels it.
            must(await respondToRequest(id, RequestEvent.CANCEL, actor), `cancel invitation ${id}`);
          }
        } finally {
          await ctx.close();
        }
      }
    } finally {
      // PHOENIX GAP: spaces cannot be deleted (cleanUpBaseScenario is a no-op).
      if (baseScenario) await TestScenarioFactory.cleanUpBaseScenario(baseScenario);
    }
  });

  // US5-AS1: the control is present, offers exactly the platform's eligible set,
  // and the invitation is persisted carrying the chosen language.
  test('US5-AS1 — mark invitee as expecting Dutch and send', async ({ page }, testInfo) => {
    await openInviteDialog(page);

    // FR-014: the control offers exactly "No preference" + the eligible set the
    // server advertises — no more, no less.
    const { eligible } = await languageConfig(page);
    expect(eligible, 'this walk needs Dutch in the eligible set').toContain('nl');
    const expectedOptions = [NO_PREFERENCE_LABEL, ...eligible.map(code => LANGUAGE_ENDONYMS[code] ?? code)];

    const select = suggestedLanguageSelect(page);
    await expect(select).toBeVisible();
    await select.click();
    const options = page.getByRole('option');
    await expect(options).toHaveText(expectedOptions);

    // Select Dutch and assert it is the SELECTED option, then that the closed
    // control displays it.
    const dutchOption = page.getByRole('option', { name: 'Nederlands', exact: true });
    await dutchOption.click();
    await expect(select).toHaveText('Nederlands');

    const email = `lang029-inv-${Date.now()}@alkemio.test`;
    await sendInvitationTo(page, email);

    // The point of US5: the suggestion is RECORDED on the invitation, not merely
    // accepted by the form (FR-014a).
    expect(
      await readSuggestedLanguage(page, email),
      'FR-014a: the sent invitation must carry the suggested language'
    ).toBe('nl');

    await page.screenshot({ path: testInfo.outputPath('us5-as1-invite-sent-dutch.png') });
  });

  // US5-AS6: the control is optional — sending without touching it still works
  // and records no suggestion (FR-015). Default state is "No preference".
  test('US5-AS6 — send without touching the language control', async ({ page }, testInfo) => {
    await openInviteDialog(page);

    // Closed control shows exactly the no-preference label — nothing pre-selected.
    await expect(suggestedLanguageSelect(page)).toHaveText(NO_PREFERENCE_LABEL);

    const email = `lang029-nolang-${Date.now()}@alkemio.test`;
    await sendInvitationTo(page, email);

    // FR-015: untouched control => NO language recorded on the invitation.
    expect(
      await readSuggestedLanguage(page, email),
      'FR-015: an untouched control must record no suggested language'
    ).toBeNull();

    await page.screenshot({ path: testInfo.outputPath('us5-as6-invite-sent-no-lang.png') });
  });
});
