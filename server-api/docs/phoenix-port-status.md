# server-api on Phoenix — port status

Run 2026-12-04 (Phoenix `develop` f391652, fresh database) on the Phoenix local stack (`phoenix/deploy/local`, gateway `:3400`), every project one at a time
(`npx vitest run --project <p> --fileParallelism=false`). How to port and mark cases: `docs/phoenix-porting.md`.

**Result: 2086 passed, 0 failed, 2940 skipped** (each test counted once; 28 of the skips are legacy `test.todo`),
248 spec files. Every skip keeps its legacy title and carries a marker with evidence:

| Marker | Meaning |
|---|---|
| `PHOENIX GAP:` | Phoenix does not serve it (yet). |
| `PHOENIX DEFECT:` | Reproduced server fault, with what was sent and what came back. |
| `COULD NOT MAKE WORK:` | Not attributed, with evidence. |
| `UNSIGNED DEVIATION:` | Phoenix behaves differently from legacy, no signed row in `functional-changes.md`: the case asserts Phoenix's behaviour, and the difference needs a product decision. |

A difference Phoenix signed (a CHANGED row in `phoenix/specs/000-domain-model/functional-changes.md`) is not a skip:
the case asserts the new behaviour and cites the FC id.

## Per project

| Project | Passed | Skipped | Main reason for the skips |
|---|---|---|---|
| storage | 880 | 38 | no space/user deletion; FC-D34 file reads asserted |
| callouts | 290 | 119 | no post move to another space; contributors, reactors and spaces-collection content never filled |
| platform-roles | 245 | 1685 | one live case per role per capability Phoenix serves; the rest are legacy capability groups Phoenix has no surface for, ×14 roles |
| roleset | 118 | 158 | organizations / VCs; top-level spaces admit by join, apply or invite only |
| communication | 93 | 30 | forum category reconcile/remove |
| journey | 88 | 217 | 201 subspace conversion/move cases (FC-SPACE-MOVE-ANY-DEPTH is signed but not in the schema) |
| push-notifications | 61 | 4 | delivery not observable from the harness |
| graphql-guard | 45 | 1 | |
| conversations | 43 | 8 | |
| activity-logs | 42 | 17 | |
| notifications (all) | 42 | 193 | most legacy notification types have no producer in core; digest windows are production-length locally |
| calendar | 40 | 3 | event location stored but never returned |
| pagination | 24 | 17 | backward paging refused |
| error-response | 25 | 6 | |
| visual | 24 | 0 | |
| templates | 18 | 44 | POST/SPACE/DOCUMENT templates need a structural body; no template deletion |
| collabora | 17 | 6 | collab sessions unavailable on the local stack |
| language | 13 | 2 | language seeding / offer latch (GAP-009) |
| entitlements | 9 | 14 | organizations / VCs |
| orphan-free-deletion | 6 | 6 | no space deletion |
| contributor-management | 4 | 118 | no organization / VC creation, no user deletion, `updateActor` not mounted |
| subscriptions | 3 | 2 | no GraphQL subscriptions (WP-LIVE1) |
| configuration | 2 | 1 | |
| search | 0 | 51 | GraphQL search not served (WP-SRCH1) |
| organization | 0 | 33 | organizations cannot be created |
| second-factor | 0 | 23 | no second factor on Phoenix |
| account | 0 | 18 | every case needs an organization, VC, pack or hub |
| platform-roles-rules / -exclusive | 0 | 155 | legacy rule fixtures (organizations, last-admin demotion of the shared admin) |
| platform | 0 | 7 | no MCP API keys (REST route answers 501) |
| innovation | 0 | 1 | no innovation-pack creation |

Projects that match no spec file (stale in `vitest.config.ts`, already empty on `phoenix` before the port):
`documents`, `integration`, `innovation-hub`, `lifecycle`, `lookup`, `notifications-callouts`,
`notifications-community`, `preferences`. Vitest exits 1 on them ("No test files found").

## Where the legacy case bodies went

Spec files whose whole area Phoenix does not serve (organizations, VCs, packs/hubs, conversions, search, second
factor, …) were reduced to their titles as skipped placeholders: 98 files, ~46k lines. When Phoenix serves the
feature, re-port from the legacy body in history, e.g.
`git show 1affeeac:server-api/src/functional-api/account/hosted-resources.it-spec.ts` (the last commit before this port).

## Phoenix gaps (not served)

- Organizations, virtual contributors, innovation packs and hubs cannot be created; the seeded organization takes
  no new admins.
- No deletion of spaces, users, templates or forum categories.
- No space conversion/move (any depth), no post move to another space, no space status (demo/archived), no
  template from a space, no admin space-visibility write.
- `updateActor` not mounted (user profile edits, phone); `assignPlan` not mounted (harness grants plans by SQL).
- No GraphQL search, no subscriptions, no second factor, no MCP API keys, no memo PDF route, no memo signing.
- Credential grant/revoke surfaces, policy/licence resets, login-email change, platform operations mutations.
- Backward pagination (`last`/`before`).
- Most legacy notification kinds have no producer: inviting an existing user, reactions, form responses, …
- Language seeding and the language-offer latch (GAP-009); ad-hoc classification entries; ENT-01 not wired.
- Link roles have no GraphQL surface, so a client cannot put a link in a post blueprint (the lib reads the role ids
  from the database).

## Phoenix defects (reproduced, pinned by skipped cases)

- `Space.subspaces` always `[]`; `spaces(filter:{ids})` UNAVAILABLE.
- `config.storage.maxFileSize` answers 0 although `alkemio.yml` sets 15 MB.
- A 2-character handle is accepted (3–28 rule, JRN-01).
- Anonymous users and non-members of a private space get no classifications (JRN-59).
- `post.content.contributors` / `counts` and `post.reactions.reactors` null for every reader.
- An event's location is stored but never returned (event read, Google link, ICS).
- A blank office document inside a post blueprint → file ingest 500 (workaround: draft document, then attach).
- Form "one response per member" races: 5 parallel submits stored 2.
- The 10-subscription push cap is not enforced under concurrent registration: 15 stored (intermittent, 2 of 4 runs on
  2026-12-04; `push-subscriptions-security.it-spec.ts` stays a running case).
- AVIF uploads refused (422).
- RS-32: with the parent's `subspace_invites` on, a subspace admin still gets FORBIDDEN inviting to the parent.
- Revoke an email invitation and re-invite the address: the new invitation sends no mail.
- A new non-public space mails "New space created" only to the global admin; support and licence-manager holders
  get nothing.
- Role-holder lists answer FORBIDDEN to roles-admin and audit-reader although both hold the read privilege.
- Platform settings cannot be written, not even by settings-admin (NOT_FOUND); roles-admin cannot set the service
  profile marker, so Platform Spaces Reader cannot be seeded.
- In a page of users, `firstName` / `lastName` are null; a malformed UUID answers INTERNAL instead of VALIDATION;
  every response's `requestContext` carries the caller's id; a field the caller may not read is null without an
  error.

## Unsigned deviations (product decision needed)

The case asserts what Phoenix does today; no FC row covers the difference.

- A mentioned user who cannot READ the post is not notified (legacy notified them). FC-D19 covers mention
  suggestions only. `notifications/user/mention-user.it-spec.ts`
- Community updates no longer mail the global admin as a platform admin. `notifications/space/collaboration/community-updates.it-spec.ts`
- Redacting a reply does not remove its reactions (Matrix semantics; they stay listed with a redacted target).
  `communications/replies/reply.it-spec.ts`

## Lib changes made during this port

- The legacy scenario adapter moved into the lib as `@alkemio/tests-lib/legacy/scenario` (shared with client-web).
- `createPost` resolves structural link roles to their attribute-type ids: link responses work.
- Post tags are declared as the post's own `core.tags` choice set (they failed with AKB01 "unresolved copy label").
- `readSpaceEvents` selects the event schedule and no longer asks `can.privileges` (UNAVAILABLE in that list).
- `readPlatformConfig` selects links, iframe allow-list, geo and visual constraints.

## Lib additions the porters asked for (not done)

A raw transport returning `{status, body}`; platform-role holder and subject-role reads; an actor-page helper;
`grantSpaceFlag(space, flag)`; a space's updates room; an audit-reader persona; event/ICS helpers; a merging
settings write; test-stack digest-window overrides; organization creation with admin grants (when Phoenix serves it).
