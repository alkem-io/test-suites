import WebSocket from 'ws';
import { LogManager } from '@alkemio/tests-lib';
import './utils/array.matcher';
import { releasePlatformUsers } from './functional-api/_support/platform-users';

// define websocket as a global, because it will fail with ReferenceError: WebSocket is not defined
 
(globalThis as any).WebSocket = WebSocket;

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
