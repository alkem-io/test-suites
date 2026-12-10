import { execute, unwrap, type GraphqlResult } from '../client/graphql';
import type { GraphqlActor } from '../client/actor';
import type { Blueprint } from './blueprint';

/**
 * Organizations: creation and the organization face; actor deletion (`parkActor`); innovation packs; a user's profile.
 * (Virtual contributors are in ./crud.ts.)
 *
 * Phoenix creates an organization from a blueprint (phoenix internal/adapter/graphql/schema/creations.graphql; the
 * shape of phoenix/cmd/core/actor_organization_http_test.go, which client-web sends from
 * CreateOrganization.v2.graphql). The operations are plain documents, not generated ones, so this file needs no
 * `pnpm codegen` run.
 */

export type OrganizationInit = {
  displayName: string;
  tagline?: string;
  description?: string;
  legalName?: string;
  domain?: string;
  website?: string;
  contactEmail?: string;
  tags?: string[];
};

export const organizationBlueprint = (init: OrganizationInit): Blueprint => ({
  v: 1,
  root: 'org',
  nodes: [
    {
      key: 'org',
      parent: null,
      type: 'organization',
      attributes: [],
      profile: {
        display_name: init.displayName,
        ...(init.tagline !== undefined ? { tagline: init.tagline } : {}),
        ...(init.description !== undefined ? { description: init.description } : {}),
      },
      data: {
        ...(init.legalName !== undefined ? { legal_name: init.legalName } : {}),
        ...(init.domain !== undefined ? { domain: init.domain } : {}),
        ...(init.website !== undefined ? { website: init.website } : {}),
        ...(init.contactEmail !== undefined ? { contact_email: init.contactEmail } : {}),
      },
    },
  ],
  labels: (init.tags ?? []).map((value_text, sort_order) => ({
    owner: 'org',
    type: 'core.tags',
    name: 'default',
    value_text,
    sort_order,
  })),
});

export type CreatedActor = { id: string; handle: string; url: string | null; displayName: string };
type CreateActorData<K extends string> = Record<
  K,
  { node: { id: string; handle?: string; url?: string | null; about?: { displayName: string } | null } }
>;

const CREATE_ORGANIZATION = `mutation CreateOrganization($blueprint: JSON!, $handle: String) {
  createOrganization(blueprint: $blueprint, handle: $handle) {
    node { id ... on Organization { handle url about { displayName } } }
    omissions { path code }
  }
}`;

/**
 * Creates an organization as `actor`, who becomes its associate and admin (never owner: a new organization starts
 * ownerless, FC-D02a). Needs the platform's organization-creation privilege (a platform admin, support, or the
 * feature-organization-creator role). Display names are unique among organizations (CONFLICT).
 */
export const createOrganization = (init: OrganizationInit, actor: GraphqlActor, handle?: string) =>
  execute<CreateActorData<'createOrganization'>, { blueprint: Blueprint; handle?: string }>(
    CREATE_ORGANIZATION,
    { blueprint: organizationBlueprint(init), handle },
    actor,
  );

/** `createOrganization` for set-up code: the created organization, or a thrown error naming the refusal. */
export const createOrganizationOrFail = async (
  init: OrganizationInit,
  actor: GraphqlActor,
  handle?: string,
): Promise<CreatedActor> => {
  const node = unwrap(await createOrganization(init, actor, handle), `createOrganization(${init.displayName})`)
    .createOrganization.node;
  return { id: node.id, handle: node.handle ?? '', url: node.url ?? null, displayName: node.about?.displayName ?? '' };
};

export type OrganizationRead = {
  node: {
    id: string;
    handle: string;
    url: string | null;
    about: { displayName: string; tagline: string | null; description: string | null } | null;
    legalName: string | null;
    domain: string | null;
    website: string | null;
    contactEmail: string | null;
    verification: string | null;
    tags: string[];
    associateCount: number | null;
    settings: Record<string, unknown> | null;
    associates: { id: string }[] | null;
    admins: { id: string }[] | null;
    owners: { id: string }[] | null;
    spacesLed: { id: string }[];
    spacesMemberOf: { id: string }[];
    account: { id: string } | null;
    membership: { status: string } | null;
    can: { privileges: string[]; join: boolean; apply: boolean; message: boolean };
  } | null;
};

const ORGANIZATION = `query Organization($id: UUID!) {
  node(id: $id) {
    id
    ... on Organization {
      handle url
      about { displayName tagline description }
      legalName domain website contactEmail verification tags associateCount settings
      associates { id } admins { id } owners { id }
      spacesLed { id } spacesMemberOf { id }
      account { id }
      membership { status }
      can { privileges join apply message }
    }
  }
}`;

/**
 * An organization as `actor` sees it: details, role holders, the Spaces it leads or is a member of, the reader's
 * own membership status and what the reader may do. `can.invite` is left out on purpose: Phoenix answers the whole
 * node UNAVAILABLE when it is selected (see the organization suites' PHOENIX DEFECT skips).
 */
export const readOrganization = (id: string, actor: GraphqlActor): Promise<GraphqlResult<OrganizationRead>> =>
  execute<OrganizationRead, { id: string }>(ORGANIZATION, { id }, actor);

const SET_ORGANIZATION_VERIFICATION = `mutation SetOrganizationVerification($id: UUID!, $event: String!) {
  setOrganizationVerification(id: $id, event: $event) { id verification }
}`;

/** Moves an organization's verification state by a lifecycle event. */
export const setOrganizationVerification = (id: string, event: string, actor: GraphqlActor) =>
  execute<{ setOrganizationVerification: { id: string; verification: string | null } }, { id: string; event: string }>(
    SET_ORGANIZATION_VERIFICATION,
    { id, event },
    actor,
  );

const LEAVE_ROLE = `mutation LeaveRole($resource: UUID!, $actor: UUID, $role: String) {
  leave(resource: $resource, actor: $actor, role: $role) { node { id } }
}`;

/** `leave` with a single role (e.g. `associate` removes only that organization credential). */
export const leaveRole = (resource: string, role: string, actor: GraphqlActor, subject?: string) =>
  execute<{ leave: { node: { id: string } | null } }, { resource: string; actor?: string; role: string }>(
    LEAVE_ROLE,
    { resource, actor: subject, role },
    actor,
  );

export const ParkMode = { SCRUB: 'SCRUB', KEPT: 'KEPT' } as const;
export type ParkMode = (typeof ParkMode)[keyof typeof ParkMode];

const PARK_ACTOR = `mutation ParkActor($id: UUID!, $mode: ParkMode!) {
  parkActor(id: $id, mode: $mode) { id mode }
}`;

/**
 * Deletes a user or an organization the way the server does it: the actor is parked. Since server-go Wave 5
 * (2026-12-10) only KEPT is served: the sign-in identity and every session are removed and the actor is gone from
 * the platform, while its data is kept. SCRUB, which also removed the profile and the data, answers
 * SCRUB_NOT_AVAILABLE ("Data removal is not available yet") until data removal is built. Allowed for the user
 * itself, an organization owner, or a platform admin. An actor that still hosts resources (a Space, …) is refused
 * with ACCOUNT_DELETION_BLOCKED (CONFLICT before Wave 5); `readDeletePreflight` (domain/spaces.ts) lists the blockers.
 */
export const parkActor = (id: string, actor: GraphqlActor, mode: ParkMode = ParkMode.KEPT) =>
  execute<{ parkActor: { id: string; mode: ParkMode } }, { id: string; mode: ParkMode }>(PARK_ACTOR, { id, mode }, actor);

const CREATE_CATALOGUE = `mutation CreateCatalogue($input: CreateCatalogueInput!) {
  createCatalogue(input: $input) { id ... on InnovationPack { url about { displayName } } }
}`;

/**
 * Creates an innovation pack (template pack) on `account` (phoenix catalogue_writes.graphql `createCatalogue`,
 * type INNOVATION_PACK; blueprint shape of phoenix/cmd/core/catalogue_write_http_test.go).
 */
export const createInnovationPack = (account: string, displayName: string, actor: GraphqlActor) =>
  execute<
    { createCatalogue: { id: string; url?: string | null; about?: { displayName: string } | null } },
    { input: { account: string; type: 'INNOVATION_PACK'; blueprint: Blueprint } }
  >(
    CREATE_CATALOGUE,
    {
      input: {
        account,
        type: 'INNOVATION_PACK',
        blueprint: {
          v: 1,
          root: 'catalogue',
          nodes: [{ key: 'catalogue', type: 'innovation_pack', profile: { display_name: displayName } }],
        },
      },
    },
    actor,
  );

export type UserProfileRead = {
  node: {
    id: string;
    handle?: string;
    firstName?: string | null;
    lastName?: string | null;
    email?: string | null;
    skills?: string[];
    keywords?: string[];
    about?: {
      displayName: string;
      tagline: string | null;
      description: string | null;
      location: { city?: string; country?: string } | null;
    } | null;
  } | null;
};

const USER_PROFILE = `query UserProfile($id: UUID!) {
  node(id: $id) {
    id
    ... on User {
      handle firstName lastName email skills keywords
      about { displayName tagline description location }
    }
  }
}`;

/**
 * A user's profile as `actor` reads it: names, About (bio, location) and the skills / keywords labels. Selects no
 * `can` flag: `readActor` (domain/actors.ts) asks for `can { read update delete invite }`, which Phoenix answers
 * UNAVAILABLE for a user node.
 */
export const readUserProfile = (id: string, actor: GraphqlActor): Promise<GraphqlResult<UserProfileRead>> =>
  execute<UserProfileRead, { id: string }>(USER_PROFILE, { id }, actor);

// Agents by bare blueprint, as the contributors-callout fixture creates them. A virtual contributor with its
// knowledge base and discovery settings is created through ./crud.ts (`createVirtualContributor`).
export type AgentInit = { displayName: string; tagline?: string; description?: string };

export const agentBlueprint = (init: AgentInit, type = 'virtual_contributor'): Blueprint => ({
  v: 1,
  root: 'agent',
  nodes: [
    {
      key: 'agent',
      parent: null,
      type,
      attributes: [],
      profile: {
        display_name: init.displayName,
        ...(init.tagline !== undefined ? { tagline: init.tagline } : {}),
        ...(init.description !== undefined ? { description: init.description } : {}),
      },
      data: {},
    },
  ],
});

const CREATE_AGENT = `mutation CreateAgent($account: UUID!, $blueprint: JSON!, $handle: String) {
  createAgent(account: $account, blueprint: $blueprint, handle: $handle) {
    node { id ... on Agent { handle url about { displayName } } }
    omissions { path code }
  }
}`;

/** Creates an agent (a virtual contributor) on `account` from a blueprint. */
export const createAgent = (account: string, blueprint: Blueprint, actor: GraphqlActor, handle?: string) =>
  execute<CreateActorData<'createAgent'>, { account: string; blueprint: Blueprint; handle?: string }>(
    CREATE_AGENT,
    { account, blueprint, handle },
    actor,
  );
