import type { TestProject } from 'vitest/node';
import { type Account, loadConfig } from './config';
import { signIn } from './session';

declare module 'vitest' {
  export interface ProvidedContext {
    baseUrl: string;
    fixtureSpaceUrl: string;
    cookies: Record<Account, string>;
    emails: Record<Account, string>;
  }
}

/** Signs each account in once per run; the specs receive the session cookies through `inject`. */
export default async function setup(project: TestProject): Promise<void> {
  const config = loadConfig();
  const started = Date.now();
  const cookies = {
    spaceAdmin: await signIn(config.baseUrl, config.sessionCookie, config.emails.spaceAdmin, config.password),
    spaceMember: await signIn(config.baseUrl, config.sessionCookie, config.emails.spaceMember, config.password),
  };
  console.log(`[server-api-next] ${config.baseUrl}: 2 accounts signed in over HTTP in ${Date.now() - started} ms`);
  project.provide('baseUrl', config.baseUrl);
  project.provide('fixtureSpaceUrl', config.fixtureSpaceUrl);
  project.provide('cookies', cookies);
  project.provide('emails', config.emails);
}
