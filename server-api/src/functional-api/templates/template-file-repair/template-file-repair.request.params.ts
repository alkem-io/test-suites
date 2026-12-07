 
import type { GraphqlActor } from '@alkemio/tests-lib';
import { phoenixGap } from '../phoenix-templates.helpers';

/**
 * PHOENIX GAP: Phoenix serves no `adminRepairTemplateFiles` (no repair mutation in
 * phoenix/internal/adapter/graphql/schema; admin.graphql has none). Kept so the spec keeps its shape.
 */
export type GraphqlErrorShape = { message: string; code?: string };
export type RepairCaller = GraphqlActor;

export const adminRepairTemplateFiles = async (_dryRun: boolean | undefined, _caller: RepairCaller) =>
  phoenixGap('adminRepairTemplateFiles');
