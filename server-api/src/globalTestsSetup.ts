import { closeHarnessDb, LogManager, testConfig, TestUserManager } from '@alkemio/tests-lib';

/**
 * Provisions every harness persona on the Phoenix stack once per run: registered and verified through Kratos when
 * missing, signed in, platform roles set, the harness plan granted to the personas that create spaces
 * (@alkemio/tests-lib TestUserManager). Each test worker then reuses the same identities and signs in on first use.
 */
export default async function setup() {
  // Guard against duplicate invocations when Vitest projects inherit globalSetup from the root config.
   
  if ((globalThis as any).__alkemioGlobalSetupDone) return;
   
  (globalThis as any).__alkemioGlobalSetupDone = true;

  LogManager.getLogger().info(`[globalSetup] Phoenix stack ${testConfig.baseUrl} — provisioning personas…`);
  const personas = await TestUserManager.ensure();
  LogManager.getLogger().info(`[globalSetup] ${personas.length} personas ready`);
  await closeHarnessDb();

  return () => {
    LogManager.getLogger().info('Global teardown complete');
  };
}
