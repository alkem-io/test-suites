# server-api-next — proof of concept

API tests against the **rebuilt (Go) Alkemio server**, currently deployed on `https://dev-alkem.io`.
The existing `server-api` suite targets the old GraphQL schema and cannot run against it.

These are API-level tests: plain HTTP requests to `/api/private/graphql`. No browser, no generated
SDK, no dependency on `lib/` — only `vitest` and Node's built-in `fetch`.

## Run

```bash
pnpm -C server-api-next test
```

Settings are read from the environment, then from the git-ignored `server-api-next/.env`
(copy `.env.default` and fill it in; `ALKEMIO_NEXT_ENV_FILE` points at another file).

| Key | Meaning |
|---|---|
| `ALKEMIO_DEV_TEST_PASSWORD` | Shared password of the QA test accounts. Never commit it. |
| `ALKEMIO_NEXT_SPACE_ADMIN_EMAIL` | Account that is admin of the fixture Space |
| `ALKEMIO_NEXT_SPACE_MEMBER_EMAIL` | Account that is only a member of the fixture Space |
| `ALKEMIO_NEXT_ORG_ADMIN_EMAIL` | Account that is admin of the fixture organisation |
| `ALKEMIO_NEXT_PLATFORM_SUPPORT_EMAIL` | Account holding the Platform Support role |
| `ALKEMIO_NEXT_BASE_URL` | Default `https://dev-alkem.io` |
| `ALKEMIO_NEXT_MAIL_URL` | Swarmail API, default `<base URL>/mail` |
| `ALKEMIO_NEXT_FIXTURE_SPACE_URL` | Default `/r82-105425qafixture` |
| `ALKEMIO_NEXT_FIXTURE_ORG_HANDLE` | Default `org-orgadmin` |
| `ALKEMIO_NEXT_SESSION_COOKIE` | Default `phoenix_session` |

## How it works

- **Sign-in** (`src/session.ts`) — the server trusts only its own session cookie (`phoenix_session` on dev), set at
  the end of an OIDC code flow. Both halves are plain HTTP: a Kratos browser login flow driven as
  JSON, then `GET /api/auth/oidc/login` with redirects followed by hand and a cookie jar.
  `src/global-setup.ts` signs each account in once per run and hands the cookies to the specs.
- **Requests** (`src/graphql.ts`) — one `fetch` per operation; GraphQL errors are returned, not
  thrown, so a spec can assert on the refusal code (`FORBIDDEN`, `VALIDATION`, …).
- **Operations** (`src/operations.ts`) — hand-written documents and types. Introspection is off on
  dev; the schema is in `alkem-io/phoenix` under `internal/adapter/graphql/schema/*.graphql`.

## Shared data

The organisation specs work on the shared organisation `org-orgadmin` and the same fixture Space.
`tests/organization-membership.spec.ts` removes its candidate and closes every request it opened
after each test; closed request rows (archived / cancelled) stay behind, as the server has no delete.

The fixture Space is shared. `tests/space-stages.spec.ts` names everything it creates
`apinext-<run>-…`, removes it after each test, and fails in `afterAll` if the Space does not end
with the tabs and the active tab it started with.

## Debugging a `VALIDATION "invalid"` answer

The server masks the reason. It is in the pod log (lost on redeploy):

```bash
KUBECONFIG=~/Downloads/k8s-hetzner-dev.yaml kubectl -n phoenix logs deploy/core | grep VALIDATION
```
