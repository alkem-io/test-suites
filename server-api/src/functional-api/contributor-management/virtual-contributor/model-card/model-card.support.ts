import { execute, type GraphqlActor } from '@alkemio/tests-lib';

export type Engine = {
  name: string;
  displayName: string | null;
  enabled: boolean;
  isExternal: boolean | null;
  isUsingOpenWeightsModel: boolean | null;
  isInteractionDataUsedForTraining: boolean | null;
  areAnswersRestrictedToBodyOfKnowledge: string | null;
  canAccessWebWhenAnswering: boolean | null;
  hostingLocation: string | null;
  additionalTechnicalDetails: string | null;
};

const ENGINE_FIELDS =
  'name displayName enabled isExternal isUsingOpenWeightsModel isInteractionDataUsedForTraining areAnswersRestrictedToBodyOfKnowledge canAccessWebWhenAnswering hostingLocation additionalTechnicalDetails';

/** The engines the platform offers, as anybody reads them. */
export const platformEngines = async (actor: GraphqlActor = 'anonymous'): Promise<Engine[]> => {
  const res = await execute<any, any>(`query PlatformEngines { config { aiEngines { ${ENGINE_FIELDS} } } }` as any, {}, actor);
  if (res.error) throw new Error(`aiEngines: ${JSON.stringify(res.error)}`);
  return res.data.config.aiEngines;
};

export type ModelCard = {
  spaceUsage: { modelCardEntry: string; flags: { name: string; enabled: boolean }[] }[] | null;
  aiEngine: Engine | null;
  monitoring: { isUsageMonitoredByAlkemio: boolean } | null;
};

const CARD = `query VcModelCard($id: UUID!) {
  node(id: $id) { ... on Agent {
    engine { name }
    modelCard {
      spaceUsage { modelCardEntry flags { name enabled } }
      aiEngine { ${ENGINE_FIELDS} }
      monitoring { isUsageMonitoredByAlkemio }
    }
  } }
}`;

/** The engine and the model card of a virtual contributor as `actor` reads them (both null when not shown). */
export const cardOf = async (id: string, actor: GraphqlActor): Promise<{ engine: string | null; card: ModelCard | null }> => {
  const res = await execute<any, any>(CARD as any, { id }, actor);
  if (res.error) throw new Error(`model card: ${JSON.stringify(res.error)}`);
  return { engine: res.data.node.engine?.name ?? null, card: res.data.node.modelCard ?? null };
};
