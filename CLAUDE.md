# CLAUDE.md

> **Workspace context.** This repo is part of the Alkemio polyrepo at
> [alkem-io/agents-hq](https://github.com/alkem-io/agents-hq).
> Cross-repo (vertical) feature specs live there under `specs/NNN-*/`. When
> working on a `feat/NNN-...` branch in this repo, the matching workspace
> spec is the single source of truth.

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Alkemio Test Suites — a QA automation monorepo for the Alkemio collaborative innovation platform. Uses **pnpm workspaces** to manage three packages from a single root.

| Package | Path | Framework | Module System | Node Version |
|---------|------|-----------|---------------|--------------|
| **@alkemio/tests-lib** | `lib/` | TypeScript library | CommonJS | 20.9.0 (Volta) |
| **@alkemio/test-suite-server-api** | `server-api/` | Vitest | ESM (`"type": "module"`) | 20.9.0 (Volta) |
| **@alkemio/test-suite-client-web** | `client-web/` | Playwright + Jest | CommonJS | >=20.9.0 |

`testOld/` is deprecated legacy code — do not add to it.

## Commands

All commands can be run from the repository root using `pnpm --filter`.

### Install all dependencies

```bash
pnpm install
```

### Shared Library (lib/)

```bash
pnpm --filter @alkemio/tests-lib run build        # Compile TypeScript to dist/
pnpm --filter @alkemio/tests-lib run codegen      # Generate GraphQL types
pnpm --filter @alkemio/tests-lib run lint         # Type check + ESLint
```

### Server API Tests (server-api/)

```bash
# Full nightly suite (single worker)
pnpm --filter @alkemio/test-suite-server-api run test:nightly

# Domain-specific suites (27+ available — see server-api/package.json scripts)
pnpm --filter @alkemio/test-suite-server-api run test:communications
pnpm --filter @alkemio/test-suite-server-api run test:account
pnpm --filter @alkemio/test-suite-server-api run test:search
pnpm --filter @alkemio/test-suite-server-api run test:templates
# ... etc.

# Run a single test file
cd server-api && pnpm exec vitest run path/to/file.it-spec.ts

# Lint
pnpm --filter @alkemio/test-suite-server-api run lint
```

Test files use the `.it-spec.ts` suffix. All domain projects are defined in a single `server-api/vitest.config.ts`.

### Client Web Tests (client-web/)

```bash
# Install Playwright browsers (required after fresh install)
pnpm --filter @alkemio/test-suite-client-web exec playwright install --with-deps chromium chrome

# The nightly configuration (every registered suite), or one suite of it
pnpm --filter @alkemio/test-suite-client-web run test:nightly
pnpm --filter @alkemio/test-suite-client-web run test:nightly --project=Callouts

# Run a specific Playwright test file (interactive runner)
cd client-web && pnpm exec playwright test src/functional-e2e/path/to/file.spec.ts

# Same suites on another browser / viewport (see config/playwright.shared.ts)
PW_BROWSER=firefox pnpm --filter @alkemio/test-suite-client-web run test:nightly
```

Test files use the `.spec.ts` suffix. Every runner is built from
`client-web/config/playwright.shared.ts` (browser presets via `PW_BROWSER`,
timeout tiers, reporters, artifact policy); a suite declares only its files and
its tier. **The rules every spec follows — self-seeding, no fixed waits, no
`networkidle`, falsifiable assertions, shared personas never mutated — are in
`client-web/docs/e2e-conventions.md`**; ESLint enforces the wait rules.

### GraphQL Code Generation

`lib/` and `server-api/` each have their own codegen config (`codegen.ts`):
```bash
pnpm --filter @alkemio/tests-lib run codegen
pnpm --filter @alkemio/test-suite-server-api run codegen
```

`client-web/` has none on purpose: the lib is its only schema boundary
(`client-web/docs/e2e-conventions.md` § 2b). A document a spec needs goes into
`lib/src/scenario/graphql/` behind a named lib function; CI fails on any
`.graphql` file under `client-web/src`.

## Environment Setup

Copy `.env.default` to `.env` in both `server-api/` and `client-web/`. Key variables:

- `ALKEMIO_SERVER` — GraphQL API endpoint (default: `http://localhost:3000/api/private/non-interactive/graphql`)
- `ALKEMIO_BASE_URL` — Web app URL (default: `http://localhost:3000`)
- `KRATOS_ENDPOINT` — Ory Kratos auth endpoint
- `AUTH_TEST_HARNESS_PASSWORD` — Test user password
- `MAIL_SLURPER_ENDPOINT` — Email testing service
- `ALKEMIO_SERVER_WS` — WebSocket endpoint for subscriptions
- `UI_HEADLESS` — Headless browser mode for Playwright (client-web only)
- `RABBITMQ_MANAGEMENT_ENDPOINT` / `_USER` / `_PASSWORD` — RabbitMQ management HTTP API, used for EMIT-level assertions on internal queues with no GraphQL surface (`alkemio-push-notifications`)

### Messaging digest windows (034-messaging-notifications)

Messaging notifications are **debounced then digested** per
`(recipient, channel, kind)` track — never sent on message arrival. The four
windows are env-overridable so a test stack can run them at seconds scale, and
the **same nine variables must be set on the SERVER under test and on the
harness** or every messaging wait will be measured against the wrong window:

| Variable | Test stack | Production in-code default |
|---|---|---|
| `MESSAGING_DIGEST_PUSH_DIRECT_QUIET_SECONDS` | 2 | 60 |
| `MESSAGING_DIGEST_PUSH_DIRECT_MAX_DELAY_SECONDS` | 10 | 300 |
| `MESSAGING_DIGEST_PUSH_GROUP_QUIET_SECONDS` | 3 | 300 |
| `MESSAGING_DIGEST_PUSH_GROUP_MAX_DELAY_SECONDS` | 12 | 900 |
| `MESSAGING_DIGEST_EMAIL_DIRECT_QUIET_SECONDS` | 4 | 300 |
| `MESSAGING_DIGEST_EMAIL_DIRECT_MAX_DELAY_SECONDS` | 15 | 1800 |
| `MESSAGING_DIGEST_EMAIL_GROUP_QUIET_SECONDS` | 6 | 1200 |
| `MESSAGING_DIGEST_EMAIL_GROUP_MAX_DELAY_SECONDS` | 20 | 3600 |
| `MESSAGING_DIGEST_SWEEP_INTERVAL_SECONDS` | 1 | 10 |

Never hard-code a messaging wait. Derive it from
`digestWindow(channel, kind)` (`lib/src/utils/messaging-digest-windows.ts`,
re-exported from `@alkemio/tests-lib`), which returns the sleeps AND the
per-test timeout:

- `quietGraceMs` = `quiet + sweep + settle` — wait FOR a digest.
- `maxDelayGraceMs` = `maxDelay + sweep + settle` — the strongest bound; use it
  for every load-bearing **negative** assertion, so "no email arrived" means
  "none will ever arrive" rather than "none has arrived *yet*".
- `testTimeoutMs` / `digestTestTimeoutMs([...])` — per-test timeouts that scale
  with the windows the test actually waits on.

An unset variable falls back to the **production** default, never to the short
test value — falling back the other way is how a negative test goes green for
the wrong reason.

## Architecture

### Workspace Structure

The root `pnpm-workspace.yaml` defines three workspace packages: `lib`, `server-api`, `client-web`. Both `server-api` and `client-web` depend on `@alkemio/tests-lib` via `"workspace:*"`. The root `.npmrc` uses `node-linker=hoisted` for broad compatibility.

### Test Library (`lib/src/`)

Shared utilities consumed by both test suites via the `@alkemio/tests-lib` workspace dependency (plus TypeScript path aliases mapped to `../lib/src/index.ts` in each package's tsconfig for compile-time resolution).

Key abstractions:
- **`scenario/TestScenarioFactory`** — Core factory for creating deterministic test data (orgs, spaces, users, subspaces). Most test suites set up scenarios in `beforeAll` using this.
- **`scenario/models/OrganizationWithSpaceModel`** — Reusable hierarchical data model for org→space→subspace structures.
- **`utils/graphql.client.ts`** — Authenticated GraphQL client wrapper.
- **`scenario/mutations/`** — 40+ domain-specific GraphQL mutation helpers (space, callout, communication, account, etc.).
- **`scenario/queries/`** — Query helpers for search, entitlements, activity logs, pagination.
- **`common/enums/`** — Test users enum, privileges, roles.

### Server API Tests (`server-api/src/functional-api/`)

Vitest integration tests organized by domain: `communications/`, `search/`, `account/`, `callout/`, `templates/`, `documents/`, `preferences/`, `roleset/`, `subscriptions/`, `innovation/`, `language/`, etc.

Path aliases: `@generated/*`, `@utils/*`, `@functional-api/*`, `@src/*`, `@common/*` — resolved via `resolve.alias` in `vitest.config.ts`.

Global setup: `globalTestsSetup.ts` (user registration) → `setupTests.ts` (WebSocket polyfill + custom matchers).

Test timeout is 30 minutes (1,800,000 ms) for long-running integration tests.

### Client Web Tests (`client-web/src/functional-e2e/`)

Playwright E2E tests organized by feature area: `account-deletion/`, `admin-organizations/`, `applications/`, `authentication/`, `callout-placement/`, `callouts/`, `chat-avatars/`, `classifications/`, `community-guidelines/`, `contact-leads/`, `content-editing/`, `contributors-callout/`, `contributors-crud/`, `default-template/`, `explore-platform/`, `file-uploads/`, `form-callout-framing/`, `forum-categories/`, `forum-discussions/`, `identity-flows/`, `innovation-packs/`, `language-offer/`, `memberships/`, `memo-pdf-download/`, `messaging-notifications/`, `my-dashboard/`, `organization-email-invitations/`, `organization-space-invitations/`, `organization-space-membership/`, `organization-user-associates/`, `polls/`, `profile-editing/`, `public-space/`, `search/`, `second-factor/`, `session-revocation/`, `sidebar-search/`, `sidebar-widgets/`, `space-join-invite/`, `space-settings-write/`, `space/`, `subspace-create/`, `subspaces-callout/`, `support-navigation/`, `support-org-community-admin/`, `task-boards/`, `templates-CRD/`, `templates/`, `user-profile/`, `whiteboard-collaboration/`, `whiteboard-guest-share/`. Shared code lives in `fixtures/` and `helpers/`.

A new feature area is added by creating its directory alongside these and listing it here, with a `<area>-test-plan.md` **inside that directory** mapping business scenarios to the specs that cover them. Existing plans are split across three locations for historical reasons — `plans/`, the feature directory, and the `functional-e2e/` root — so look in all three before concluding an area has none; new plans go in the feature directory.

`form-callout-framing/` (workspace#080) holds self-provisioning acceptance walks on `form-callout-framing.helpers.ts`: each file registers disposable identities through public Kratos (no admin API), joins them to its own Space and Subspace as themselves (Slice B), reaches the server only through `@alkemio/tests-lib`, and deletes everything in a file-level `afterAll`. They run nightly as the `Form callout framing` project (`pnpm --filter @alkemio/test-suite-client-web run test:form-callout-framing` runs just that project); US4's push, consumer-outage and stripped-settings-row cases are `@local-stack`. Its plan, `form-callout-framing-test-plan.md`, also maps the `server-api` suites under `callout/form/` and `notifications/space/collaboration/form-response.it-spec.ts`.

`memo-pdf-download/` holds the memo PDF download acceptance walks (workspace#087). Both read the downloaded PDF with poppler (`pdftotext`, `pdffonts`; install `poppler-utils`), and fail without it. The download walk (US1) runs nightly as the `Memo PDF download` project. The access walk (US2) provisions throwaway identities through the Kratos **admin** API (`KRATOS_ADMIN_URL`, `ALKEMIO_ADMIN_PASSWORD`), so the default config ignores the folder and the nightly does not list US2; run both with `pnpm --filter @alkemio/test-suite-client-web run test:memo-pdf-download`. Its plan is `memo-pdf-download-test-plan.md`.

`second-factor/` (workspace#103) holds the second-factor walks: the authenticator app and recovery codes in Security, security keys and passkeys through a CDP virtual authenticator (Chromium only), the `/second-factor` page after a support reset, and an organisation rule's reminder and refusal. They need a stack booted with the feature's Kratos values, the Kratos **admin** API (`KRATOS_ADMIN_URL`) and loopback Redis/Postgres (identities are throwaways, the login proxy's per-address counters are cleared before every case, and a rule is aged by SQL), so the default config and the nightly leave the folder out. Run them with `pnpm exec playwright test -c config/playwright.config.second-factor.ts` from `client-web/`, never at the same time as the `second-factor` vitest project (one address, one counter). Both tracks run only on a stack of the runner's own, never on a shared cluster, port-forwarded or not: the counter clear empties every sender's counters, and a loopback port-forward passes its loopback guard. The runner captures no screenshot, trace or video: the authenticator key and the recovery codes are on screen. Its plan is `second-factor-test-plan.md`.

`content-editing/` (W2 journey 5) edits a whiteboard, a memo and a Collabora document in the browser and reads the stored content back through the platform: the whiteboard's raw Yjs doc and the collaboration service's `persisted` answer (lib `connectWhiteboardPeer` + `awaitDurable`), the memo's `markdown` (`readMemoContent`) and the Collabora file's paragraphs (`readOfficeDocumentText`, DOCX and ODT). The Collabora walks need CODE, wopi-service reachable from the server (`WOPI_SERVICE_URL`) and the `SPACE_FEATURE_OFFICE_DOCUMENTS` plan, and fail when the editor cannot load. E8-4 (a whiteboard's cold load) is `@local-stack` and needs `IDLE_RELEASE_SECONDS=0` on the collaboration service plus `COLLAB_IDLE_RELEASE_SECONDS=0` and `COLLAB_METRICS_URL` (the service's `/metrics`) here. Its plan is `content-editing-test-plan.md`.

`whiteboard-guest-share/` (W2 journey 5b) shares a whiteboard with guests: the Space's Guest Contributions switch, the share dialog's guest toggle and link, an anonymous guest who draws on `/public/whiteboard/:id` (stored-content oracle: the lib peer's raw doc and `awaitDurable`, plus `WhiteboardPeer.remoteUsernames` for the name the room shows), a signed-in non-member on the public route, and the revocation. It reuses journey 5's seed and editor helpers. Three reproduced product defects are pinned by skipped cases (test-suites#724), and G-3 waits up to authorization-evaluation-service's 60 s policy-cache TTL for the room to admit the guest (KD-2). Runs as the `Whiteboard guest share` nightly project. Its plan is `whiteboard-guest-share-test-plan.md`.

`profile-editing/` (W2 journey 7) holds the edit walks for a Space's About, the signed-in user's own profile and an organisation that user creates from User Settings. Each edit is checked on the reloaded page and through one named `@alkemio/tests-lib` read-back, and a field other people can see also through what a different viewer is shown (first and last name are not shown to others, so G2-1 has no viewer). The profile and organisation files run on disposable users (`contributors-crud.helpers.ts` › `registerDisposableUser`, deleted with their Kratos identity); organisations created in the browser are deleted by the nameID the walk typed. The organisation file is serial (grant → create → edit). Runs as the `Profile editing` nightly project. Its plan, `profile-editing-test-plan.md`, records two product defects reproduced on the legacy stack, each pinned by a case that runs today: a server one (H1-3, references dropped on create; server-go keeps the reference) and a client one (H1-2b, R-7, the create dialog's description lost; kept since 2026-12-11). Every case in the directory runs; none is skipped.

`contact-leads/` (W2 journey 10) messages an organisation from its page (one mail per admin, none to an associate, one sender copy), toggles the organisation "direct messages" email setting in the UI (persisted across reload, read back, honoured), and uses a Space's "Contact Leads" (one 1:1 chat per lead, read back through `readMyConversations`, plus the direct-message digest). Every user is a disposable identity; mail is read through the lib's recipient-scoped readers (`markMailbox` / `getMailsToSince`, every page of the sink), only since a mark taken before the action, by run-unique subject. The Space walk (`us3`) is `@local-stack` (Matrix, `MESSAGING_DIGEST_*`) and runs from `config/playwright.config.local-stack.ts`. Runs as the `Contact leads` nightly project. Its plan, `contact-leads-test-plan.md`, records legacy server defect J10-D1 (an admin who is not an associate gets no organisation message); on server-go M1-2, which pinned it, runs and passes.

`task-boards/` and `community-guidelines/` (W2 extras, test-suites#722, catalogue CT-8 and SP-10) write in the browser and read back through the lib: a Tasks board created, a task added to a column, moved across columns and reordered (`readTaskBoard`; a non-member is offered nothing and refused by `moveTaskToColumn`), and a Space's community guidelines edited by hand (`readSpaceCommunityGuidelines`; a member is shown them). Harness personas only, one self-seeded Space per file. Nightly projects `Task boards` and `Community guidelines`; plans beside the specs.

`file-uploads/` (W2 journey 11) uploads a file reference on a post, a media-gallery image and a chat attachment in the browser, and reads each one back from storage: the document record (`readCalloutStoredFiles`, `readStoredDocument`, `readConversationStoredFiles`), the bytes and MIME type served at its URL (`downloadStoredFile`; images are compared by type and pixel size, because file-service canonicalises them), and an outsider refused. The reference and gallery files run nightly as `File uploads`. The chat-attachment file is `@local-stack`, because chat goes browser → Matrix and the test cluster's homeserver is unreachable. It runs from `config/playwright.config.local-stack.ts` on a GROUP conversation: a DIRECT conversation cannot be cleaned up. Its plan is `file-uploads-test-plan.md`.

`forum-discussions/`, `innovation-packs/` and `admin-organizations/` (W2 journey 12) walk a forum discussion, an innovation pack and the Administration › Organisations surface through the browser, each write read back over the lib (`readPlatformDiscussion`, `readMyNotifications`, `readInnovationPack`, `readOrganization`, `readOrganizationVerification`). The forum comment, thread-answer and mention cases go through the discussion's Matrix room and are `@local-stack` (`Local stack — forum comments`); the forum create and the pack and organisation walks run nightly. Plans: `forum-discussions-test-plan.md`, `innovation-packs-test-plan.md`, `admin-organizations-test-plan.md`.

`search/` (W2 journey 8) walks the header search overlay and the Space sidebar's per-tab search. `us1` has one fixture: two PUBLIC Spaces named after run-unique words (one standing in for another run), posts on the first and last tab, then one index rebuild (`ingestSearchFromScratch`) and a poll until the search API returns exactly those fixtures. `us1` is skipped until it is ported to server-go's search. `us2-category-filters` (workspace#147) walks the overlay's category filters: All and the category totals, the filter and in-view markers, bounded automatic loading, the small-screen pills, and the counts inside a Space. It seeds its own users, organisations and posts under a run-unique word and waits for server-go's own indexing. Every case is `@local-stack` (it needs Elasticsearch on the server; on server-go's `deploy/local` that is `ELASTICSEARCH_URL` plus `--profile search`); the nightly project `Search` lists both files and runs nothing until the test cluster has a search backend. Its plan is `search-test-plan.md`.

`messaging-notifications/` is the one area that does **not** use the session-based auth fixtures: its walks register every persona inline through the real sign-up flow, because they assert on notification-settings defaults for a brand-new account and on digest tracks that must start empty. Its shared fixtures live in `messaging-notifications/messaging.helpers.ts`.

- Branded Chrome by default; `PW_BROWSER` switches the whole run to chromium / firefox / webkit / msedge / a mobile preset
- Session-based auth fixtures with storage state persistence in `.auth/` (cookie consent is seeded into the session, so no banner in persona contexts)
- CI: two lanes (`serial` with 1 worker, then `parallel` with 3 workers in each of two jobs; see `client-web/docs/e2e-conventions.md` › Suite parallelism), 1 retry; Local: parallel files in the interactive runner, no retries
- Conventions and the definition of done: `client-web/docs/e2e-conventions.md`

### Test Personas

Nine test personas with varying roles (see `agents.md`): Host, Facilitator, Community Manager, Project Lead, Active Stakeholder, Stakeholder, New Stakeholder, Alkemio GA (Global Admin), Alkemio SA (Support Admin).

## Code Style

- **Prettier**: single quotes, trailing commas (es5), 2-space indent, semicolons, arrow parens `avoid`
- **ESLint**: auto-fix on pre-commit via lint-staged (root-level husky)
- **server-api** and **client-web** both use ESLint 9.x flat config (`eslint.config.js`); client-web's also enforces the lib boundary and runs as a CI step

## Specification-Driven Development (SDD)

This repo follows SDD via the `.specify/` framework. New features must start with specification artifacts under `specs/NNN-feature-slug/` following the canonical workflow: constitution → specify → clarify → plan → checklist → tasks → analyze → implement. See `.specify/memory/constitution.md` for governance principles and quality gates.

## Active Technologies
- TypeScript ~5.7.3, Node.js 20.9.0 (Volta) + Vitest ^4.0.18, @vitest/ui ^4.0.18 (002-jest-to-vitest)
- YAML (GitHub Actions workflow), Bash (shell steps) + Vitest HTML reporter (already configured), `deploy-github-pages.yml` reusable workflow, `pnpm/action-setup@v4`, `actions/setup-node@v6`, `actions/checkout@v5` (003-nightly-server-report)
- `gh-pages` branch under `gh-pages-root/vitest/` directory (003-nightly-server-report)
- Playwright Test (Chrome branded channel), `@alkemio/tests-lib` (MailSlurper helpers: `getVerificationLink`, `getRecoveryCode`, `getRecoveryLink`, `deleteMailSlurperMails`, `UniqueIDGenerator`, `delay`) (005-crd-auth-ui-tests)

## Recent Changes
- 002-jest-to-vitest: Migrated server-api from Jest to Vitest. Added Vitest ^4.0.18, @vitest/ui ^4.0.18. Path aliases resolved via `resolve.alias` in vitest.config.ts.
