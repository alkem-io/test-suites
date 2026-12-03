import type { TestProject } from 'vitest/node';
import { execute, readPlatformConfig, registerTestUser, setPlatformRoles, TestUser, TestUserManager } from '@alkemio/tests-lib';
import { TestScenarioFactory, SpacePrivacyMode } from '@alkemio/tests-lib/legacy/scenario';
import { PLATFORM_ROLES } from '../capabilities.data';
import type { PlatformRole } from '../capabilities.data';
import { phoenixPlatformRole } from '../../platform/authorization-platform-mutation';
import type { RunContext } from './types';

/**
 * Project-level globalSetup for `platform-roles` — runs ONCE per run, in the main process.
 *
 * Phoenix: seeds one run-unique single-role user per platform role — a throwaway Kratos registration
 * (`registerTestUser`) granted exactly its role by the admin persona (a roles-admin) through `setPlatformRoles`.
 * The role users sign in by email (cookie sessions); there are no bearer tokens.
 *
 * Fixtures (`fixtures.A8`, plain JSON, see `PhoenixFixtures`): two PRIVATE spaces made by the admin persona — one
 * with a post collection (content targets for A8/A17), one with the support flag `allow_platform_support_as_admin`
 * on (A15) — plus the platform id and the forum category discussions are created in (`other`).
 *
 * PHOENIX DEFECT: Platform Spaces Reader may only be granted to an account marked as a service profile. The marker
 * exists (setting `core.service_profile`, write privilege SET_SERVICE_PROFILE, which a roles-admin's
 * `viewer.platformPrivileges` lists), but `setSettings(<user>, "core", "service_profile", true)` answers FORBIDDEN to
 * a fresh roles-admin and to the admin persona, so `setPlatformRoles(<user>, ["spaces-reader"])` stays VALIDATION
 * "invalid" (reproduced 2026-12-03). That role is recorded in `unseeded` and its cases are skipped.
 */

const log = (message: string): void => console.log(`[platform-roles setup] ${message}`);

const SHARED = '__alkemioPlatformRolesRun';
type Shared = { prepared: Promise<RunContext>; users: number };

export default async function setup(project: TestProject) {
  const globals = globalThis as unknown as Record<string, Shared | undefined>;
  const shared = (globals[SHARED] ??= { prepared: prepare(), users: 0 });
  shared.users++;
  project.provide('platformRoles', await shared.prepared);
  return async () => {
    if (--shared.users === 0) globals[SHARED] = undefined;
  };
}

const prepare = async (): Promise<RunContext> => {
  const started = Date.now();
  const runId = Date.now().toString(36);
  await TestUserManager.user(TestUser.GLOBAL_ADMIN);

  const tokens = {} as Record<PlatformRole, string>;
  const userIds = {} as Record<PlatformRole, string>;
  const emails: RunContext['emails'] = {};
  const unseeded: RunContext['unseeded'] = {};

  // Kratos registration flows interfere when run concurrently: one at a time.
  for (const role of PLATFORM_ROLES) {
    const slug = phoenixPlatformRole(role);
    const user = await registerTestUser({ prefix: `pr-${runId}-${slug}`, name: { first: 'role', last: slug } });
    tokens[role] = '';
    userIds[role] = user.id;
    const granted = await setPlatformRoles(user.id, [slug], TestUser.GLOBAL_ADMIN);
    if (granted.error) {
      unseeded[role] = granted.error.errors.map(e => `${e.code}: ${e.message}`).join('; ');
      log(`${role}: not seeded (${unseeded[role]})`);
      continue;
    }
    emails[role] = user.email;
  }

  const fixtures = { A8: await buildFixtures(runId) };
  log(`ready in ${Math.round((Date.now() - started) / 1000)}s`);
  return { runId, tokens, userIds, emails, unseeded, bootstrapToken: '', fixtures };
};

export type PhoenixFixtures = {
  platformId: string;
  spaceId: string;
  spaceHandle: string;
  collectionId: string;
  flaggedSpaceId: string;
  forumCategoryId: string;
};

/** The `other` forum category (fixed id, seeded with the platform). */
const FORUM_CATEGORY_OTHER = '00000000-0000-0000-0000-000000000037';

const buildFixtures = async (runId: string): Promise<PhoenixFixtures> => {
  const config = await readPlatformConfig(TestUser.GLOBAL_ADMIN);
  if (config.error) throw new Error(`set-up: config: ${JSON.stringify(config.error)}`);
  const content = await TestScenarioFactory.createBaseScenario({
    name: `pr-${runId}-content`,
    space: {
      collaboration: { addPostCollectionCallout: true, addTutorialCallouts: false },
      settings: { privacy: { mode: SpacePrivacyMode.Private } },
    },
  });
  const flagged = await TestScenarioFactory.createBaseScenario({
    name: `pr-${runId}-support`,
    space: { settings: { privacy: { mode: SpacePrivacyMode.Private } } },
  });
  const flag = await execute(
    'mutation($id: UUID!) { updateSpace(id: $id, settings: { allow_platform_support_as_admin: true }) { id } }',
    { id: flagged.space.id },
    TestUser.GLOBAL_ADMIN
  );
  if (flag.error) throw new Error(`set-up: support flag: ${JSON.stringify(flag.error)}`);
  return {
    platformId: config.data.config.platformId,
    spaceId: content.space.id,
    spaceHandle: content.space.nameId,
    collectionId: content.space.collaboration.calloutPostCollectionId,
    flaggedSpaceId: flagged.space.id,
    forumCategoryId: FORUM_CATEGORY_OTHER,
  };
};
