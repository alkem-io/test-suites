import { Pool, type QueryResultRow } from 'pg';
import { testConfig } from '../config/config';
import { assertLoopbackInternal } from '../config/loopback-guard';
import { LogManager } from '../utils/LogManager';

/**
 * Direct PostgreSQL access to the Phoenix stack's `alkemio` database, for setup Phoenix serves no mutation for
 * yet, and for assertions with no GraphQL surface. Confined to loopback (`assertLoopbackInternal`).
 *
 * Every use names the missing API in its doc comment, so it can be replaced when Phoenix serves it.
 */
let pool: Pool | undefined;

const getPool = (): Pool => {
  if (!pool) {
    const { host, port, database, user, password } = testConfig.postgres;
    assertLoopbackInternal('Harness Postgres (POSTGRES_HOST)', { host });
    pool = new Pool({
      host,
      port,
      database,
      user,
      password: password || undefined,
      max: 4,
      connectionTimeoutMillis: 5_000,
      statement_timeout: 60_000,
    });
    pool.on('error', error => LogManager.getLogger().error(`[harness-db] idle client error: ${String(error)}`));
  }
  return pool;
};

export const queryHarnessDb = async <T extends QueryResultRow = QueryResultRow>(
  text: string,
  params?: unknown[],
): Promise<T[]> => (await getPool().query<T>(text, params)).rows;

export const closeHarnessDb = async (): Promise<void> => {
  const current = pool;
  pool = undefined;
  await current?.end();
};

/** The harness's own account plan: high limits so a run never exhausts the space slots (most files leave their spaces behind). */
export const HARNESS_ACCOUNT_PLAN = 'QA_HARNESS_ACCOUNT';

const HARNESS_ENTITLEMENTS: Record<string, number> = {
  'account-space-free': 100_000,
  'account-virtual-contributor': 1_000,
  'account-innovation-pack': 1_000,
  'account-innovation-hub': 100,
  'account-ai-assistant-tokens-month': 10_000_000,
};

/**
 * Gives an account the harness plan, so its admins may create spaces, packs and VCs.
 *
 * Why SQL: `assignPlan`/`upsertPlan` exist in the schema but core does not mount the plan-write service
 * (`assignPlan` answers UNAVAILABLE), and a fresh account has no plan with space slots. Phoenix's own tests
 * insert `plan_assignment` the same way (internal/adapter/postgres/licensing_admission_test.go). Idempotent.
 */
export const grantHarnessAccountPlan = async (accountId: string): Promise<void> => {
  // No ON CONFLICT DO UPDATE: license_plan has a BEFORE UPDATE lock trigger.
  await queryHarnessDb(
    `INSERT INTO license_plan(name, scope, tier, sort_order) VALUES ($1, 'account', 'qa', 9999)
     ON CONFLICT (name) DO NOTHING`,
    [HARNESS_ACCOUNT_PLAN],
  );
  const [plan] = await queryHarnessDb<{ id: string }>(`SELECT id FROM license_plan WHERE name = $1`, [HARNESS_ACCOUNT_PLAN]);
  for (const [entitlement, quantity] of Object.entries(HARNESS_ENTITLEMENTS)) {
    await queryHarnessDb(
      `INSERT INTO plan_entitlement(plan_id, entitlement, quantity) VALUES ($1, $2, $3)
       ON CONFLICT (plan_id, entitlement) DO NOTHING`,
      [plan.id, entitlement, quantity],
    );
  }
  await queryHarnessDb(
    `INSERT INTO plan_assignment(plan_id, target_entity_id)
     SELECT $1, $2 WHERE NOT EXISTS (SELECT 1 FROM plan_assignment WHERE plan_id = $1 AND target_entity_id = $2)`,
    [plan.id, accountId],
  );
};
