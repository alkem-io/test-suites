import type { TestProject } from 'vitest/node';
import { PlatformRole, registerTestUser, setPlatformRoles, TestUser, TestUserManager } from '@alkemio/tests-lib';
import { readSecondFactorRequirement, setPlatformRule } from './graphql';

/**
 * Once per run: seed the single-role users the reset, rule and audit cases act as — a throwaway registration each,
 * granted exactly its role by the admin persona — and note whether the platform rule is on. When the run ends, the
 * roles are taken back (a role holder left behind is mailed every sign-up and role change of every later run), and a
 * platform rule the run found off and left on is switched off again.
 *
 * Phoenix serves no bearer tokens: the role users sign in by address (cookie sessions) in the worker that uses them.
 */
export type RoleUser = { id: string; email: string };

export type SecondFactorRunContext = {
  users: {
    support: RoleUser;
    usersAdmin: RoleUser;
    settingsAdmin: RoleUser;
    auditReader: RoleUser;
  };
};

declare module 'vitest' {
  export interface ProvidedContext {
    secondFactor: SecondFactorRunContext;
  }
}

const ROLES = {
  support: PlatformRole.SUPPORT,
  usersAdmin: PlatformRole.USERS_ADMIN,
  settingsAdmin: PlatformRole.SETTINGS_ADMIN,
  auditReader: PlatformRole.AUDIT_READER,
} as const;

export default async function setup(project: TestProject) {
  await TestUserManager.user(TestUser.GLOBAL_ADMIN);
  const runId = Date.now().toString(36);
  const users = {} as SecondFactorRunContext['users'];
  let settingsAdminSession: Awaited<ReturnType<typeof registerTestUser>>['session'] | undefined;
  // Kratos registration flows interfere when run concurrently: one at a time.
  for (const [key, role] of Object.entries(ROLES) as [keyof typeof ROLES, string][]) {
    const user = await registerTestUser({ prefix: `sf-${runId}-${role}`, name: { first: 'role', last: role } });
    const granted = await setPlatformRoles(user.id, [role], TestUser.GLOBAL_ADMIN);
    if (granted.error) throw new Error(`second-factor: grant ${role} failed: ${JSON.stringify(granted.error)}`);
    users[key] = { id: user.id, email: user.email };
    if (key === 'settingsAdmin') settingsAdminSession = user.session;
  }
  const settingsAdmin = { session: settingsAdminSession! };
  // The platform rule covers every holder of a platform role: the Settings Admin reads it on itself.
  const ruleOn = async (): Promise<boolean> => {
    const answer = await readSecondFactorRequirement(settingsAdmin);
    const covered = answer.body.data?.viewer.secondFactorRequirement.covered;
    if (typeof covered !== 'boolean') throw new Error(`second-factor: the platform rule could not be read: ${answer.raw}`);
    return covered;
  };
  const ruleAtStart = await ruleOn();
  project.provide('secondFactor', { users });

  return async () => {
    // The rule case switches the platform rule off again in its own `finally`; a worker killed before then leaves it
    // on, with a deadline for every platform-role holder.
    let leftOn = false;
    try {
      leftOn = !ruleAtStart && (await ruleOn());
      if (leftOn) await setPlatformRule(false, settingsAdmin);
    } finally {
      await Promise.all(
        Object.values(users).map(user => setPlatformRoles(user.id, [], TestUser.GLOBAL_ADMIN).catch(() => undefined))
      );
    }
    if (leftOn) {
      throw new Error('second-factor: the run ended with the platform rule on, which it found off; it was switched off');
    }
  };
}
