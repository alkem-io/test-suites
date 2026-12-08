import { expect, type Locator, type Page } from '@playwright/test';
import {
  assignPlan,
  invite,
  postGraphql,
  readPlans,
  RequestEvent,
  resolveActorCookie,
  respondToRequest,
  setRoles,
  TestUser,
  TestUserManager,
  UniqueIDGenerator,
  type GraphqlActor,
  type GraphqlResult,
} from '@alkemio/tests-lib';
import { must } from '../helpers/lib-actor.helper';
import { baseUrl } from '../helpers/space-access.helper';

/**
 * Shared seeding, reads and locators for the innovation-pack walks (W2 journey 12,
 * docs/qa/server-rebuild/plan.md § W2, audit K2 / L6): an organisation admin
 * creates a pack on the organisation's Account tab and edits it on the pack's
 * settings page; the platform admin deletes it in Administration.
 *
 * Phoenix serves all of it natively: `createOrganization(blueprint, handle)` (schema/creations.graphql),
 * `assignPlan`, and `createCatalogue` / `updateCatalogue` / `deleteCatalogue` with `type: INNOVATION_PACK`
 * (schema/catalogue_writes.graphql). The lib has no document for the organisation, the account's hosted packs or
 * the pack read, so they are raw operations here (`postGraphql`).
 *
 * PHOENIX GAP: there is no organisation delete, so the seeded organisation stays (its handle is run-unique).
 */

export {
  baseUrl,
  expectMutationAnswered,
  openPersonaPage,
  type PersonaPage,
} from '../helpers/space-access.helper';

export const runId = (): string => UniqueIDGenerator.getID();

const ADMIN = TestUser.GLOBAL_ADMIN;

const raw = async <T>(
  query: string,
  variables: unknown,
  actor: GraphqlActor = ADMIN
): Promise<GraphqlResult<T>> =>
  postGraphql<T>(query, variables, await resolveActorCookie(actor));

/** The account plan the walk needs: three innovation packs ("Template Packs 0/3"). */
const ACCOUNT_PLAN = 'ACCOUNT_LICENSE_PLUS';

export type PackScenario = {
  organization: {
    id: string;
    nameId: string;
    accountId: string;
    profile: { displayName: string };
  };
};

// eslint-disable-next-line no-restricted-syntax -- Phoenix port: the lib has no createOrganization yet (wanted lib addition)
const CREATE_ORGANIZATION = /* GraphQL */ `
  mutation W2CreateOrganization($blueprint: JSON!, $handle: String) {
    createOrganization(blueprint: $blueprint, handle: $handle) {
      node {
        id
        ... on Organization {
          handle
          about {
            displayName
          }
          account {
            id
          }
        }
      }
    }
  }
`;

type CreatedOrganization = {
  createOrganization: {
    node: {
      id: string;
      handle?: string;
      about?: { displayName: string };
      account?: { id: string } | null;
    };
  };
};

/**
 * An organisation-only scenario, built the way Phoenix allows: the platform admin creates the organisation
 * (and becomes its first Admin), assigns its account ACCOUNT_LICENSE_PLUS (3 packs), invites the
 * `organization.admin` persona as an Associate (the only entry: `invite` with the admin role answers
 * NOT_ALLOWED and `setRoles` on a non-associate FORBIDDEN), the persona accepts, and the platform admin then
 * makes it Admin.
 */
export const seedOrganizationScenario = async (
  name: string
): Promise<PackScenario> => {
  const displayName = `Org ${name}`;
  const created = must(
    await raw<CreatedOrganization>(CREATE_ORGANIZATION, {
      handle: name,
      blueprint: {
        v: 1,
        root: 'organization',
        nodes: [
          {
            key: 'organization',
            parent: null,
            type: 'organization',
            profile: {
              display_name: displayName,
              description: `Seeded for the innovation-pack walk ${name}.`,
            },
            data: {},
            attributes: [],
          },
        ],
        choiceSets: [],
        labels: [],
        references: [],
        links: [],
        defaults: [],
      },
    }),
    `createOrganization(${name})`
  ).createOrganization.node;
  const accountId = created.account?.id;
  if (!created.handle || !accountId)
    throw new Error(
      `createOrganization(${name}) answered no handle or account: ${JSON.stringify(created)}`
    );

  const plan = must(await readPlans(ADMIN), 'plans').plans.find(
    p => p.name === ACCOUNT_PLAN
  );
  if (!plan) throw new Error(`plan ${ACCOUNT_PLAN} is not seeded`);
  must(
    await assignPlan({ plan: plan.id, target: accountId }, ADMIN),
    `assignPlan(${ACCOUNT_PLAN})`
  );

  const orgAdmin = TestUserManager.users.organizationAdmin;
  const [outcome] = must(
    await invite(
      created.id,
      { actors: [orgAdmin.id], roles: ['associate'] },
      ADMIN
    ),
    `invite ${orgAdmin.email} to ${name}`
  ).invite;
  if (outcome?.outcome !== 'SENT' || !outcome.request?.id)
    throw new Error(
      `invite of ${orgAdmin.email} to ${name}: outcome ${outcome?.outcome}`
    );
  must(
    await respondToRequest(
      outcome.request.id,
      RequestEvent.ACCEPT,
      TestUser.ORGANIZATION_ADMIN
    ),
    `accept invitation to ${name}`
  );
  must(
    await setRoles(created.id, orgAdmin.id, ['associate', 'admin'], ADMIN),
    `setRoles(${orgAdmin.email}, admin) on ${name}`
  );

  return {
    organization: {
      id: created.id,
      nameId: created.handle,
      accountId,
      profile: { displayName: created.about?.displayName ?? displayName },
    },
  };
};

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
  listedInStore: boolean | null;
  searchVisibility: string | null;
  provider: { id: string | undefined };
  profile: { displayName: string; description?: string | null; url: string; tagset: { tags: string[] } };
};

// eslint-disable-next-line no-restricted-syntax -- Phoenix port: the lib has no read of an account's hosted packs yet (wanted lib addition)
const HOSTED_PACKS = /* GraphQL */ `
  query W2OrganizationPacks($id: UUID!) {
    node(id: $id) {
      id
      ... on Organization {
        account {
          id
          hosted {
            packs {
              id
            }
          }
        }
      }
    }
  }
`;

type HostedPacks = {
  node: {
    id: string;
    account?: { id: string; hosted: { packs: { id: string }[] } } | null;
  } | null;
};

/**
 * Ids of the packs an organisation's account hosts (platform admin read). Phoenix reads an account through its
 * host (`Organization.account.hosted.packs`); the account id is checked so the read is of the seeded account.
 */
export const accountPackIds = async (organization: PackScenario['organization']): Promise<string[]> => {
  const account = must(
    await raw<HostedPacks>(HOSTED_PACKS, { id: organization.id }),
    `hosted packs of ${organization.nameId}`
  ).node?.account;
  if (account?.id !== organization.accountId)
    throw new Error(
      `organisation ${organization.nameId} answered account ${account?.id}, expected ${organization.accountId}`
    );
  return account.hosted.packs.map(p => p.id);
};

// eslint-disable-next-line no-restricted-syntax -- Phoenix port: the lib has no innovation-pack read yet (wanted lib addition)
const PACK = /* GraphQL */ `
  query W2Pack($id: UUID!) {
    node(id: $id) {
      id
      entityType
      ... on InnovationPack {
        url
        about {
          displayName
          description
        }
        tags
        listed
        searchVisibility
        host {
          id
        }
      }
    }
  }
`;

type PackNode = {
  node: {
    id: string;
    entityType: string;
    url?: string | null;
    about?: { displayName: string; description?: string | null };
    tags?: string[];
    listed?: boolean | null;
    searchVisibility?: string | null;
    host?: { id: string } | null;
  } | null;
};

const readPack = (packId: string) => raw<PackNode>(PACK, { id: packId });

/** One pack as the server holds it (platform admin read), in the shape the walk asserts on. */
export const serverPack = async (packId: string): Promise<ServerPack> => {
  const pack = must(await readPack(packId), `pack ${packId}`).node;
  if (!pack || pack.entityType !== 'innovation_pack' || !pack.about)
    throw new Error(`innovation pack ${packId} not found: ${JSON.stringify(pack)}`);
  return {
    id: pack.id,
    listedInStore: pack.listed ?? null,
    searchVisibility: pack.searchVisibility ?? null,
    provider: { id: pack.host?.id },
    profile: {
      displayName: pack.about.displayName,
      description: pack.about.description,
      url: pack.url ?? '',
      tagset: { tags: pack.tags ?? [] },
    },
  };
};

/** Whether the pack no longer reads back for the platform admin: `node(id)` answers null without an error. */
export const packGone = async (packId: string): Promise<boolean> =>
  must(await readPack(packId), `pack ${packId}`).node === null;

// eslint-disable-next-line no-restricted-syntax -- Phoenix port: the lib has no createCatalogue yet (wanted lib addition)
const CREATE_PACK = /* GraphQL */ `
  mutation W2CreatePack($input: CreateCatalogueInput!) {
    createCatalogue(input: $input) {
      id
      ... on InnovationPack {
        url
      }
    }
  }
`;

/**
 * Creates a pack on the organisation's account as the organisation admin, with the mutation and blueprint the
 * Create Innovation Pack dialog sends (client useCreateInnovationPack.ts). Only used while K2-1 (the create in
 * the browser) is skipped, so the edit and delete cases still have a pack to act on.
 */
export const createPackAsOrganizationAdmin = async (
  organization: PackScenario['organization'],
  name: string,
  description: string
): Promise<{ id: string; url: string }> => {
  const pack = must(
    await raw<{ createCatalogue: { id: string; url?: string | null } }>(
      CREATE_PACK,
      {
        input: {
          account: organization.accountId,
          type: 'INNOVATION_PACK',
          blueprint: {
            v: 1,
            root: 'catalogue',
            nodes: [
              {
                key: 'catalogue',
                type: 'innovation_pack',
                profile: { display_name: name, description },
              },
            ],
          },
        },
      },
      TestUser.ORGANIZATION_ADMIN
    ),
    `createCatalogue(${name})`
  ).createCatalogue;
  if (!pack.url) throw new Error(`createCatalogue(${name}) answered no url`);
  return { id: pack.id, url: pack.url };
};

// eslint-disable-next-line no-restricted-syntax -- Phoenix port: the lib has no read of an account's entitlements yet (wanted lib addition)
const PACK_CAPACITY = /* GraphQL */ `
  query W2PackCapacity($id: UUID!) {
    node(id: $id) {
      id
      ... on Organization {
        account {
          id
          entitlements {
            name
            limit
            usage
          }
        }
      }
    }
  }
`;

type PackCapacity = {
  node: {
    account?: {
      id: string;
      entitlements: { name: string; limit: number | null; usage: number | null }[] | null;
    } | null;
  } | null;
};

/**
 * The account's innovation-pack capacity as its owner reads it (the organisation admin): the `usage` and `limit`
 * the Account tab renders as "Template Packs <usage>/<limit>".
 */
export const packCapacity = async (
  organization: PackScenario['organization']
): Promise<{ usage: number | null; limit: number | null } | undefined> => {
  const entitlement = must(
    await raw<PackCapacity>(PACK_CAPACITY, { id: organization.id }, TestUser.ORGANIZATION_ADMIN),
    `pack capacity of ${organization.nameId}`
  ).node?.account?.entitlements?.find(e => e.name === 'account-innovation-pack');
  return entitlement && { usage: entitlement.usage, limit: entitlement.limit };
};

// eslint-disable-next-line no-restricted-syntax -- Phoenix port: the lib has no deleteCatalogue yet (wanted lib addition)
const DELETE_PACK = /* GraphQL */ `
  mutation W2DeletePack($id: UUID!) {
    deleteCatalogue(id: $id) {
      deletedId
    }
  }
`;

/** Deletes every pack the organisation's account still hosts (teardown). */
export const deleteAccountPacks = async (organization: PackScenario['organization'] | undefined): Promise<void> => {
  if (!organization) return;
  for (const id of await accountPackIds(organization)) {
    must(await raw(DELETE_PACK, { id }), `deleteCatalogue(${id})`);
  }
};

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
