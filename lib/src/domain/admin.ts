/**
 * Creation and administration of organisations, virtual contributors (agents), packs, hubs, plans and API keys, and
 * the space structure writes (move, status, transfer, promotion). Served since phoenix develop 78226a9.
 */
import { execute } from '../client/graphql';
import type { GraphqlActor } from '../client/actor';
import {
  AdminChangeEmailDocument,
  AdminNodeDocument,
  AgentCardDocument,
  ConvertAgentKnowledgeDocument,
  CreateAgentDocument,
  CreateCatalogueDocument,
  CreateOrganizationDocument,
  CatalogueViewDocument,
  DeleteCatalogueDocument,
  HostedOnAccountDocument,
  HostedOnProfileDocument,
  SpacePlacementDocument,
  ViewerAccountAllowanceDocument,
  DeletePlanDocument,
  MintApiKeyDocument,
  MoveSpaceDocument,
  ParkActorDocument,
  ParkMode,
  RestoreActorDocument,
  RevokeApiKeyDocument,
  SetOrganizationVerificationDocument,
  SetPromotionDocument,
  SetSpaceStatusDocument,
  TransferDocument,
  UpdateAgentDocument,
  UpdateCatalogueDocument,
  UpsertPlanDocument,
  ViewerApiKeysDocument,
  type ApproverInput,
  type MintKeyInput,
  type PlanInput,
  type UpdateAgentMutationVariables,
  type UpdateCatalogueInput,
} from '../generated/graphql';
import type { Blueprint } from './blueprint';

export { ParkMode };

/** A node with the fields the administration specs assert on (verification, listing, status, parent, plans…). */
export const readAdminNode = (id: string, actor: GraphqlActor) => execute(AdminNodeDocument, { id }, actor);

export type OrganizationInit = {
  displayName: string;
  domain?: string;
  description?: string;
  tagline?: string;
  contactEmail?: string;
  legalName?: string;
  website?: string;
};

export const organizationBlueprint = (init: OrganizationInit): Blueprint => {
  const domain = init.domain ?? 'example.test';
  return {
    v: 1,
    root: 'organization',
    nodes: [
      {
        key: 'organization',
        parent: null,
        type: 'organization',
        profile: { display_name: init.displayName, description: init.description ?? '', tagline: init.tagline ?? '' },
        data: {
          contact_email: init.contactEmail ?? `info@${domain}`,
          domain,
          legal_name: init.legalName ?? init.displayName,
          website: init.website ?? `https://${domain}`,
        },
        attributes: [],
      },
    ],
    choiceSets: [],
    labels: [],
    references: [],
    links: [],
  };
};

export const createOrganization = (init: OrganizationInit & { handle?: string }, actor: GraphqlActor) =>
  execute(CreateOrganizationDocument, { blueprint: organizationBlueprint(init), handle: init.handle }, actor);

/** The verification events the client sends. */
export const VerificationEvent = {
  Request: 'verification_request',
  Verify: 'manually_verify',
  Reset: 'reset',
} as const;

export const setOrganizationVerification = (id: string, event: string, actor: GraphqlActor) =>
  execute(SetOrganizationVerificationDocument, { id, event }, actor);

export type AgentInit = {
  displayName: string;
  engine?: string;
  /** `none`, `owned` (its own knowledge base) or `space` (with `knowledge` = the space id). */
  knowledgeSource?: 'none' | 'owned' | 'space';
  knowledge?: string;
};

export const agentBlueprint = (init: AgentInit): Blueprint => ({
  v: 1,
  root: 'agent',
  nodes: [
    {
      key: 'agent',
      type: 'virtual_contributor',
      parent: null,
      data: {
        engine: init.engine ?? 'expert',
        knowledge_source: init.knowledgeSource ?? 'none',
        ...(init.knowledge ? { knowledge: init.knowledge } : {}),
      },
      attributes: [],
      profile: { display_name: init.displayName, tagline: '', description: '' },
    },
  ],
});

export const createAgent = (account: string, init: AgentInit & { handle?: string }, actor: GraphqlActor) =>
  execute(CreateAgentDocument, { account, blueprint: agentBlueprint(init), handle: init.handle }, actor);

export const updateAgent = (variables: UpdateAgentMutationVariables, actor: GraphqlActor) =>
  execute(UpdateAgentDocument, variables, actor);

/** Turns the space a virtual contributor uses as knowledge into its own knowledge base. */
export const convertAgentKnowledge = (agent: string, actor: GraphqlActor) =>
  execute(ConvertAgentKnowledgeDocument, { agent }, actor);

const catalogueBlueprint = (type: 'innovation_pack' | 'innovation_hub', displayName: string): Blueprint => ({
  v: 1,
  root: 'catalogue',
  nodes: [{ key: 'catalogue', type, profile: { display_name: displayName, tagline: '', description: '' } }],
});

export const createInnovationPack = (account: string, displayName: string, actor: GraphqlActor) =>
  execute(
    CreateCatalogueDocument,
    { input: { account, type: 'INNOVATION_PACK' as any, blueprint: catalogueBlueprint('innovation_pack', displayName) } },
    actor,
  );

export const createInnovationHub = (
  account: string,
  init: { displayName: string; subdomain: string; statusFilter?: string[] },
  actor: GraphqlActor,
) =>
  execute(
    CreateCatalogueDocument,
    {
      input: {
        account,
        type: 'INNOVATION_HUB' as any,
        blueprint: catalogueBlueprint('innovation_hub', init.displayName),
        subdomain: init.subdomain,
        selection: { mode: 'VISIBILITY' as any, statusFilter: (init.statusFilter ?? ['ACTIVE']) as any },
      },
    },
    actor,
  );

export const updateCatalogue = (input: UpdateCatalogueInput, actor: GraphqlActor) =>
  execute(UpdateCatalogueDocument, { input }, actor);

/** One move for every level: the space (with everything under it) goes under `parent`. */
export const moveSpace = (
  id: string,
  parent: string,
  actor: GraphqlActor,
  options: { account?: string; autoInvite?: boolean; message?: string } = {},
) => execute(MoveSpaceDocument, { id, parent, ...options }, actor);

/** The status events the client sends (`restore` leaves ARCHIVED, `activate` leaves DEMO or INACTIVE). */
export const SpaceStatusEvent = {
  Demo: 'demo',
  Archive: 'archive',
  Restore: 'restore',
  Deactivate: 'deactivate',
  Activate: 'activate',
} as const;

export const setSpaceStatus = (id: string, event: string, actor: GraphqlActor) =>
  execute(SetSpaceStatusDocument, { id, event }, actor);

/** Moves a top-level space, virtual contributor, pack or hub to another account. */
export const transfer = (id: string, account: string, actor: GraphqlActor) =>
  execute(TransferDocument, { id, account }, actor);

export const setPromotion = (id: string, promote: boolean, actor: GraphqlActor) =>
  execute(SetPromotionDocument, { id, promote }, actor);

export const upsertPlan = (input: PlanInput, actor: GraphqlActor) => execute(UpsertPlanDocument, { input }, actor);

export const deletePlan = (id: string, actor: GraphqlActor) => execute(DeletePlanDocument, { id }, actor);

/** The two scopes an API key can carry. */
export const ApiKeyScope = { Read: 'read', Tools: 'tools' } as const;

export const mintApiKey = (input: MintKeyInput, actor: GraphqlActor) => execute(MintApiKeyDocument, { input }, actor);

export const revokeApiKey = (id: string, actor: GraphqlActor) => execute(RevokeApiKeyDocument, { id }, actor);

export const readOwnApiKeys = (actor: GraphqlActor) => execute(ViewerApiKeysDocument, {}, actor);

/** Removes an actor: KEPT can be restored, SCRUB is final. */
export const parkActor = (id: string, mode: ParkMode, actor: GraphqlActor) =>
  execute(ParkActorDocument, { id, mode }, actor);

export const restoreActor = (id: string, actor: GraphqlActor) => execute(RestoreActorDocument, { id }, actor);

export const adminChangeEmail = (
  variables: { user: string; email: string; reason: string; approver: ApproverInput },
  actor: GraphqlActor,
) => execute(AdminChangeEmailDocument, variables, actor);

/** Deletes a pack or a hub. */
export const deleteCatalogue = (id: string, actor: GraphqlActor) => execute(DeleteCatalogueDocument, { id }, actor);

/** A pack, hub or virtual contributor as `actor` reads it (`node` is null when the actor may not read it). */
export const readCatalogueView = (id: string, actor: GraphqlActor) => execute(CatalogueViewDocument, { id }, actor);

/** What the account of a user or organisation hosts (`account` is null for a viewer who may not open the account). */
export const readHostedOnAccount = (host: string, actor: GraphqlActor) =>
  execute(HostedOnAccountDocument, { id: host }, actor);

/** What a user hosts as their profile shows it to `actor`. */
export const readHostedOnProfile = (user: string, actor: GraphqlActor) =>
  execute(HostedOnProfileDocument, { id: user }, actor);

/** The viewer's own account with its allowances (limit and usage per entitlement). */
export const readOwnAccountAllowance = (actor: GraphqlActor) => execute(ViewerAccountAllowanceDocument, {}, actor);

/** A space as `actor` reads it: place in the tree, URL, people and what the actor may do. */
export const readSpacePlacement = (id: string, actor: GraphqlActor) => execute(SpacePlacementDocument, { id }, actor);

/** A virtual contributor as a closed card (name, link) with the way back to its account, as `actor` reads it. */
export const readAgentCard = (id: string, actor: GraphqlActor) => execute(AgentCardDocument, { id }, actor);
