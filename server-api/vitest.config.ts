import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const resolve = (...segments: string[]) => path.resolve(__dirname, ...segments);

/**
 * Helper to define a named project. Each project:
 * - Inherits root config (plugins, environment, globals, timeout, setupFiles, reporters)
 * - Inherits globalSetup from root; the setup file guards against duplicate invocations
 */
// `exclude` is deliberately omitted from the returned test config when empty
// rather than set to `[]` — vitest project config REPLACES (not merges) an
// inherited `test.exclude`, so setting it unconditionally would silently
// drop vitest's own default excludes (`**/node_modules/**`, …) on every
// project that doesn't need one.
const project = (name: string, include: string[], exclude?: string[]) => ({
  extends: true as const,
  test: {
    name,
    include,
    ...(exclude && exclude.length > 0 ? { exclude } : {}),
  },
});

/**
 * Nightly files that pass only when no other file runs beside them. `test:nightly` runs everything one file at a
 * time, so there the list changes nothing; `test:nightly:parallel` runs the `nightly` project with several workers
 * and then these, one at a time.
 *
 *  - platform-admin-notification-routing: it reads who gets a push for a role change, and the platform's push
 *    limit per minute is shared, so other files' pushes empty the recipient list.
 *  - the two "join an organisation by e-mail domain" files: the join needs the platform to have taken over the new
 *    user's verified address, a background step that falls behind while other files register users (server-go#164).
 *    A join asked before that is refused, and the "join on registration" step can run after the test has switched
 *    the organisation's setting.
 */
const NIGHTLY_ALONE = [
  'src/functional-api/notifications/platform/platform-admin-notification-routing.it-spec.ts',
  'src/functional-api/contributor-management/organization/organization-settings.it-spec.ts',
  'src/functional-api/roleset/associates/organization-associate-join.it-spec.ts',
];

export default defineConfig({
  resolve: {
    alias: {
      '@generated': resolve('src/core/generated'),
      '@utils': resolve('src/utils'),
      '@common': resolve('src/common'),
      '@functional-api': resolve('src/functional-api'),
      '@src': resolve('src'),
      '@alkemio/tests-lib': resolve('../lib/src'),
    },
  },
  test: {
    environment: 'node',
    globals: true,
    pool: 'threads',

    isolate: false,
    testTimeout: 1_800_000, // 30 minutes — integration tests call remote APIs and create complex scenarios
    hookTimeout: 120_000, // beforeAll hooks create multiple entities via API, so they need more headroom
    globalSetup: './src/globalTestsSetup.ts',
    setupFiles: ['./src/setupTests.ts'],
    reporters: ['default', 'html'],
    outputFile: {
      html: './html-report/index.html',
    },
    projects: [
      project('account', ['src/functional-api/account/**/*.it-spec.ts']),
      project('activity-logs', [
        'src/functional-api/activity-logs/**/*.it-spec.ts',
      ]),
      project('callouts', ['src/functional-api/callout/**/*.it-spec.ts']),
      project('collabora', ['src/functional-api/collabora/**/*.it-spec.ts']),
      project('communication', [
        'src/functional-api/communications/**/*.it-spec.ts',
      ]),
      project('conversations', [
        'src/functional-api/communications/conversations/**/*.it-spec.ts',
      ]),
      project('configuration', [
        'src/functional-api/configuration/**/*.it-spec.ts',
      ]),
      project('contributor-management', [
        'src/functional-api/contributor-management/**/*.it-spec.ts',
      ]),
      project('documents', [
        'src/functional-api/integration/documents/**/*.it-spec.ts',
      ]),
      project('entitlements', [
        'src/functional-api/entitlements/**/*.it-spec.ts',
      ]),
      project('error-response', [
        'src/functional-api/error-response/**/*.it-spec.ts',
      ]),
      project('innovation-hub', [
        'src/functional-api/innovation-hub/**/*.it-spec.ts',
      ]),
      project('innovation', [
        'src/functional-api/innovation-pack/**/*.it-spec.ts',
      ]),
      project('integration', [
        'src/functional-api/integration/**/*.it-spec.ts',
      ]),
      project('journey', ['src/functional-api/journey/**/*.it-spec.ts']),
      project('lifecycle', [
        'src/functional-api/templates/innovation-flow/**/*.it-spec.ts',
      ]),
      project('lookup', ['src/functional-api/lookup/**/*.it-spec.ts']),
      project('notifications', [
        'src/functional-api/notifications/**/*.it-spec.ts',
      ]),
      project('notifications-callouts', [
        'src/functional-api/notifications/callouts/**/*.it-spec.ts',
      ]),
      project('notifications-callout-reactions', [
        'src/functional-api/notifications/callout-reactions/**/*.it-spec.ts',
      ]),
      project('notifications-community', [
        'src/functional-api/notifications/community/**/*.it-spec.ts',
      ]),
      // The chat-message files and the reactions file spend their time waiting for a digest or a window (about five
      // minutes a case). Each uses throwaway users of its own, so they run side by side: `test:notifications:waiting`
      // (measured 2026-12-14: 10 minutes against 27 one after the other, same results). Everything else under
      // notifications/ stays one file at a time: `test:notifications:rest`. `test:notifications` runs both.
      project('notifications-messaging', [
        'src/functional-api/notifications/messaging/**/*.it-spec.ts',
      ]),
      // server#6614 / #6637 — owned records are removed with their owner.
      project('orphan-free-deletion', [
        'src/functional-api/orphan-free-deletion/**/*.it-spec.ts',
      ]),
      project('organization', [
        'src/functional-api/contributor-management/organization/**/*.it-spec.ts',
      ]),
      project('pagination', ['src/functional-api/pagination/**/*.it-spec.ts']),
      project('platform', ['src/functional-api/platform/**/*.it-spec.ts']),
      project('preferences', [
        'src/functional-api/preferences/**/*.it-spec.ts',
      ]),
      project('roleset', ['src/functional-api/roleset/**/*.it-spec.ts']),
      project('search', ['src/functional-api/search/**/*.it-spec.ts']),
      project('storage', ['src/functional-api/storage/**/*.it-spec.ts']),
      project('subscriptions', [
        'src/functional-api/subscriptions/**/*.it-spec.ts',
      ]),
      project('templates', ['src/functional-api/templates/**/*.it-spec.ts']),
      project('visual', ['src/functional-api/visual/**/*.it-spec.ts']),
      project('calendar', ['src/functional-api/calendar/**/*.it-spec.ts']),
      project('push-notifications', [
        'src/functional-api/push-notifications/**/*.it-spec.ts',
      ]),
      // workspace#027 — platform roles: who can do what. Two SEQUENTIAL phases of
      // one invocation (`pnpm test:platform-roles`), sharing ONE project-level
      // globalSetup (role seeding + fixtures once per run):
      //   1. `platform-roles`       role files + read-only specs, in parallel
      //   2. `platform-roles-rules` rule specs — they register users and create
      //      organizations, heavy server-side work that pushed a role-file
      //      positive past the ~5 s request cutoff when run beside it.
      // Deliberately NOT part of `nightly`: they need a server running 027.
      // `platform-roles-exclusive` (platform-wide positives) is on demand only:
      // defined only when PLATFORM_ROLES_EXCLUSIVE is set, which only
      // `test:platform-roles:exclusive` does, so a bare `vitest run` never
      // strips every Roles Admin on whatever stack is configured.
      {
        extends: true as const,
        test: {
          name: 'platform-roles',
          include: [
            'src/functional-api/platform-roles/roles/**/*.it-spec.ts',
            'src/functional-api/platform-roles/coverage-guard.it-spec.ts',
            'src/functional-api/platform-roles/holder-lists.it-spec.ts',
            'src/functional-api/platform-roles/audit-trail.it-spec.ts',
          ],
          globalSetup: [
            './src/functional-api/platform-roles/_support/global-setup.ts',
          ],
          sequence: { groupOrder: 1 },
        },
      },
      {
        extends: true as const,
        test: {
          name: 'platform-roles-rules',
          include: [
            'src/functional-api/platform-roles/rules/**/*.it-spec.ts',
            'src/functional-api/platform-roles/role-integrity.it-spec.ts',
            'src/functional-api/platform-roles/audit-records.it-spec.ts',
          ],
          globalSetup: [
            './src/functional-api/platform-roles/_support/global-setup.ts',
          ],
          sequence: { groupOrder: 2 },
        },
      },
      ...(process.env.PLATFORM_ROLES_EXCLUSIVE
        ? [
            {
              extends: true as const,
              test: {
                name: 'platform-roles-exclusive',
                include: [
                  'src/functional-api/platform-roles/exclusive/**/*.it-spec.ts',
                ],
                globalSetup: [
                  './src/functional-api/platform-roles/_support/global-setup.ts',
                ],
                fileParallelism: false,
                sequence: { groupOrder: 3 },
              },
            },
          ]
        : []),
      // Second factor (Kratos MFA). On demand, never `nightly`: it needs a
      // stack booted with the feature's Kratos values, loopback Redis/Postgres
      // and the Kratos admin port. Files run one at a time because the rule
      // switches are platform-wide. `*.measure.ts` files are one-off
      // measurements, run by path (see their headers), never by this project.
      {
        extends: true as const,
        test: {
          name: 'second-factor',
          include: ['src/functional-api/second-factor/**/*.it-spec.ts'],
          // Below the live track's budget, so a hung case reports itself.
          testTimeout: 300_000,
          hookTimeout: 300_000,
          globalSetup: [
            './src/functional-api/second-factor/_support/global-setup.ts',
          ],
          fileParallelism: false,
          // Its files run last in a multi-project run: its cases clear the
          // per-address counters and count this address's sign-ins, so no
          // other project may sign in from the same address meanwhile. Its
          // global setup is not ordered: vitest runs every selected project's
          // setup before any file, which is why `test`, `test:watch` and
          // `test:debug` deselect this project and `second-factor-measure`
          // (`!second-factor*`), and only `test:second-factor` selects it.
          sequence: { groupOrder: 4 },
        },
      },
      // The second-factor one-off measurements, never a test run: each is run
      // once by naming its file (command in its header). Defined only when
      // SECOND_FACTOR_MEASURE is set, so a bare `vitest run` never sends their
      // hundred users and wrong codes at whatever stack is configured.
      ...(process.env.SECOND_FACTOR_MEASURE
        ? [
            {
              extends: true as const,
              test: {
                name: 'second-factor-measure',
                include: ['src/functional-api/second-factor/**/*.measure.ts'],
                testTimeout: 600_000,
                // The cleanup deletes a hundred users one by one.
                hookTimeout: 600_000,
                globalSetup: [
                  './src/functional-api/second-factor/_support/global-setup.ts',
                ],
                fileParallelism: false,
              },
            },
          ]
        : []),
      project('graphql-guard', [
        'src/functional-api/graphql-guard/**/*.it-spec.ts',
      ]),
      project('language', ['src/functional-api/language/**/*.it-spec.ts']),
      project(
        'nightly',
        [
          'src/functional-api/account/**/*.it-spec.ts',
          'src/functional-api/roleset/**/*.it-spec.ts',
          // Feature 061's own notification specs ONLY. The whole
          // `notifications/**` tree is 29 it-specs: four of them need
          // RABBITMQ_MANAGEMENT_* env that no workflow sets, and the
          // `messaging/**` ones fall back to PRODUCTION digest windows when
          // their nine env vars are unset — a single negative assertion there
          // costs ~61 minutes (see test-suites/CLAUDE.md). Widening the glob
          // to the tree would have made nightly red and hours long for
          // reasons unrelated to this feature.
          'src/functional-api/notifications/space/community/organization-invitations.it-spec.ts',
          'src/functional-api/notifications/space/community/application-approval-new-member.it-spec.ts',
          'src/functional-api/notifications/space/community/invitations.it-spec.ts',
          'src/functional-api/notifications/space/community/user-invitation-outcomes.it-spec.ts',
          // This organization-associates notification spec, same rationale as
          // above. Its one push-emit case skips itself where the RabbitMQ
          // management API is not configured (`rabbitMqManagementConfigured`),
          // and the loopback-Postgres cases under `roleset/associates/**` and
          // `contributor-management/organization/**` do the same on
          // `harnessPostgresConfigured` — so these files run nightly minus
          // exactly the cases the remote cluster cannot serve.
          'src/functional-api/notifications/organization/associates.it-spec.ts',
          // workspace#080 Form response notifications, same rationale: its one
          // push case skips itself without the RabbitMQ management API.
          'src/functional-api/notifications/space/collaboration/form-response.it-spec.ts',
          // Collaboration notifications written 2026-12-10 against server-go's
          // handlers: callout published, comments, contributions (posts and
          // whiteboards). The callout-reactions file is left out on purpose:
          // one of its cases waits out the 300 s e-mail window.
          'src/functional-api/notifications/space/collaboration/callouts.it-spec.ts',
          'src/functional-api/notifications/space/collaboration/callout-comments.it-spec.ts',
          'src/functional-api/notifications/space/collaboration/posts-comment.it-spec.ts',
          'src/functional-api/notifications/space/collaboration/post-contribution.it-spec.ts',
          'src/functional-api/notifications/space/collaboration/wb-contributions.it-spec.ts',
          // Applications, joins, organisation mention and message, written the
          // same day. forum-discussions stays out: every discussion it creates
          // mails every user on the environment.
          'src/functional-api/notifications/space/community/application.it-spec.ts',
          'src/functional-api/notifications/space/community/join-community.it-spec.ts',
          'src/functional-api/notifications/organization/mention-organization.it-spec.ts',
          'src/functional-api/notifications/organization/user-to-organization.it-spec.ts',
          'src/functional-api/notifications/organization/associate-email-invitation.it-spec.ts',
          // workspace#065: the live twin of the platform-admin routing table.
          // It reads the STORED platform policy, so it is the nightly probe
          // for a stale RECEIVE_NOTIFICATIONS_ADMIN grant (065 risk R-1). No
          // mail, no RabbitMQ management API, ~15 s once its pool users exist.
          'src/functional-api/notifications/platform/platform-admin-notification-routing.it-spec.ts',
          // workspace#065 delivery twins of the routing table: real mail to the
          // routed holders (Users Admin on registration/removal, Support +
          // License Manager on space creation) with the remover excluded, plus
          // zero mail to every muted role. MailSlurper only, ~33 s together.
          'src/functional-api/notifications/platform/registration.it-spec.ts',
          'src/functional-api/notifications/platform/space-creation.it-spec.ts',
          // Added 2026-12-14: these pass on server-go (fresh local stack, develop 56a32a3) and had no reason
          // to be left out, or their reason is gone. Together about five minutes.
          'src/functional-api/notifications/platform/forum-discussions.it-spec.ts',
          'src/functional-api/notifications/space/collaboration/community-updates.it-spec.ts',
          'src/functional-api/notifications/space/community/external-invitations.it-spec.ts',
          'src/functional-api/notifications/user/mention-user.it-spec.ts',
          'src/functional-api/notifications/user/user-to-user.it-spec.ts',
          'src/functional-api/graphql-guard/**/*.it-spec.ts',
          'src/functional-api/innovation-hub/**/*.it-spec.ts',
          'src/functional-api/innovation-pack/**/*.it-spec.ts',
          'src/functional-api/pagination/**/*.it-spec.ts',
          'src/functional-api/subscriptions/**/*.it-spec.ts',
          'src/functional-api/configuration/**/*.it-spec.ts',
          'src/functional-api/platform/**/*.it-spec.ts',
          'src/functional-api/contributor-management/**/*.it-spec.ts',
          'src/functional-api/callout/**/*.it-spec.ts',
          'src/functional-api/communications/**/*.it-spec.ts',
          'src/functional-api/activity-logs/**/*.it-spec.ts',
          'src/functional-api/journey/**/*.it-spec.ts',
          'src/functional-api/storage/**/*.it-spec.ts',
          'src/functional-api/entitlements/**/*.it-spec.ts',
          'src/functional-api/error-response/**/*.it-spec.ts',
          'src/functional-api/templates/**/*.it-spec.ts',
          'src/functional-api/visual/**/*.it-spec.ts',
          'src/functional-api/calendar/**/*.it-spec.ts',
          'src/functional-api/push-notifications/**/*.it-spec.ts',
          'src/functional-api/language/**/*.it-spec.ts',
          'src/functional-api/orphan-free-deletion/**/*.it-spec.ts',
          // workspace#085 + server#6360: the Collabora document surface. Both
          // files need the server to reach wopi-service directly
          // (`WOPI_SERVICE_URL`); through the gateway the token and
          // lock-status routes answer 401. A wopi outage shows up as
          // `collaboraEditorUrl` "Request failed with status code 500" and
          // `replaceCollaboraDocument` "could not be checked for active edits"
          // — environment, not product. Licence assignment is self-contained.
          'src/functional-api/collabora/**/*.it-spec.ts',
        ],
        // Left out: the legacy 054 baseline of delete-own-account, which is skipped as a whole on server-go.
        // Back on the list since 2026-12-14: delete-own-account.it-spec.ts (the server-go version uses throwaway
        // users and no session signing key, Redis or Postgres) and callout/form/form-presentation-receipt.it-spec.ts
        // (it was left out for mails the old MailSlurper dropped; the mail catcher has been replaced).
        [
          'src/functional-api/contributor-management/user/delete-own-account.baseline.it-spec.ts',
          ...NIGHTLY_ALONE,
        ]
      ),
      // The nightly files that must not run beside another file (see
      // NIGHTLY_ALONE). They run one at a time, after the `nightly` group.
      // Group 5 keeps them apart from the platform-roles groups (1-3) and
      // second-factor (4), which are never selected together with them.
      {
        extends: true as const,
        test: {
          name: 'nightly-alone',
          include: NIGHTLY_ALONE,
          fileParallelism: false,
          sequence: { groupOrder: 5 },
        },
      },
    ],
  },
});
