import type { TestProject } from 'vitest/node';
import {
  ensureVerifiedIdentity,
  execute,
  readPlatformConfig,
  readViewer,
  registerTestUser,
  setPlatformRoles,
  setSetting,
  TestUser,
  TestUserManager,
} from '@alkemio/tests-lib';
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
 * Platform Spaces Reader may only be held by an account marked as a service profile (setting `core.service_profile`).
 * The set-up first tries the designed route on a fresh user: the admin persona (a roles-admin) writes the marker, then
 * grants the role.
 *
 * PHOENIX DEFECT (seen 2026-12-08 on develop d455e66, first seen 2026-12-03): the marker cannot be written through the
 * API. `setSettings(<user>, "core", "service_profile", true)` answers FORBIDDEN to every caller, the admin persona and a
 * single-role roles-admin included, although `viewer.platformPrivileges` of both list SET_SERVICE_PROFILE: the write
 * demands the privilege on the USER node, while it is granted on the platform (Phoenix's own
 * specs/000-domain-model/extensibility.md:130 says it is "checked on the platform"). The new `setAttribute` serves
 * `core.platform_settings` only and answers UNAVAILABLE for this setting. So `setPlatformRoles(<user>,
 * ["spaces-reader"])` stays VALIDATION "invalid" for any user made through the API.
 *
 * Fallback, so that the role is still tested: Phoenix seeds one service account at boot that holds exactly this role,
 * `spaces-reader@alkem.io` (internal/bootstrap/catalog.gen.go: Service: true, PlatformRoles: ["spaces-reader"]). The
 * set-up gives it a login (a verified identity for that address, as the harness does for `admin@alkem.io`) and uses it
 * as the role user after checking that it holds `spaces-reader` and nothing else. It is shared by every run and never
 * changed: no role is granted to it or taken from it. Only when that fails too is the role recorded in `unseeded` and
 * its cases skipped.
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
    if (--shared.users !== 0) return;
    globals[SHARED] = undefined;
    await releaseRoleUsers(await shared.prepared);
  };
}

/**
 * Takes the role back from every user this run seeded. Left in place they pile up run after run (21 roles-admins
 * were counted on 2026-12-08) and each of them is then mailed every sign-up, role change and public space of every
 * later run. The boot-seeded Spaces Reader account is not ours and is left alone.
 */
const releaseRoleUsers = async (run: RunContext): Promise<void> => {
  const ours = PLATFORM_ROLES.filter(role => run.emails[role] && run.emails[role] !== SEEDED_SPACES_READER);
  const left = await Promise.all(
    ours.map(async role => ((await setPlatformRoles(run.userIds[role], [], TestUser.GLOBAL_ADMIN)).error ? role : undefined))
  );
  const failed = left.filter(Boolean);
  if (failed.length) log(`roles not released: ${failed.join(', ')}`);
};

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
    if (role === 'PLATFORM_SPACES_READER') {
      const marked = await setSetting(user.id, 'core', 'service_profile', true, TestUser.GLOBAL_ADMIN);
      if (marked.error) log(`${role}: service-profile marker not written (${codes(marked.error)})`);
    }
    const granted = await setPlatformRoles(user.id, [slug], TestUser.GLOBAL_ADMIN);
    if (granted.error) {
      const refusal = codes(granted.error);
      const seeded = role === 'PLATFORM_SPACES_READER' ? await seededServiceAccount(slug) : undefined;
      if (seeded?.id) {
        log(`${role}: a fresh user cannot hold it (${refusal}); using the boot-seeded service account ${SEEDED_SPACES_READER}`);
        userIds[role] = seeded.id;
        emails[role] = SEEDED_SPACES_READER;
        continue;
      }
      unseeded[role] = seeded ? `${refusal}; boot-seeded account: ${seeded.problem}` : refusal;
      log(`${role}: not seeded (${unseeded[role]})`);
      continue;
    }
    emails[role] = user.email;
  }

  const fixtures = { A8: await buildFixtures(runId) };
  log(`ready in ${Math.round((Date.now() - started) / 1000)}s`);
  return { runId, tokens, userIds, emails, unseeded, bootstrapToken: '', fixtures };
};

const codes = (error: { errors: { code?: string; message: string }[] }): string =>
  error.errors.map(e => `${e.code}: ${e.message}`).join('; ');

/** The service account Phoenix seeds at boot with the spaces-reader role (internal/bootstrap/catalog.gen.go). */
const SEEDED_SPACES_READER = 'spaces-reader@alkem.io';

/** Signs the boot-seeded service account in; usable only when it holds exactly `slug`. */
const seededServiceAccount = async (slug: string): Promise<{ id?: string; problem?: string }> => {
  try {
    await ensureVerifiedIdentity(SEEDED_SPACES_READER, { first: 'spaces', last: 'reader' });
    const viewer = await readViewer({ email: SEEDED_SPACES_READER });
    if (viewer.error) return { problem: codes(viewer.error) };
    const roles = viewer.data.viewer.platformRoles;
    if (roles.length !== 1 || roles[0] !== slug) return { problem: `holds [${roles.join(', ')}], expected [${slug}]` };
    return { id: viewer.data.viewer.id };
  } catch (error) {
    return { problem: String(error).slice(0, 200) };
  }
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
