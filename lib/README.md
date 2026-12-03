# @alkemio/tests-lib

The harness's one boundary to a **Phoenix** stack (the Go rewrite of the Alkemio server). Specs never talk to the
server directly: every call goes through a named function here that takes an explicit actor and returns
`{ data } | { error }`.

## Run it

```bash
# A Phoenix stack, e.g. the self-contained local one (gateway :3400, Swarmail :8405):
docker compose -f ../../phoenix/deploy/local/compose.yml up -d --wait

pnpm --filter @alkemio/tests-lib run test:contract   # the live contract: every lib function
pnpm --filter @alkemio/tests-lib run codegen         # regenerate types from Phoenix's SDL
pnpm --filter @alkemio/tests-lib run build
```

Configuration: `.env.default` (defaults fit the local stack; nothing is required).

## How the lib reaches Phoenix

| Concern | Legacy server | Phoenix (this lib) |
|---|---|---|
| GraphQL endpoint | `/api/private/non-interactive/graphql` + bearer | `/api/private/graphql` + BFF session cookie (`client/graphql.ts`) |
| Login | `POST /api/auth/non-interactive-login` | the browser OIDC flow driven over HTTP: BFF → Hydra → Kratos form → consent → callback (`client/session.ts`) |
| User creation | `createUser` / Kratos admin | Kratos self-service registration + mailed verification link; core captures the identity (`identity/kratos.ts`, `identity/users.ts`) |
| Mail | MailSlurper `/mail?pageNumber=` | Swarmail `await`/`messages` with server-side filters; recipient re-checked exactly (`mail/swarmail.ts`) |
| Messaging | GraphQL `sendMessageToRoom`, Synapse | native Matrix C-S API served by core, cookie + client-instance header (`domain/matrix.ts`) |
| Callouts / contributions | separate types | one recursive `Post` with a content kind; blueprints (`domain/posts.ts`, `domain/blueprint.ts`) |
| Roles | `assignRoleToUser` (direct) | `setRoles(resource, actor, roles)`; a top-level space admits members only by invite/apply/join (`domain/membership.ts`) |
| Errors | `AlkemioErrorStatus` codes | `NOT_FOUND`, `FORBIDDEN`, `VALIDATION`, `CONFLICT`, `UNAVAILABLE`, `ENTITLEMENT`, … (`PhoenixErrorCode`) |
| Licensing setup | license plan mutations | `grantHarnessAccountPlan` (SQL, loopback only) — `assignPlan` is not mounted in core |

## Layout

- `client/` — session (login), actor resolution, GraphQL transport and result shape.
- `identity/` — Kratos registration, verification, recovery, admin lookups; throwaway users.
- `mail/` — Swarmail reader.
- `harness/` — direct PostgreSQL for setup with no API yet.
- `domain/` — business actions per area: viewer, spaces (+ stages, resolve, admin reads), membership, posts,
  content (templates, documents, files), actors, platform (notifications, activity, plans, audit, forum), matrix.
- `scenario/` — personas (`TestUserManager`) and the space-tree factory (`TestScenarioFactory`).
- `graphql/` — the operations; `generated/` — their types (committed; `pnpm codegen`).

## Personas

`TestUser` personas are `<persona>@alkem.io` (admin: `admin@alkem.io`, seeded by Phoenix). On first use a persona
is registered and verified through Kratos, signed in, given its platform role (license-manager, support,
feature-beta-tester), and — for the admin, space admin and QA personas — its account gets the harness plan so it
can create spaces. Never change a persona's profile or settings in a spec: use `registerTestUser()`.

## Scenario

`TestScenarioFactory.createBaseScenario({ name, space: { subspace: { subspace: {} } } })` creates the space tree
on the admin's account (Phoenix cannot create organizations yet), invites each level's personas with their roles
and has them accept (top level), and grants roles directly below it. Spaces cannot be deleted yet:
`cleanUpBaseScenario` is a no-op and every handle is run-unique.

## Known Phoenix gaps

`test/lib-contract.it-spec.ts` is the list: every case Phoenix cannot serve yet is `it.skip` with `PHOENIX GAP:`
and its evidence.
