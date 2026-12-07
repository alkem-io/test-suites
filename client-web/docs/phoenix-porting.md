# Porting client-web specs to Phoenix

The suites run against a Phoenix stack (the Go server rewrite) through `@alkemio/tests-lib`, which was rewritten
Phoenix-native (`lib/README.md`). The UI is largely the same; what changes is how a spec signs in and builds its
preconditions. This is the checklist for porting a spec area.

## Running

```bash
# Phoenix local stack (gateway :3400, Swarmail :8405) — see lib/README.md
cp .env.default .env            # Phoenix values; PW_BROWSER=chromium (no Google Chrome needed)
npx playwright test --config=config/playwright.config.nightly.ts --project="<Suite>" --reporter=list
pnpm --filter @alkemio/tests-lib run test:contract   # the lib itself
```

Global setup provisions every persona (Kratos registration + verification, platform roles, harness plan).
Persona sessions are written as storage state (BFF cookie + cookie consent) — no login form except in the
authentication suite.

## Mechanical replacements

| Legacy | Phoenix |
|---|---|
| `TestScenarioFactory`, `TestScenarioConfig`, `OrganizationWithSpaceModel`, `SpacePrivacyMode`, `CommunityMembershipPolicy` from `@alkemio/tests-lib[/…]` | from `../helpers/scenario.helper` (legacy-shaped adapter over the Phoenix factory) |
| `TestUser`, `TestUserManager`, `UniqueIDGenerator` | still from `@alkemio/tests-lib` (`TestUserManager.users.<key>.email/id/displayName/handle`) |
| `space.nameId` | unchanged (= the space's `handle`; URLs `/<handle>`, `/<l0>/challenges/<l1>`, `…/opportunities/<l2>`) |
| `space.community.roleSetId`, `space.collaboration.calloutsSetId` | the space id itself (roles are set on the space, posts are created under it) |
| `readMyUser(actor).me.user` | `readViewer(actor).viewer` (`actor` has `id`, `about.displayName`, `handle`, `email`, `firstName`, `lastName`; `account.id`) |
| `findUsersPaginated({ email })` | `listActors({ email }, TestUser.GLOBAL_ADMIN)` |
| `assignRoleToUser(userId, roleSetId, RoleName.X)` | L0: `addToSpaceByInvitation(spaceId, { id, actor }, roles, inviter)`; subspace: `addToSubspace(spaceId, userId, roles, granter)`; or `setRoles(spaceId, userId, [...all roles], actor)` once a member |
| `removeRoleFromUser` | `setRoles(spaceId, userId, remainingRoles, admin)` (`[]` removes the member) |
| `RoleName.Member/Lead/Admin` | `SpaceRole.MEMBER/LEAD/ADMIN` (`'member'`, `'lead'`, `'admin'`) |
| `updateSpaceSettings(id, { privacy, membership, collaboration })` | `updateSpaceSettings(id, { membership_policy: 'open' \| 'applications' \| 'invitations', allow_callouts, allow_subspaces, inherit_membership, allow_guests, … }, actor)`; privacy → `setSpaceAudience(id, Audience.Public \| Restricted)` |
| `createCalloutOnCalloutsSet`, `createContributionOnCallout` | `createPost({ parent: spaceId \| postId, stage, kind, responseKind, displayName, publish: true }, actor)` |
| `sendMessageToRoom` / comments | `matrixClient(actor).sendMessage(await matrixRoomId(post.room.id), text)` |
| `getVerificationLinkFor`, `getRecoveryLinkFor` | `waitForVerificationLink(email, since?)`, `waitForRecoveryLink(email, since?)` |
| `getMailsData`, `getMailsToSince`, `deleteMailSlurperMails` | `markMailbox()`, `waitForMail({ to, subject, since })`, `listMails(...)`; never wipe |
| `registerInKratosOrFail` + `verifyInKratosOrFail` + `getUserToken` | `registerTestUser({ email?, name? })` → `{ id, email, identityId, session }` |
| `getUserToken(email)` → `{ bearerToken }` | `{ email }` or `{ session }` actor (cookie sessions; there are no bearer tokens) |
| `deleteUser`, `deleteSpace`, `deleteOrganization` | PHOENIX GAP — no deletion; `deleteIdentity(identityId)` removes the Kratos side only |
| error code `FORBIDDEN_POLICY`, `BAD_USER_INPUT` | `PhoenixErrorCode.FORBIDDEN / NOT_FOUND / VALIDATION`; hidden things read as NOT_FOUND / null |

## Phoenix behaviour to expect

- Top-level space: members enter only by join (open policy), apply + approve, or invite + accept — no direct grant.
- No organizations, VCs, innovation packs (creation), space/user/org deletion.
- Post kinds replace callout framings: `text`, `document`, `link`, `cta`, `gallery`, `poll`, `event`, `contributors`,
  `spaces`, `form`, `task_board`. Link responses could not be created through the API (VALIDATION AKB01).
- Registration does not show "Verify your email" (no `show_verification_ui` hook in Phoenix's Kratos).
- The admin persona gets content-full-access, resource-admin, license-manager and support on top of its seeded
  roles (granted by a roles-admin deputy, since Phoenix forbids self-assignment).

## Marking what cannot run

- A whole file that needs a missing capability: `test.skip(true, 'PHOENIX GAP: <capability>')` at the top of the
  describe, with a comment naming it.
- One case: `test.skip('… (PHOENIX GAP: …)', …)`; a step inside a walk that cannot run (e.g. a UI delete): remove it
  with a `// PHOENIX GAP:` comment explaining what was left out.
- Something you could not make work and cannot attribute to Phoenix: `COULD NOT MAKE WORK:` with the evidence.
