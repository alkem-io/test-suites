# Porting server-api specs to Phoenix

The API suites run against a **Phoenix** stack (the Go server rewrite; local stack `phoenix/deploy/local`, gateway
`:3400`) through the Phoenix-native `@alkemio/tests-lib` (`lib/README.md`). Unlike the client-web walks, these
specs assert server behaviour through GraphQL, so porting a case means re-expressing the **rule** it proves against
Phoenix's API — not swapping imports.

## Running

```bash
cp .env.default .env          # Phoenix values
npx vitest run src/functional-api/<area>                # one area
npx vitest run --project <project> --fileParallelism=false
pnpm --filter @alkemio/tests-lib run test:contract       # the lib itself
```

Global setup provisions every persona (Kratos registration + verification, platform roles, harness plan). Ported
example: `src/functional-api/configuration/`.

## What to read for each area

1. The spec itself: the case titles are the rules.
2. `docs/qa/server-rebuild/knowledge/<area>.md`: the rules with their ids, the why, and the evidence — the
   source of truth for what a case must prove.
3. `phoenix/specs/000-domain-model/functional-changes.md`: the signed differences ledger. A row with status
   CHANGED is Phoenix's intended behaviour: assert it and cite the FC id in a comment.
4. Phoenix's schema `phoenix/internal/adapter/graphql/schema/*.graphql` and the lib (`lib/src/domain/*.ts`,
   `lib/src/graphql/*.graphql`).

## How to port

- **Scenario**: `TestScenarioFactory`, `OrganizationWithSpaceModel`, `TestScenarioConfig`, `SpacePrivacyMode`,
  `CommunityMembershipPolicy` come from `@alkemio/tests-lib/legacy/scenario` (legacy-shaped model over the Phoenix
  factory: `space.id` is also `community.roleSetId` and `collaboration.calloutsSetId`; `nameId` is the handle).
- **Actors**: lib functions take a `GraphqlActor`: a `TestUser` persona, `{ session }`, `{ email }`, or
  `'anonymous'` (cookie sessions; there are no bearer tokens). `TestUserManager.users.<key>.id/email/handle`.
- **Results**: `{ data } | { error: { status, errors: [{ message, code, path }] } }`. Error codes are
  `PhoenixErrorCode` (`NOT_FOUND`, `FORBIDDEN`, `VALIDATION`, `CONFLICT`, `UNAVAILABLE`, `ENTITLEMENT`, …); messages
  are generic ("forbidden", "invalid") — assert the **code**, not legacy message text. A thing the caller may not see
  reads as NOT_FOUND / null (FC-D36). Server logs explain a generic error:
  `docker logs --since 5m phoenix-local-core-1 2>&1 | grep -E '"level":"(warn|error)"' | jq -r .error`.
- **Queries the lib lacks**: write them in the area's `*.request.params.ts` with
  `execute(<GraphQL document string>, variables, actor)` from `@alkemio/tests-lib`, validated against the Phoenix
  schema files. Do not edit `lib/` (shared, generated types) — list wanted lib additions in your report.
- **Mail**: `markMailbox()`, `waitForMail({ to, subject, since })`, `listMails`, `expectNoMail(filter, settleMs)`;
  never wipe the inbox.
- **Messages** (comments, chats, updates): native Matrix via `matrixClient(actor)` / `matrixRoomId(post.room.id)`.
- The client-web guide (`client-web/docs/phoenix-porting.md`) has the full legacy → Phoenix mapping table
  (roles, settings, posts, uploads, users) — it applies here too.

## Marking what cannot run

- `PHOENIX GAP:` the server does not serve it (no organizations, no deletion, no VC creation, no search, …).
- `PHOENIX DEFECT:` reproduced server fault (with evidence: what was sent, what came back).
- `COULD NOT MAKE WORK:` unattributed, with evidence.
- A whole file: `describe.skip` / `test.skip` with the marker in a comment above; a case: `test.skip('…', …)` with
  the marker comment. Never `test.fails`. Keep every case title so the rule list survives.
- A deliberate Phoenix change (signed CHANGED row): not a gap — assert the new behaviour and cite the FC id.
- A difference with no signed row: assert what Phoenix does, mark it `UNSIGNED DEVIATION:` (product decision
  needed) and list it in `docs/phoenix-port-status.md`.
