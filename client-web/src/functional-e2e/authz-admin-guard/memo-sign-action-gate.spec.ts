// Memo signing — the Sign action gate in the memo dialog (server#6478 +
// client-web#10278, Release 75 verification rows 13 and 14; P13, P14).
//
// The "Sign memo" action renders only when the user has CONTRIBUTE, the space
// inherits SPACE_FLAG_MEMO_SIGNING, AND the identity has a Cleverbase login
// method. No harness persona has a Cleverbase method, so the action must be
// absent BOTH with the entitlement off (the shipped default) and with it on —
// the second case proves the identity gate holds on its own. The API side of
// the same contract lives in server-api entitlements/memo-signing-entitlement.
import { expect } from '@playwright/test';
import { createPost, PostKind, postBlueprint, TestUser, UniqueIDGenerator } from '@alkemio/tests-lib';
import { createPersonaTest } from '../fixtures/authenticated-session.fixture';
import { must } from '../helpers/lib-actor.helper';
import { TestScenarioConfig, OrganizationWithSpaceModel, TestScenarioFactory } from '../helpers/scenario.helper';

const uniqueId = UniqueIDGenerator.getID();

const scenarioConfig: TestScenarioConfig = {
  name: 'memo-sign-gate',
  space: {
    collaboration: { addTutorialCallouts: false, addPostCollectionCallout: false },
    community: { admins: [TestUser.SPACE_ADMIN], members: [TestUser.SPACE_ADMIN] },
  },
};

let baseScenario: OrganizationWithSpaceModel;
let memoCalloutUrl = '';
let memoTitle = '';
const test = createPersonaTest('space.admin@alkem.io');
test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  baseScenario = await TestScenarioFactory.createBaseScenario(scenarioConfig);
  const displayName = `memo sign gate ${uniqueId}`;
  // The memo's own title differs from the callout's so the memo dialog and the
  // callout detail dialog (both named after their profile) stay distinguishable.
  memoTitle = `${displayName} memo`;
  // Phoenix: a memo callout is a published `document` post whose blueprint carries its RICHTEXT content document
  // as a child node (a document post without one answers VALIDATION "document post requires a content document").
  const blueprint = postBlueprint({ displayName, kind: PostKind.DOCUMENT, description: `# ${displayName}` }) as {
    nodes: unknown[];
  };
  blueprint.nodes.push({
    key: 'doc',
    parent: 'post',
    type: 'document',
    profile: { display_name: memoTitle },
    attributes: [],
    data: { has_content: false, role: 'content', doc_type: 'richtext', engine: 'yjs' },
  });
  const post = must(
    await createPost({ parent: baseScenario.space.id, displayName, publish: true, blueprint }, TestUser.GLOBAL_ADMIN),
    'create memo post'
  ).createPost.node as { id: string; url?: string | null };
  memoCalloutUrl = post.url ?? '';
  if (!memoCalloutUrl) throw new Error('memo callout has no url');
});

// PHOENIX GAP: spaces cannot be deleted; cleanUpBaseScenario is a no-op (run-unique handles).

const openMemo = async (page: import('@playwright/test').Page) => {
  await page.goto(new URL(memoCalloutUrl, process.env.ALKEMIO_BASE_URL || 'http://localhost:3400').toString());
  // The callout deep link opens the callout detail dialog (named after the
  // callout). Open the memo from THAT dialog's button once it is up — a memo
  // opened from the space page's own "Open Memo" behind it mounts below the
  // lazily arriving callout dialog and is hidden from assistive tech (nameless
  // dialog, nameless "Sign memo"; nightlies 2026-10-22 and 2026-10-27).
  const calloutDialog = page.getByRole('dialog', { name: `memo sign gate ${uniqueId}`, exact: true });
  await expect(calloutDialog).toBeVisible({ timeout: 15_000 });
  await calloutDialog.getByRole('button', { name: 'Open Memo' }).click();
  // CLIENT GAP (cosmetic): the phoenix client's memo dialog renders an EMPTY title (nameless dialog, empty h2),
  // so it is found as the dialog that carries the memo's own controls instead of by the memo title.
  const dialog = page
    .getByRole('dialog')
    .filter({ has: page.getByRole('button', { name: 'Download PDF' }) })
    .filter({ has: page.getByRole('toolbar', { name: 'Formatting toolbar' }) });
  await expect(dialog).toBeVisible({ timeout: 15_000 });
  await expect(dialog.getByRole('button', { name: 'Close', exact: true })).toBeVisible();
  return dialog;
};

test('13.1 With the entitlement off (shipped default) the memo dialog offers no Sign action', async ({ page }) => {
  const dialog = await openMemo(page);
  await expect(dialog.getByRole('button', { name: 'Sign memo' })).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Signed copies' })).toHaveCount(0);
});

// PHOENIX GAP: granting a space the memo-signing entitlement needs a plan assignment to a SPACE, and `assignPlan` is
// not mounted in Phoenix core (lib README, "Licensing setup"); the SPACE_FEATURE_MEMO_SIGNING plan cannot be given to
// this space, so the identity-gate-with-entitlement case cannot be set up.
test.skip('14.1 With the entitlement granted, the identity gate still hides the Sign action (PHOENIX GAP: no space plan assignment)', async () => {});
