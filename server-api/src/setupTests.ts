import WebSocket from 'ws';
import { deleteCreatedSpaces, keepCreatedSpaces, LogManager, TestUser, trackCreatedSpaces } from '@alkemio/tests-lib';
import { TestScenarioFactory } from '@alkemio/tests-lib/legacy/scenario';
import './utils/array.matcher';
import { releasePlatformUsers } from './functional-api/_support/platform-users';

// define websocket as a global, because it will fail with ReferenceError: WebSocket is not defined
 
(globalThis as any).WebSocket = WebSocket;

// A file's Spaces are deleted when it ends (below; `cleanUpBaseScenario` deletes the scenario's own tree earlier).
// KEEP_SCENARIO_SPACES=true leaves every Space in place, to look at what a failed case left behind.
const deleteSpaces = process.env.KEEP_SCENARIO_SPACES !== 'true';
TestScenarioFactory.deleteSpacesOnCleanUp = deleteSpaces;
trackCreatedSpaces(true);

beforeAll(() => {
  // In Vitest setupFiles, expect.getState().testPath may not be populated
  // before tests are collected. Use the worker's filepath as a reliable fallback.
  const testFileName =
    expect.getState()?.testPath ??
     
    (globalThis as any).__vitest_worker__?.filepath ??
    'Unknown Test Suite';
  LogManager.getLogger().info(`Starting test suite: ${testFileName}`);
});

// Platform roles given to throwaway users are taken back when the file ends (see platform-users.ts for why).
afterAll(async () => {
  await releasePlatformUsers();
});

// Every Space a file created through the lib's `createSpace` (scenarios, `newSpace`, subspaces: all of them go
// through it) is deleted when the file ends, as the platform admin, subspaces first. This hook is registered before
// the file's own, so it runs after them. It never fails a file: what stays is a warning in server-api-warnings.log,
// and server-api-info.log has the count per file. A fixture that must outlive its file is taken out with
// `keepSpace(id)`. The platform-roles files share fixture Spaces through module-level variables (one worker runs
// many files: `isolate: false`), so nothing they create is deleted here.
afterAll(async () => {
  const file = String(expect.getState()?.testPath ?? (globalThis as any).__vitest_worker__?.filepath ?? '');
  const log = LogManager.getLogger();
  if (!deleteSpaces || file.includes('/platform-roles/')) {
    const kept = keepCreatedSpaces();
    if (kept.length > 0) log.info(`[spaces] ${file}: ${kept.length} space(s) left in place`);
    return;
  }
  const { deleted, failed } = await deleteCreatedSpaces(TestUser.GLOBAL_ADMIN);
  if (deleted.length > 0) log.info(`[spaces] ${file}: ${deleted.length} space(s) deleted`);
  if (failed.length > 0) {
    log.warn(`[spaces] ${file}: ${failed.length} space(s) stayed: ${failed.map(space => `${space.id} ${space.reason}`).join('; ')}`);
  }
}, 600_000);
