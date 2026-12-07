import { execute, unwrap, type GraphqlResult } from "../client/graphql";
import type { GraphqlActor } from "../client/actor";
import type { Blueprint } from "./blueprint";

/**
 * Operations of the contributors CRUD walks (client-web/src/functional-e2e/contributors-crud) that the generated
 * lib does not have yet: virtual contributors (agents) and the URL → actor read. Plain documents, like
 * `domain/organizations.ts`, so this file needs no `pnpm codegen` run. Imported by subpath
 * (`@alkemio/tests-lib/domain/crud`).
 */

/** What an agent draws its knowledge from (phoenix internal/app/agent_create.go `createContributorSource`). */
export const KnowledgeSource = {
  OWNED: "owned",
  SPACE: "space",
  EXTERNAL: "external",
  NONE: "none",
} as const;
export type KnowledgeSource =
  (typeof KnowledgeSource)[keyof typeof KnowledgeSource];

export const SearchVisibility = {
  PUBLIC: "PUBLIC",
  ACCOUNT: "ACCOUNT",
  HIDDEN: "HIDDEN",
} as const;
export type SearchVisibility =
  (typeof SearchVisibility)[keyof typeof SearchVisibility];

export type KnowledgePostInit = { title: string; description: string };

export type VirtualContributorInit = {
  displayName: string;
  tagline?: string;
  description?: string;
  /** A row of Phoenix's `ai_engine` (config.aiEngines): expert (default), guidance, generic, openai-assistant, libra-flow. */
  engine?: string;
  /** `owned` (default) gives the agent its own knowledge base; `space` needs `knowledge`. */
  knowledgeSource?: KnowledgeSource;
  /** The space the agent answers from; only with `knowledgeSource: 'space'`. */
  knowledge?: string;
  /** Text posts the knowledge base starts with; only with `knowledgeSource: 'owned'`. */
  posts?: KnowledgePostInit[];
};

/** A text post of an agent's knowledge base, as the client's creation wizard sends it (useVcCreationWizard.ts). */
const knowledgePostBlueprint = (post: KnowledgePostInit): Blueprint => ({
  v: 1,
  root: "post",
  nodes: [
    {
      key: "post",
      type: "post",
      parent: null,
      attributes: [],
      profile: { display_name: post.title, description: post.description },
      data: {
        content_kind: "text",
        comments_enabled: false,
        settings: {},
        response_policy: {},
      },
    },
  ],
  choiceSets: [],
  labels: [],
  references: [],
  links: [],
  defaults: [],
  files: [],
  assets: {},
  artifacts: {},
  bindings: { assets: {}, documents: {} },
});

/**
 * The blueprint `createAgent` takes for a virtual contributor. The node's `data` must name an enabled `engine` and a
 * `knowledge_source` (probed 2026-12-07 on Phoenix 78226a9: empty `data` answers NOT_FOUND because the engine '' is no
 * `ai_engine` row; an unknown source answers VALIDATION). Shape: client-web
 * src/main/crdPages/topLevelPages/vcPages/creationWizard/useVcCreationWizard.ts.
 */
export const virtualContributorBlueprint = (
  init: VirtualContributorInit
): Blueprint => {
  const source = init.knowledgeSource ?? KnowledgeSource.OWNED;
  return {
    v: 1,
    root: "agent",
    nodes: [
      {
        key: "agent",
        parent: null,
        type: "virtual_contributor",
        attributes: [],
        profile: {
          display_name: init.displayName,
          ...(init.tagline !== undefined ? { tagline: init.tagline } : {}),
          ...(init.description !== undefined
            ? { description: init.description }
            : {}),
        },
        data: {
          engine: init.engine ?? "expert",
          knowledge_source: source,
          ...(init.knowledge !== undefined
            ? { knowledge: init.knowledge }
            : {}),
          ...(init.posts?.length
            ? { posts: init.posts.map(knowledgePostBlueprint) }
            : {}),
        },
      },
    ],
  };
};

export type CreatedVirtualContributor = {
  id: string;
  handle: string;
  url: string;
  displayName: string;
};

// `Agent.kind` is left out on purpose: Phoenix answers the whole node UNAVAILABLE when it is selected.
const CREATE_VIRTUAL_CONTRIBUTOR = `mutation CrudCreateAgent($account: UUID!, $blueprint: JSON!, $handle: String) {
  createAgent(account: $account, blueprint: $blueprint, handle: $handle) {
    node { id ... on Agent { handle url about { displayName } } }
    omissions { path code }
  }
}`;

type CreateAgentData = {
  createAgent: {
    node: {
      id: string;
      handle?: string;
      url?: string | null;
      about?: { displayName: string } | null;
    };
    omissions: { path: string; code: string }[];
  };
};

/**
 * Creates a virtual contributor on `account` as `actor` (the account's host, or a platform admin). The account needs
 * the `account-virtual-contributor` entitlement (a plan with VC slots) unless the actor is a licence manager.
 * A new agent is listed, with search visibility ACCOUNT.
 */
export const createVirtualContributor = (
  account: string,
  init: VirtualContributorInit,
  actor: GraphqlActor,
  handle?: string
): Promise<GraphqlResult<CreateAgentData>> =>
  execute<
    CreateAgentData,
    { account: string; blueprint: Blueprint; handle?: string }
  >(
    CREATE_VIRTUAL_CONTRIBUTOR,
    { account, blueprint: virtualContributorBlueprint(init), handle },
    actor
  );

/** `createVirtualContributor` for set-up code: the created agent, or a thrown error naming the refusal. */
export const createVirtualContributorOrFail = async (
  account: string,
  init: VirtualContributorInit,
  actor: GraphqlActor,
  handle?: string
): Promise<CreatedVirtualContributor> => {
  const node = unwrap(
    await createVirtualContributor(account, init, actor, handle),
    `createAgent(${init.displayName})`
  ).createAgent.node;
  return {
    id: node.id,
    handle: node.handle ?? "",
    url: node.url ?? "",
    displayName: node.about?.displayName ?? "",
  };
};

const UPDATE_AGENT = `mutation CrudUpdateAgent($id: UUID!, $listed: Boolean, $searchVisibility: SearchVisibility) {
  updateAgent(id: $id, listed: $listed, searchVisibility: $searchVisibility) { id listed searchVisibility }
}`;

type UpdateAgentData = {
  updateAgent: {
    id: string;
    listed: boolean;
    searchVisibility: SearchVisibility;
  };
};

/** Sets an agent's discovery: store listing and search visibility. */
export const updateVirtualContributorDiscovery = (
  id: string,
  changes: { listed?: boolean; searchVisibility?: SearchVisibility },
  actor: GraphqlActor
): Promise<GraphqlResult<UpdateAgentData>> =>
  execute<
    UpdateAgentData,
    { id: string; listed?: boolean; searchVisibility?: SearchVisibility }
  >(UPDATE_AGENT, { id, ...changes }, actor);

export type VirtualContributorRead = {
  node: {
    id: string;
    handle: string;
    url: string | null;
    about: {
      displayName: string;
      tagline: string | null;
      description: string | null;
    } | null;
    listed: boolean;
    searchVisibility: SearchVisibility;
    knowledgeKind: string | null;
    engine: { name: string } | null;
    account: { id: string; host: { id: string } | null } | null;
    settings: Record<string, unknown> | null;
    memberships: { space: { id: string } }[];
  } | null;
};

const VIRTUAL_CONTRIBUTOR = `query CrudAgent($id: UUID!) {
  node(id: $id) {
    id
    ... on Agent {
      handle url
      about { displayName tagline description }
      listed searchVisibility knowledgeKind
      engine { name }
      account { id host { id } }
      settings
      memberships { space { id } }
    }
  }
}`;

/** A virtual contributor as `actor` reads it: profile, discovery, engine, host account and space memberships. */
export const readVirtualContributor = (
  id: string,
  actor: GraphqlActor
): Promise<GraphqlResult<VirtualContributorRead>> =>
  execute<VirtualContributorRead, { id: string }>(
    VIRTUAL_CONTRIBUTOR,
    { id },
    actor
  );

export type KnowledgeBaseRead = {
  subtree: {
    edges: {
      node: { id: string; entityType: string; privileges?: string[] };
    }[];
  };
};

const KNOWLEDGE_BASE = `query CrudAgentKnowledgeBase($id: UUID!) {
  subtree(root: $id, maxDepth: 1, types: ["knowledge_base"], first: 1) {
    edges { node { id entityType ... on GenericNode { privileges } } }
  }
}`;

/**
 * The knowledge base under an agent as `actor` reads it (the client's V2VcOwnedKnowledge): its id, the parent of the
 * knowledge posts, and the reader's privileges on it. No edge when the reader may not read it.
 */
export const readKnowledgeBase = (
  agentId: string,
  actor: GraphqlActor
): Promise<GraphqlResult<KnowledgeBaseRead>> =>
  execute<KnowledgeBaseRead, { id: string }>(
    KNOWLEDGE_BASE,
    { id: agentId },
    actor
  );

export type RouteRead = {
  resolve: {
    state: "OK" | "NOT_FOUND" | "FORBIDDEN";
    node: { id: string; entityType: string } | null;
  };
};

const ROUTE = `query CrudRoute($url: String!) {
  resolve(url: $url) { state node { id entityType } }
}`;

/** What a client URL (`/organization/<handle>`, `/vc/<handle>`, `/user/<handle>`) resolves to for `actor`. */
export const readRoute = (
  url: string,
  actor: GraphqlActor
): Promise<GraphqlResult<RouteRead>> =>
  execute<RouteRead, { url: string }>(ROUTE, { url }, actor);
