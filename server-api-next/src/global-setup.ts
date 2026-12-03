import type { TestProject } from 'vitest/node';
import { type Account, ACCOUNTS, loadConfig } from './config';
import { signIn } from './session';

declare module 'vitest' {
  export interface ProvidedContext {
    baseUrl: string;
    fixtureSpaceUrl: string;
    fixtureOrgHandle: string;
    cookies: Record<Account, string>;
    emails: Record<Account, string>;
  }
}

/** Signs each account in once per run; the specs receive the session cookies through `inject`. */
export default async function setup(project: TestProject): Promise<void> {
  const config = loadConfig();
  const started = Date.now();
  // One after another, not in parallel: the server has a login back-off per address.
  const cookies = {} as Record<Account, string>;
  for (const account of ACCOUNTS) {
    cookies[account] = await signIn(config.baseUrl, config.sessionCookie, config.emails[account], config.password);
  }
  console.log(
    `[server-api-next] ${config.baseUrl}: ${ACCOUNTS.length} accounts signed in over HTTP in ${Date.now() - started} ms`
  );
  project.provide('baseUrl', config.baseUrl);
  project.provide('fixtureSpaceUrl', config.fixtureSpaceUrl);
  project.provide('fixtureOrgHandle', config.fixtureOrgHandle);
  project.provide('cookies', cookies);
  project.provide('emails', config.emails);
}
