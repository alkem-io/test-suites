import type { TestProject } from 'vitest/node';

/**
 * Once per run: clear the login proxy's per-address counters, seed the
 * single-role users the reset and rule cases act as, mint the global admin's
 * token (platform CREATE, which no single platform role holds), and clear
 * again — their
 * sign-ins pass the proxy from the runner's address, and a successful sign-in
 * no longer clears it. Every case clears again in its own `beforeEach`, and the
 * run clears once more when it ends: its sign-ins leave the runner's address
 * counted, and the next suite on the same stack signs in from it too.
 */
export type SecondFactorRunContext = {
  tokens: {
    support: string;
    usersAdmin: string;
    settingsAdmin: string;
    globalAdmin: string;
  };
};

declare module 'vitest' {
  export interface ProvidedContext {
    secondFactor: SecondFactorRunContext;
  }
}

// PHOENIX GAP: Phoenix has no second factor, so every file of this project is skipped and the setup seeds
// nothing (the legacy setup saved the platform rule, cleared the login proxy's per-address counters and seeded
// single-role bearer tokens — none of which Phoenix has).
export default async function setup(project: TestProject) {
  project.provide('secondFactor', {
    tokens: { support: '', usersAdmin: '', settingsAdmin: '', globalAdmin: '' },
  });
}
