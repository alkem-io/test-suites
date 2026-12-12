# Test plan — organization email invitations (081)

- **Workspace spec:** `specs/081-org-email-invitations/` in `alkem-io/agents-hq` (source of truth for the US/AS ids below)
- **Suites:** `client-web/src/functional-e2e/organization-email-invitations/` (acceptance walks). Repository-internal detail (the same scenarios exercised as it-specs) lives in `server-api/src/functional-api/roleset/` (`associates/organization-associate-invitation-external.it-spec.ts`, `associates/organization-email-invitation-registration.it-spec.ts`, `invitations/invitation-external-resend.it-spec.ts`) and `server-api/src/functional-api/notifications/organization/associate-email-invitation.it-spec.ts`.

**Status: executed live.** The walks need a live stack (this workspace feature's server, notifications and client-web builds, MailSlurper, Kratos). They were authored against the source (operator ruling R10) and then executed against the isolated verification stack on 2026-09-30 and 2026-10-01: all 27 acceptance scenarios pass. The roleset and associates it-spec projects ran 119/121; the two failures were a test bug in US1-AS5 (the picked person's address is also typed, so one outcome per chip is expected), fixed in `4db1870c`, and the rerun was 11/11. Selectors are derived from the client-web sources (`InviteMembersDialog.tsx`, `OrgInviteAssociatesDialogConnector.tsx`, `PendingMembershipsTable.tsx`, `CrdPendingMembershipsDialog.tsx`) and the en i18n files. Later review-driven assertion tightenings (resend-mail subject, erasure checks, Dutch-language pin) are statically gated and are re-run live by the orchestrator.

## How to run

Needs a running app plus the GraphQL API, MailSlurper and the notification queue, all reachable from `client-web/.env`.

```bash
cd client-web
UI_HEADLESS=true pnpm exec playwright test --workers=1 src/functional-e2e/organization-email-invitations
```

`--workers=1` is not optional, for the same reason as the 062 walks: every file registers several Kratos identities, each completed by polling one shared MailSlurper mailbox. Every mail assertion here is a per-address delta (invitee addresses are unique per run), so no walk prunes the shared mailbox and no walk reads another walk's mail. The walks are collected by the nightly client run as the **"Organization email invitations"** project (`config/playwright.config.nightly.ts`).

## Scenario map

| Spec | User Story | Scenarios | Notes |
| ---- | ---------- | --------- | ----- |
| `us1-invite-by-email.spec.ts` | US1 — Invite an unregistered address by email | AS1, AS2, AS4, AS5, AS7 (UI); AS3, AS6, AS8 (API) | Driven by an organization admin who is not a platform admin. AS1 also checks that Admin and Owner are mutually exclusive (choosing Owner after Admin replaces it, FR-002). AS2 → AS4 → AS7 are chained on one address and session. AS7 proves the revoked record is gone with three reads together: the platform admin's lookup returns it just before the revoke; the organization admin's list of open email invitations then no longer holds the address; and the same lookup then returns no invitation (null data, or exactly one `FORBIDDEN_POLICY` error, which is also how the server answers a record the caller may not read, so that answer alone proves nothing). AS5 drives the mixed batch through the dialog (picked user + new address + registered address + the picked user typed) and confirms per-invitee outcomes against the server, not the chip text alone. AS6 fills the Admin cap, then proves an email invitation offering Admin is still created and emailed while the registered-user path keeps its role-limit outcome. AS8 is the authorization matrix: plain associate and registered non-admin refused all four calls; OWNER and platform support allowed (Support: re-allowed by 090; refused between Slice B and 090). |
| `us2-invitee-signup.spec.ts` | US2 — The invitee receives a dedicated email, signs up and responds | AS1, AS7 (mail); AS2 → AS3 (UI chain); AS4 (API); AS6 (admin UI) | AS1/AS7 read the real email (subject names the organization, message escaped and absent from the subject, call-to-action is the invitations link). AS2 follows that link logged out, lands on sign-up with the return URL kept, registers the invited address through Kratos (the multi-step sign-up form does not drive reliably headless), signs in from the sign-up page and finds the organization invitation in the pending dialog; AS3 accepts and checks both badges. AS4 uses a verified organization with the domain switch on: the same-domain invitee is asked, not auto-joined, a control address with no invitation is. AS5 (withheld Owner) is covered by the it-spec and by the 062 walk. The AS2/AS3 walk is language-agnostic: the invitation's suggested language is pinned to `nl` when the stack lists it (Dutch labels), otherwise the walk runs on the English labels; only the dedicated Dutch-language assertion skips with a stated reason when `nl` is not eligible. The seeded interface language (AS2 tail) is covered by the language-offer suite. |
| `us3-resend.spec.ts` | US3 — Resend a pending email invitation | AS1, AS2, AS3 (UI); AS4, AS5, AS6 (API) | AS1/AS3 in the organization Associates table, AS2 in the Space community table, each through the real Resend control and its toast. The cooldown is kept per role set and address (five minutes by default), so independence of two addresses is asserted here; "a resend succeeds again after the window" is asserted by a dedicated AS3 test only when the stack runs with a short window exported to the run as `PLATFORM_INVITATION_RESEND_COOLDOWN_SECONDS` (30 s or less; the stack runner uses 5) and is skipped with a stated reason against the 300 s default. That revoking and re-inviting the same address does not reset the cooldown, an admin of a different space being refused, and an anonymous call being refused are asserted in the server-api resend it-spec (`invitations/invitation-external-resend.it-spec.ts`). AS6 reads the recorded inviter straight from the table when the harness can reach Postgres; the API-level check (the recorded inviter is not rewritten to the resender) runs everywhere. AS2 requires every mail to the Space invitee's address to carry the Space subject. |
| `us3-as1-two-rows.spec.ts` | US3 — Resend a pending email invitation | AS1 (UI, two open rows) | Two open email invitations on one organization: Resend on row A then immediately on row B must both dispatch (per-row in-flight state, one more mail each), and a second Resend on A inside the window shows the "Already resent recently" error toast. Tagged `@forge-acceptance`; needs a live stack, so it is not part of the default gate commands. |

The flipped 062 pins: `organization-user-associates/us1-invite-associates.spec.ts` — US1-AS1 now asserts the name-or-email search and the suggested-language control, and US1-AS6 asserts that an email address is accepted as a platform invitation (cleaned up afterwards).

## Not covered here (and where it is)

- Account-deletion erasure, the registration precedence rule itself and conversion carrying the message and language: `organization-email-invitation-registration.it-spec.ts`.
- The escaped-markup and subject rules at the mail level without a browser: `associate-email-invitation.it-spec.ts`.

Not covered anywhere in this repository, or covered only under a condition:

| Scenario / requirement | State | Why |
| ---------------------- | ----- | --- |
| FR-029 / SC-009 — the hourly email budget (200 per acting user, 300 per role set), refused with `ROLESET_INVITATION_EMAIL_BUDGET_EXCEEDED`, nothing created | **Not covered** (server unit specs only) | There is no per-test server-config override (`docs/qa-knowledge/harness.md`). Exhausting the default budget would refuse every other invite spec for the shared personas for an hour. Automating it needs a stack booted with low `PLATFORM_INVITATION_EMAIL_BUDGET_*` values. |
| US3-AS3 — "after the window a resend succeeds again" | **Conditional** — `us3-resend.spec.ts` skips it against the 300 s default | It runs only when the stack and this run share `PLATFORM_INVITATION_RESEND_COOLDOWN_SECONDS` ≤ 30. The nightly stack runs the default, so nightly never executes it. |
| US4-AS4 — a consumed record is never converted again | **Loopback tier** — `organization-email-invitation-registration.it-spec.ts` skips it when the harness cannot reach Postgres | A consumed record can only be forged in the database. It is not continuous coverage on a remote nightly. |
| US4-AS3 — self-service account deletion erases the records | **Not covered**: only the platform-admin deletion is driven | Self-deletion is gated on a fresh cookie session (`harness.md`, session freshness gates). The bearer suite cannot reach it, and no walk deletes an email invitee's own account. |
| FR-021 — deletion erases the records under an address the account held **earlier** (before an email change) | **Product gap — [alkem-io/server#6588](https://github.com/alkem-io/server/issues/6588)**, reproduced live 2026-10-06: the consumed row under the previous address survives the deletion and `lookup.platformInvitation` still resolves it | The erasure keys on the account's current address only. Not automatable here until the harness can change a user's email (`updateUserPlatformSettings` is platform-admin only and leaves the Kratos identity on the old address); US4-AS3 covers the current-address rule and stays green. |
| US2-AS3 decline half, and the admins' "accepted" / "declined" notifications. US2-AS5 withheld-role notice, and the admins' "role not granted" mail | **Not re-asserted for a converted email invitation** | This is 062 behaviour, unchanged. For registered invitees it is pinned by `organization-user-associates/us2-invitee-responds.spec.ts` (US2-AS3, US2-AS5) and `server-api/.../notifications/organization/associates.it-spec.ts` (accept, withheld Owner, REJECT). |
| US2-AS1 — no push notification for the account-less recipient | **Partial** | In-app absence is asserted (`associate-email-invitation.it-spec.ts`). Push absence is not. |
| FR-016 — resend refused for a record on a platform-level role set | **Not covered** (server unit spec only) | No spec creates a platform-level email invitation. |
| US1-AS2 — the date column of the pending row | **Not covered** | The row's role, status and actions are asserted, but its date is not. |

## Port to server-go — what runs now (test-suites#799, 2026-12-10)

Ported from the legacy bodies (`git show d0a79b7:<path>`) and run live on server-go `8483734` with client-web `65fec90`. Plan and per-case record: `client-web/src/functional-e2e/organization-server-go-port/organization-server-go-port-test-plan.md`.

| Case | Automated by | Result |
|---|---|---|
| E1-AS1 | `organization-email-invitations/us1-invite-by-email.spec.ts` › US1-AS1 … an organization admin who is not a platform admin sees all of them | passes live |
| E1-AS2 / AS4 / AS7 | `organization-email-invitations/us1-invite-by-email.spec.ts` › US1-AS2 → AS4 → AS7 (three tests) | kept skipped — DEFECT-2 and DEFECT-11 |
| E1-AS5 | `organization-email-invitations/us1-invite-by-email.spec.ts` › US1-AS5 a picked user, a new address, a registered address… | kept skipped — DEFECT-2 and DEFECT-11 |
| E1-AS6 | `organization-email-invitations/us1-invite-by-email.spec.ts` › US1-AS6 with six admins an email invitation offering Admin… | kept skipped — DEFECT-2 |
| E2-AS1 | `organization-email-invitations/us2-invitee-signup.spec.ts` › US2-AS1 / US2-AS7 exactly one mail reaches the address… | kept skipped — DEFECT-11 and DEFECT-2 |
| E2-AS2a / AS2b | `organization-email-invitations/us2-invitee-signup.spec.ts` › US2-AS2 follow the link… / the invitation dialog opens in… (Dutch) | kept skipped — DEFECT-11 and DEFECT-2 |
| E2-AS3 / AS4 | `organization-email-invitations/us2-invitee-signup.spec.ts` › US2-AS3 accepting makes the invitee an associate and an admin… / US2-AS4 registering succeeds… | kept skipped — DEFECT-2 |
| E2-AS6 | `organization-email-invitations/us2-invitee-signup.spec.ts` › US2-AS6 the pending table shows the invitee by name… | kept skipped — DEFECT-2 |
| E3-TR | `organization-email-invitations/us3-as1-two-rows.spec.ts` › US3-AS1: Resend A then B back-to-back… | kept skipped — DEFECT-11 and the throttle CLIENT GAP |
| E3-AS1 | `organization-email-invitations/us3-resend.spec.ts` › US3-AS1: one click sends exactly one more email naming the resending admin… | kept skipped — DEFECT-11 and DEFECT-2 |
| E3-AS3a | `organization-email-invitations/us3-resend.spec.ts` › US3-AS3: a second click on the same row is refused with the readable message… | kept skipped — DEFECT-11 and the throttle CLIENT GAP |
| E3-AS3b | `organization-email-invitations/us3-resend.spec.ts` › US3-AS3: after the window the same address can be resent again (`@local-stack`) | kept skipped — ENVIRONMENT LIMIT (300 s) and DEFECT-11 |
