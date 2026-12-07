import { expect, type Locator, type Page } from '@playwright/test';
import { UniqueIDGenerator } from '@alkemio/tests-lib';
import { baseUrl } from '../helpers/space-access.helper';
import { TestScenarioFactory, type OrganizationWithSpaceModel } from '../helpers/scenario.helper';

/**
 * Shared reads and locators for the innovation-pack walks (W2 journey 12,
 * docs/qa/server-rebuild/plan.md § W2, audit K2 / L6): an organisation admin
 * creates a pack on the organisation's Account tab and edits it on the pack's
 * settings page; the platform admin deletes it in Administration.
 *
 * PHOENIX GAP: Phoenix serves no innovation-pack writes (no createInnovationPack / updateInnovationPack /
 * deleteInnovationPack; `InnovationPack` is only the minimal `{ id, about }` face a template scope answers,
 * schema/boot.graphql:97) and cannot create organizations. The server reads below therefore throw; the walk is
 * skipped as a whole (us1-create-edit-delete-pack.spec.ts).
 *
 * Local copies of the contributors-crud / profile-editing helpers keep this area independent of theirs.
 */

export {
  baseUrl,
  expectMutationAnswered,
  openPersonaPage,
  teardownScenario,
  type PersonaPage,
} from '../helpers/space-access.helper';

const PACK_GAP =
  'PHOENIX GAP: innovation packs cannot be created, edited, listed per account or deleted (no pack mutations or account reads in Phoenix)';

export const runId = (): string => UniqueIDGenerator.getID();

/** PHOENIX GAP: organizations cannot be created; returns the empty placeholder scenario. */
export const seedOrganizationScenario = (name: string): Promise<OrganizationWithSpaceModel> =>
  TestScenarioFactory.createBaseScenarioOrganization({ name });

export const runCleanup = async (steps: Array<[what: string, step: () => Promise<unknown>]>): Promise<void> => {
  const failures: string[] = [];
  for (const [what, step] of steps) {
    try {
      await step();
    } catch (error) {
      failures.push(`${what}: ${error instanceof Error ? error.message : error}`);
    }
  }
  if (failures.length > 0) throw new Error(`cleanup failed:\n${failures.join('\n')}`);
};

export const accountSection = (page: Page, heading: string): Locator =>
  page.getByRole('heading', { level: 3, name: heading, exact: true });

export const orgSettingsUrl = (nameId: string, tab: string) => `${baseUrl}/organization/${nameId}/settings/${tab}`;

export const tagsInput = (scope: Page | Locator, placeholder: string): Locator =>
  scope.getByRole('textbox', { name: placeholder, exact: true });

export const addTags = async (input: Locator, tags: string[]) => {
  for (const tag of tags) {
    await input.fill(tag);
    await input.press('Enter');
    await expect(input).toHaveValue('');
  }
};

export const chipButtons = (scope: Page | Locator, tag: string): Locator =>
  scope.getByRole('button', { name: tag, exact: true });

export type ServerPack = {
  id: string;
  listedInStore: boolean;
  searchVisibility: string;
  provider: { id: string };
  profile: { displayName: string; description?: string; url: string; tagset?: { tags: string[] } };
};

/** Ids of the packs an account hosts. PHOENIX GAP: no account resources read. */
export const accountPackIds = async (_accountId: string): Promise<string[]> => {
  throw new Error(PACK_GAP);
};

/** One pack as the server holds it. PHOENIX GAP: no pack read beyond `{ id, about }`. */
export const serverPack = async (_packId: string): Promise<ServerPack> => {
  throw new Error(PACK_GAP);
};

/** Whether the pack no longer reads back. PHOENIX GAP. */
export const packGone = async (_packId: string): Promise<boolean> => {
  throw new Error(PACK_GAP);
};

/** Deletes every pack an account still hosts. PHOENIX GAP: nothing can be created, so nothing to delete. */
export const deleteAccountPacks = async (_accountId: string | undefined): Promise<void> => {};

/** The editor of a markdown field, named by its placeholder. */
export const markdownEditor = (
  scope: Page | Locator,
  placeholder: string
): Locator => scope.getByRole('textbox', { name: placeholder, exact: true });

/** Replaces a markdown editor's whole content with one paragraph. */
export const replaceMarkdown = async (
  editor: Locator,
  text: string
): Promise<void> => {
  await editor.click();
  await editor.press('ControlOrMeta+a');
  await editor.press('Delete');
  await editor.pressSequentially(text);
  await expect(editor).toHaveText(text);
};

export const packDescriptionPlaceholder = 'What is this Innovation Pack about?';

/** The "Pack details" form on `<pack url>/settings`. */
export const packDetails = (page: Page): Locator =>
  page.getByRole('region', { name: 'Pack details', exact: true });

/** One row of Administration › Innovation Packs, found by the pack's name after a search. */
export const adminPackRow = async (
  page: Page,
  baseUrl: string,
  name: string
): Promise<Locator> => {
  await page.goto(`${baseUrl}/admin/innovation-packs`);
  await page.getByRole('searchbox', { name: 'Search…' }).fill(name);
  return page
    .getByRole('row')
    .filter({ has: page.getByRole('link', { name, exact: true }) });
};
