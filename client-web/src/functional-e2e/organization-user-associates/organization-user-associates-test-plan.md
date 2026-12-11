# Test plan — organization user associates (062)

- **Workspace spec:** `specs/062-organization-user-associates/` in `alkem-io/agents-hq` (source of truth for the US/AS ids below)
- **Suites:** `client-web/src/functional-e2e/organization-user-associates/` (acceptance walks). Repository-internal detail (the same scenarios exercised as it-specs) lives in `server-api/src/functional-api/roleset/associates/` — each acceptance spec's header cross-references the matching it-spec file(s).

## How to run

Needs a running app plus the GraphQL API, MailSlurper, and the notification
queue, all reachable from `client-web/.env`.

```bash
cd client-web
UI_HEADLESS=true pnpm exec playwright test --workers=1 src/functional-e2e/organization-user-associates
```

**`--workers=1` is not optional.** The walks each provision up to ten
Kratos identities, and every registration completes by polling one shared
MailSlurper mailbox for its verification link. Run in parallel they saturate
that round-trip and the harness's 30 s axios ceiling starts expiring mid-
`beforeAll`, which surfaces as `timeout of 30000ms exceeded` with a hook that
fails in 0 ms and takes its whole file down as "did not run" — a failure that
says nothing about the product. Serially the same specs pass. Any spec here
that reads the mailbox or registers identities has the same constraint.

These walks are tagged `@forge-acceptance` and require a live stack, so they
stay out of the repo's default (static) gate commands. They ARE collected by
the nightly client run: `.github/workflows/nightly-client-tests.yml` runs
`pnpm test:nightly`, whose config (`client-web/config/playwright.config.nightly.ts`)
registers them as the **"Organization user associates"** project
(`/organization-user-associates/*.spec.ts`, 120 s test / 15 s expect
budgets). That config runs every project with `workers: 1` and
`fullyParallel: false`, which is the serial discipline described above.
Outside nightly, run them explicitly with the command above, or via
`/forge`'s verification phase.

## Status on the Phoenix stack (2026-12-07)

Organizations can be created on Phoenix, and invitations, applications and role changes work through the API. Of
the 42 cases, 10 run and 32 are skipped:

| Why skipped | Cases |
| --- | --- |
| PHOENIX DEFECT (DEFECT-1): every `/organization/<handle>` page and settings tab shows the error page (`Organization.can.invite` is answered UNAVAILABLE) | US1 AS1, AS2, AS7 (both), AS5, AS8 UI half; US2 AS2, AS3, AS5; US3 AS1–AS5, AS7–AS9; US5 all |
| PHOENIX DEFECT (DEFECT-2): an invitation offering Admin or Owner is answered NOT_ALLOWED | US1 AS3 (both); also needed by US2 AS2 and AS5 |
| PHOENIX DEFECT (DEFECT-7): a user removed from an organization keeps its admin in-app notifications — fixed by 2026-12-11, the case runs | US7 AS4 |
| PHOENIX DEFECT (DEFECT-8): deleting a user leaves their open organization application and invitation listed | US7 AS5 |
| PHOENIX GAP: no stored per-organization APPLY rule and no authorization reset | US7 AS6 |

Running: US1 AS4 (three outcomes), AS6, AS8 API half; US2 AS4; US3 AS6; US7 AS1, AS2, AS3. Each spec's header
names the Phoenix calls it uses and what was probed behind the skipped walks. Fixtures are throwaway users and
run-owned organizations, removed in `afterAll` through `parkActor`.

## Scenario map

| Spec                                  | User Story                                                                                        | Scenarios     | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ------------------------------------- | ------------------------------------------------------------------------------------------------- | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `us1-invite-associates.spec.ts`       | US1 — Organization admin or owner invites users to become associates                              | AS1-AS8       | AS3 (role-offer caps), AS4 (pre-existing state), AS6 (an email address now creates a platform invitation — flipped by the organization email invitations feature; its browser walks live in `organization-email-invitations/`), and AS8's API half are pure API acceptance walks — no honest UI path exists for them (defence-in-depth already proven server-side). AS2 → AS7 are deliberately chained on the same persona/invitation (AS7 revokes the row AS2 created).                                                                                                                                                                                                                                      |
| `us2-invitee-responds.spec.ts`        | US2 — The invited user answers the invitation from the organization profile or their pending list | AS2-AS5       | Browser-only halves: the hero "Respond to invitation" action, the dialog's offered role (Associate + Admin) and inviter, accept (both roles granted, both badges on the Associates tab) and decline from it, the distinct Organisation section of the personal pending list (accept returns to the list), and the withheld-role notice (AS5: invited as Associate + Owner while there is headroom, the Owner cap is then filled via the API, and accepting in the UI must show the distinct "could not be granted" sentence). The API halves of AS5/AS6/AS7 live in `organization-associate-invitation.it-spec.ts`.                                                             |
| `us3-apply-and-decide.spec.ts`        | US3 — A user applies to associate; the organization decides                                       | AS1-AS9       | AS9 reproduces a premigration fixture (settings jsonb stripped of `allowApplications`) to prove the `@AfterLoad` default. Every scenario was independently walked live against the running forge-062 stack before this spec was written.                                                                                                                                                                                                                                                                                                                     |
| `us5-associates-editor.spec.ts`       | US5 — The Associates tab replaces the Community and Authorization tabs                            | AS1-AS4       | Browser walks: `/settings/authorization` lands on the Associates tab and the tab strip is exactly Profile / Account / Associates / Invitations / Settings with no Authorisation or Community tab (AS1); an ADMIN who is not an associate is listed with an Admin badge and no Associate badge (AS2, the badged union list); the row editor's three refusals — seventh Admin, fourth Owner, removing the sole Owner — each surface the readable limit copy from `contributorSettings.en.json` (`org.associates.errors.*`) and grant nothing (AS3); the Settings tab's Membership card renders exactly the three membership switches once each while the Associates tab renders none (AS4). AS5/AS6 are exercised by the US1/US3 walks. |
| `us7-pending-lists-integrity.spec.ts` | US7 — Platform integrity: pending lists stay partitioned and confidential                         | AS1-AS6       | Pure API acceptance walks — the spec text is entirely about GraphQL read/mutation behaviour (partitioning, GRANT gating, cascade-on-delete, the reset-loop eligibility signal), with no UI surface of its own to drive.                                                                                                                                                                                                                                                                                                                                      |

Shared fixtures (org creation, role assignment, invitation/application
helpers, the `TestUserManager`/`OrgFixture` scaffolding) live in
`organization-user-associates.helpers.ts`.

## Not covered here

Platform Support on this tab (workspace#090: invite, promote/demote, remove,
approve/reject, revoke, resend, by consent only) is planned and walked in
`../support-org-community-admin/support-org-community-admin-test-plan.md`. The
walks above are driven by an organisation admin and stay unchanged.

## Port to server-go — what runs now (test-suites#799, 2026-12-10)

Ported from the legacy bodies (`git show d0a79b7:<path>`) and run live on server-go `8483734` with client-web `65fec90`. Plan and per-case record: `client-web/src/functional-e2e/organization-server-go-port/organization-server-go-port-test-plan.md`.

| Case | Automated by | Result |
|---|---|---|
| U1-AS1 | `organization-user-associates/us1-invite-associates.spec.ts` › U1-AS1 the Associates-tab invite dialog offers… | passes live |
| U1-AS2 | `organization-user-associates/us1-invite-associates.spec.ts` › U1-AS2: inviting U1 as Associate and U2 as Associate + Owner… | kept skipped — DEFECT-2 |
| U1-AS7 | `organization-user-associates/us1-invite-associates.spec.ts` › U1-AS7: revoking U1's pending invitation removes it from the Associates pending list | passes live since 2026-12-11 (the row offers Revoke again; was kept skipped — CLIENT GAP) |
| U1-AS7inv | `organization-user-associates/us1-invite-associates.spec.ts` › U1-AS7 (invitee view): the revoked invitation is gone from U1's own pending organization invitations | passes live |
| U1-AS5 | `organization-user-associates/us1-invite-associates.spec.ts` › U1-AS5 an organization OWNER who is not an ADMIN sees Associate/Admin/Owner all offerable | passes live |
| U1-AS8UI | `organization-user-associates/us1-invite-associates.spec.ts` › U1-AS8 (UI half) navigating to the Associates settings tab does not land there | passes live |
| U1-AS3a / AS3b | `organization-user-associates/us1-invite-associates.spec.ts` › U1-AS3a / U1-AS3b offering Admin / Owner once the cap is full… | kept skipped — DEFECT-2 |
| U2-AS2 | `organization-user-associates/us2-invitee-responds.spec.ts` › U2-AS2 the hero offers Respond to invitation… (Associate + Admin) | kept skipped — DEFECT-2 and CLIENT DEFECT (Respond disabled) |
| U2-AS3 | `organization-user-associates/us2-invitee-responds.spec.ts` › U2-AS3 the invitation is gone from the profile and the invitee is not an associate | kept skipped — CLIENT DEFECT: the hero button is disabled (invitation direction) |
| U2-AS5 | `organization-user-associates/us2-invitee-responds.spec.ts` › U2-AS5 accepting Associate + Owner after the Owner cap filled… | kept skipped — DEFECT-2 and CLIENT DEFECT (Respond disabled) |
| U3-AS1 | `organization-user-associates/us3-apply-and-decide.spec.ts` › U3-AS1 Apply dialog offers exactly one optional message field; hero flips to Application pending | passes live |
| U3-AS2 | `organization-user-associates/us3-apply-and-decide.spec.ts` › U3-AS2 email/in-app land on both admins, the note not in the subject; View shows the note | passes live |
| U3-AS2b / AS2c | `organization-user-associates/us3-apply-and-decide.spec.ts` › U3-AS2b the note in the mail body / U3-AS2c the row offers Approve and Reject (halves split from U3-AS2) | U3-AS2b kept skipped — DEFECT (note not mailed) / U3-AS2c passes live since 2026-12-11 (was CLIENT GAP, row actions) |
| U3-AS3 | `organization-user-associates/us3-apply-and-decide.spec.ts` › U3-AS3 the row leaves the table; the applicant is told approved; adminOther hears joined | kept skipped — the row offered no Approve on 2026-12-10 (CLIENT GAP); the actions are back since 2026-12-11, but the case has not passed in file order yet |
| U3-AS4a | `organization-user-associates/us3-apply-and-decide.spec.ts` › U3-AS4 applicant applies via the profile | passes live |
| U3-AS4d | `organization-user-associates/us3-apply-and-decide.spec.ts` › U3-AS4 (decision) reject removes the row… | kept skipped — not stable: Reject is offered again since 2026-12-11, but in one of three runs that day the applicant still read APPLIED after the reject |
| U3-AS5 | `organization-user-associates/us3-apply-and-decide.spec.ts` › U3-AS5 profile shows the closed line; the API refusal is typed; nothing is created | passes live |
| U3-AS7 | `organization-user-associates/us3-apply-and-decide.spec.ts` › U3-AS7 clicking Apply to associate leads to /login and back… | passes live |
| U3-AS8 | `organization-user-associates/us3-apply-and-decide.spec.ts` › U3-AS8 exactly one support email fires with the no-administrators line; no in-app row for the owner | passes live |
| U3-AS8d | `organization-user-associates/us3-apply-and-decide.spec.ts` › U3-AS8 (decision) the pending application is visible to the owner, and the owner can approve it | passes live since 2026-12-11 (was kept skipped — CLIENT GAP) |
| U5-AS1a | `organization-user-associates/us5-associates-editor.spec.ts` › U5-AS1a /settings/authorization redirects to /settings/associates… | passes live |
| U5-AS1b | `organization-user-associates/us5-associates-editor.spec.ts` › U5-AS1b the tab strip is Profile / Account / Associates / Membership / Invitations / Settings | passes live |
| U5-AS3a / b / c | `organization-user-associates/us5-associates-editor.spec.ts` › U5-AS3a / U5-AS3b / U5-AS3c the row editor refuses the seventh Admin, the fourth Owner and removing the last Owner, readably | kept skipped — CLIENT/SERVER CONTRACT GAP: refusal copy is mapped from message text |
| U5-AS4a | `organization-user-associates/us5-associates-editor.spec.ts` › U5-AS4a the Settings tab Membership card renders exactly the three switches | passes live |
| U5-AS4b | `organization-user-associates/us5-associates-editor.spec.ts` › U5-AS4b the Associates tab carries no settings switch at all | passes live |
