# Space Applications Management - Test Plan v2

## Application Overview

The Alkemio platform provides a multi-level space hierarchy (Space → Subspace → Subsubspace) with application-based membership. The application workflow allows non-members to apply for membership, complete questionnaires, and have their applications reviewed by space administrators with inherited permissions.

**Key Features:**

- **3-Level Space Hierarchy**: Level 0 (Space), Level 1 (Subspace), Level 2 (Subsubspace)
- **Privacy Indicators**: Lock icons indicate private spaces
- **Application Workflow**: Apply → Answer Questions → Review → Approve/Reject/Delete
- **Inherited Admin Permissions**: Admin rights cascade down the hierarchy
- **Notification System**: Real-time notifications for applicants and reviewers
- **Application Management**: View questionnaires, approve, reject, or delete applications

**User Roles:**

- **Applicant**: `${TestUser.NON_SPACE_MEMBER}@alkem.io` - Non-member applying to spaces
- **Level 0 Member**: `${TestUser.SPACE_MEMBER}@alkem.io` - Member of Level 0 only
- **Level 1 Member**: `${TestUser.SUBSPACE_MEMBER}@alkem.io` - Member of Level 1 only
- **Level 2 Member**: `${TestUser.SUBSUBSPACE_MEMBER}@alkem.io` - Member of Level 2 only
- **Level 0 Admin**: `${TestUser.SPACE_ADMIN}@alkem.io` - Admin of all 3 levels
- **Level 1 Admin**: `${TestUser.SUBSPACE_ADMIN}@alkem.io` - Admin of Level 1 & 2
- **Level 2 Admin**: `${TestUser.SUBSUBSPACE_ADMIN}@alkem.io` - Admin of Level 2 only

**Navigation Elements:**

- **Settings Access**: Cog icon in subheader navigation menu
- **Notifications**: Bell icon in upper right corner
- **Community Tab**: Subnavigation within settings
- **Subspaces Section**: Found in subheader navigation on space pages

**Important:**

- **Subspace Visibility**: Subspaces are visible to **direct members of their parent space** OR when the parent space is **public**. This means:
  - Non-members can only see Level 0 (root) spaces
  - Level 0 members can see Level 1 subspaces (but NOT Level 2)
  - Level 1 members can see Level 2 subsubspaces (but nothing deeper)
  - Once a user is a member of a space, they can find its direct child subspaces under the `Subspaces` section in the subheader navigation on the space page.
  - **When a Level 0 space is public**, non-members can also see Level 1 subspaces and apply to them directly (see "Public Parent Space" section below).
- **Membership is NOT Inherited**: Being a member of a space does NOT automatically make you a member of its child spaces (subspaces). Users must apply separately to each level and have their application approved by an admin for that specific space level. For example, being a member of Level 0 (Space) allows you to see Level 1 (Subspace) cards, but you still need to apply and be approved to become a member of Level 1.
- **L0 Apply Button Location**: The About page (`/about`) always carries the Apply button for a Level 0 space. On a **public** L0 space the dashboard shows exactly one enabled Apply button to a non-member as well (per-tab sidebar widget, client-web#10194, since `0.163.0`). Non-members of a **private** space are redirected to `/about` automatically and never see the dashboard.
- **Non-Parent-Member Subspace Applications**: When a Level 0 space is public and has `allowSubspaceAdminsToInviteMembers` enabled, users who are NOT members of the parent space can apply directly to Level 1 subspaces. The client trusts the server-granted `ROLESET_ENTRY_ROLE_APPLY` privilege instead of inferring eligibility from parent membership.

---

## Test Scenarios

**Seed:** `./client-web/src/functional-e2e/applications/seed-applications.spec.ts`

**Test Optimization Notes:**

- For improved performance, sign in users once in `test.beforeAll()` or `test.beforeEach()` hooks and reuse the authenticated browser page/context across multiple tests within the same describe block, rather than signing in separately for each test.
- Tests should create the base scenario using `TestScenarioFactory.createBaseScenario()` in `test.beforeAll()` and use the returned `baseScenario` object to access dynamic space properties (e.g., `baseScenario.space.about.profile.displayName`, `baseScenario.space.nameId`) instead of hardcoded values.
- Remember to clean up the scenario in `test.afterAll()` using `TestScenarioFactory.cleanUpBaseScenario(baseScenario)`.
- The 2.x cases assert an in-app notification in the bell dialog. The fixed personas are shared with the server-api suite, whose notification specs leave email + in-app switched OFF, and the nightly runs server-api before Playwright on the same database. Each spec therefore makes sure the two settings it depends on are ON in `test.beforeAll()` (`space.admin.communityApplicationReceived` for the admin, `user.membership.spaceCommunityJoined` for the applicant) via `ensureApplicationNotifications()` from `helpers/notification-settings.helper.ts`. ON is the server default and the settings are left ON: there is nothing to restore in `test.afterAll()`, and restoring would switch them off under another Applications file still running (conventions §8 › Suite parallelism, rule 2). Do not skip the call and rely on the server defaults.
- The bell is read through `expectApplicantNotified` / `adminApplicationNotification` (`applications.helpers.ts`), which load the home page and open the bell again until THIS Space's entry is there, for up to 60 s. The suite runs on the `long` tier so that wait fits in the test's budget.

---

## Level 0 (Space) Test Suite

### 1. Space Discovery and Privacy Indicators

#### 1.0 Apply Button Shown to a Non-Member on a Public L0 Space Dashboard

**Prerequisites:**

- User is already signed in as `${TestUser.NON_SPACE_MEMBER}@alkem.io` (reuse authenticated page from previous test)

**Steps:**

1. Create a dedicated **public** Level 0 space (`publicScenario`, the shared `baseScenario` space is private and would redirect) and navigate to its dashboard (`publicScenario.space.nameId`, NOT `/about`)
2. Verify exactly one enabled "Apply" button is visible on the dashboard (the sidebar action)

**Expected Results:**

- The dashboard renders for the non-member
- One enabled Apply button is present, rendered by the per-tab sidebar widget
- The About page (`/about`) keeps its own Apply button — 1.1 below still applies from there

**Notes:**

- History: PR #10000 removed the Apply button from the L0 dashboard, and this case originally
  asserted its absence. client-web#10194 (per-tab sidebar widgets, shipped in `0.163.0`) brought it
  back as a sidebar action for non-members, so the assertion was inverted on 10.09 during the
  Release 75 verification. Keep this case in step with the sidebar-widget behaviour, not with #10000.
- On a private space, `CrdSpaceProtectedRoutes` still redirects non-members to `/about`; that path
  is not exercised here.

#### 1.1 Submit Application to Level 0 Space

**Prerequisites:**

- User is already signed in as `${TestUser.NON_SPACE_MEMBER}@alkem.io` (reuse authenticated page from previous test)

**Steps:**

1. Navigate to Level 0 Space **About page** (use `baseScenario.space.nameId` + `/about`)
2. Locate and click the "Apply" button on the About page
3. Verify questionnaire modal/form appears
4. Fill in questionnaire fields with test data:
   - Answer all required questions
   - Example: "I am interested in collaborating on this space"
5. Submit the application
6. Verify success confirmation appears (popup/notification)
7. Verify the Apply button is replaced with "Application Pending" or similar status message

**Expected Results:**

- Apply button is clickable on the About page
- Questionnaire modal/form opens upon clicking Apply
- All form fields are accessible and editable
- Submit button becomes enabled after filling required fields
- Success confirmation popup/notification appears after submission
- Original Apply button is no longer visible
- Page displays "Application Pending" or similar status indicator
- User cannot submit duplicate application to the same space

#### 1.2 View Pending Applications as Space Admin

**Prerequisites:**

- An application has been submitted to Level 0 Space (from test 1.1)

**Steps:**

1. Sign in as `${TestUser.SPACE_ADMIN}@alkem.io`
2. Navigate to home page
3. Click on the Level 0 Space card to navigate to the space page
4. Locate and click the space settings icon (cog icon from Material UI)
5. Verify navigation to space settings page
6. Under the div with `data-testid="space-settings"`, locate and click the "Community" tab
7. Verify "Pending applications & invitations" section is visible
8. Verify the submitted application from test 1.1 appears in the list

**Expected Results:**

- Space admin can access the space page
- Settings cog icon is visible and clickable
- Settings page displays with `data-testid="space-settings"`
- Community tab is visible and accessible
- "Pending applications & invitations" section displays
- Previously submitted application is visible in the pending list
- Application shows relevant details (applicant name, submission date, etc.)

---

### 2. Application Management

#### 2.1 Reject Application to Level 0 Space

**Prerequisites:**

- Two authenticated browser pages:
  - Non-space member: `${TestUser.NON_SPACE_MEMBER}@alkem.io`
  - Space admin: `${TestUser.SPACE_ADMIN}@alkem.io`

**Steps:**

1. **As Non-Space Member:**
   - Navigate to home page
   - Click on the Level 0 Space card
   - Click the "Apply" button
   - Fill in the required questionnaire fields with test data
   - Submit the application
   - Verify success confirmation appears

2. **As Space Admin:**
   - Navigate to home page
   - Click on the Level 0 Space card to navigate to the space page
   - Click the space settings icon (cog icon)
   - Click the "Community" tab under `data-testid="space-settings"`
   - Locate the pending application from the non-space member in "Pending applications & invitations"
   - Click on the application to view details or locate the reject action
   - Click the "Reject" button/action for the application
   - Verify rejection confirmation (dialog/notification)
   - Confirm the rejection action
   - Verify the application is removed from the pending list or marked as rejected

3. **Verify Notification as Non-Space Member:**
   - Navigate to home page
   - Click the notifications bell icon (button with aria-label "Notifications Button")
   - Verify notification modal/panel appears
   - Verify the notification contains text indicating the application was declined

**Expected Results:**

- Non-space member can successfully submit an application
- Space admin can view the pending application in Community settings
- Reject action/button is visible and accessible for the application
- Rejection confirmation dialog appears when rejecting
- After confirmation, the application is removed from pending list
- Application no longer appears in the pending applications list
- Non-space member receives a notification about the declined application
- Notification bell icon is accessible and clickable
- Notification panel displays with the declined application message
- Non-space member can still see "Apply" button to reapply if desired

#### 2.2 Archive Application to Level 0 Space

**Prerequisites:**

- Two authenticated browser pages:
  - Non-space member: `${TestUser.NON_SPACE_MEMBER}@alkem.io`
  - Space admin: `${TestUser.SPACE_ADMIN}@alkem.io`

**Steps:**

1. **As Non-Space Member:**
   - Navigate to home page
   - Click on the Level 0 Space card
   - Click the "Apply" button
   - Fill in the required questionnaire fields with test data
   - Submit the application
   - Verify success confirmation appears

2. **As Space Admin:**
   - Navigate to home page
   - Click on the Level 0 Space card to navigate to the space page
   - Click the space settings icon (cog icon)
   - Click the "Community" tab under `data-testid="space-settings"`
   - Locate the pending application from the non-space member in "Pending applications & invitations"
   - Click on the application to view details or locate the archive/delete action
   - Click the row's "Reject and remove application" action (named "Delete" before client-web#10499; on a `new` application it sends REJECT then ARCHIVE)
   - Verify archive confirmation (dialog/notification)
   - Confirm the archive action
   - Verify the application is removed from the pending list
   - Verify on the server that the application is now `archived` (it was `new` before the action; a plain Reject, 2.1, leaves it `rejected`)

3. **Verify Notification as Non-Space Member:**
   - Navigate to home page
   - Click the notifications bell icon (button with aria-label "Notifications Button")
   - Verify notification modal/panel appears
   - Verify the notification contains text indicating the application was declined

**Expected Results:**

- Non-space member can successfully submit an application
- Space admin can view the pending application in Community settings
- Delete/Archive action/button is visible and accessible for the application
- Archive confirmation dialog appears when deleting
- After confirmation, the application is removed from pending list
- The application's server state is `archived`
- Application no longer appears in the pending applications list
- Non-space member receives a notification about the declined application
- Notification bell icon is accessible and clickable
- Notification panel displays with the declined application message
- Non-space member can still see "Apply" button to reapply if desired

#### 2.3 View and Approve Application to Level 0 Space

**Prerequisites:**

- Two authenticated browser pages:
  - Non-space member: `${TestUser.NON_SPACE_MEMBER}@alkem.io`
  - Space admin: `${TestUser.SPACE_ADMIN}@alkem.io`

**Steps:**

1. **As Non-Space Member:**
   - Navigate to home page
   - Click on the Level 0 Space card
   - Click the "Apply" button
   - Fill in the required questionnaire fields with test data
   - Submit the application
   - Verify success confirmation appears

2. **As Space Admin:**
   - Navigate to home page
   - Click on the Level 0 Space card to navigate to the space page
   - Click the space settings icon (cog icon)
   - Click the "Community" tab under `data-testid="space-settings"`
   - Locate the pending application from the non-space member in "Pending applications & invitations"
   - Click the "View" button (Material UI eye icon - `VisibilityOutlinedIcon`) for the application
   - Verify questionnaire answers modal appears
   - Review the questionnaire responses submitted by the applicant
   - Locate the "Approve" button at the bottom of the modal
   - Click the "Approve" button
   - Verify the modal closes
   - Verify the application status changes to "Application Approved"

3. **Verify Notification as Non-Space Member:**
   - Navigate to home page
   - Click the notifications bell icon (button with aria-label "Notifications Button")
   - Verify notification modal/panel appears
   - Verify the notification contains "Welcome to the community" message

**Expected Results:**

- Non-space member can successfully submit an application
- Space admin can view the pending application in Community settings
- View/Eye icon button is visible and accessible for the application
- Clicking the view button opens a modal displaying questionnaire answers
- Modal shows all questions and the applicant's responses
- Modal has "Approve" and possibly other action buttons at the bottom
- Approve button is clickable
- After approval, the modal closes automatically
- Application status changes to "Application Approved" in the list
- Non-space member receives a "Welcome to the community" notification
- Notification bell icon is accessible and clickable
- Notification panel displays with the welcome message
- Non-space member becomes a member of the space
- Space card/page reflects the user's new membership status

#### 2.4 View and Reject Application to Level 0 Space

**Prerequisites:**

- Two authenticated browser pages:
  - Non-space member: `${TestUser.NON_SPACE_MEMBER}@alkem.io`
  - Space admin: `${TestUser.SPACE_ADMIN}@alkem.io`

**Steps:**

1. **As Non-Space Member:**
   - Navigate to home page
   - Click on the Level 0 Space card
   - Click the "Apply" button
   - Fill in the required questionnaire fields with test data
   - Submit the application
   - Verify success confirmation appears

2. **As Space Admin:**
   - Navigate to home page
   - Click on the Level 0 Space card to navigate to the space page
   - Click the space settings icon (cog icon)
   - Click the "Community" tab under `data-testid="space-settings"`
   - Locate the pending application from the non-space member in "Pending applications & invitations"
   - Click the "View" button (Material UI eye icon - `VisibilityOutlinedIcon`) for the application
   - Verify questionnaire answers modal appears
   - Review the questionnaire responses submitted by the applicant
   - Locate the "Reject" button at the bottom of the modal
   - Click the "Reject" button
   - Verify rejection confirmation dialog appears (if applicable)
   - Confirm the rejection action if needed
   - Verify the modal closes
   - Verify the application status changes to "Application Rejected"

3. **Verify Notification as Non-Space Member:**
   - Navigate to home page
   - Click the notifications bell icon (button with aria-label "Notifications Button")
   - Verify notification modal/panel appears
   - Verify the notification contains text indicating the application was declined

**Expected Results:**

- Non-space member can successfully submit an application
- Space admin can view the pending application in Community settings
- View/Eye icon button is visible and accessible for the application
- Clicking the view button opens a modal displaying questionnaire answers
- Modal shows all questions and the applicant's responses
- Modal has "Reject" and possibly other action buttons at the bottom
- Reject button is clickable
- Rejection confirmation may appear (implementation-dependent)
- After rejection, the modal closes automatically
- Application status changes to "Application Rejected" in the list
- Non-space member receives a notification about the declined application
- Notification bell icon is accessible and clickable
- Notification panel displays with the declined application message
- Non-space member can still see "Apply" button to reapply if desired

#### 2.5 Approve Application Directly from Data Grid

**Prerequisites:**

- Two authenticated browser pages:
  - Non-space member: `${TestUser.NON_SPACE_MEMBER}@alkem.io`
  - Space admin: `${TestUser.SPACE_ADMIN}@alkem.io`

**Steps:**

1. **As Non-Space Member:**
   - Navigate to home page
   - Click on the Level 0 Space card
   - Click the "Apply" button
   - Fill in the required questionnaire fields with test data
   - Submit the application
   - Verify success confirmation appears

2. **As Space Admin:**
   - Navigate to home page
   - Click the notifications bell icon (button with aria-label "Notifications Button")
   - Verify notification panel appears
   - Verify the notification contains text about a new application being received
   - Click on the new application notification
   - Verify navigation to the space settings community page
   - Locate the pending application from the non-space member in "Pending applications & invitations"
   - Click the "Approve" button (Material UI check circle icon - `CheckCircleOutlinedIcon`) directly from the data grid
   - Verify the application status changes to "Application Approved"

3. **Verify Notification as Non-Space Member:**
   - Navigate to home page
   - Click the notifications bell icon (button with aria-label "Notifications Button")
   - Verify notification modal/panel appears
   - Verify the notification contains "Welcome to the community" message

**Expected Results:**

- Non-space member can successfully submit an application
- Space admin receives a notification about the new application
- Notification bell icon is accessible and clickable on the home page
- Notification panel displays with the new application message
- Clicking the notification navigates directly to the space settings community page
- Space admin can view the pending application in Community settings
- Approve/Check circle icon button is visible and accessible directly in the data grid row
- Clicking the approve button directly approves the application without opening a modal
- Application status changes to "Application Approved" in the list
- Non-space member receives a "Welcome to the community" notification
- Notification bell icon is accessible and clickable for the applicant
- Notification panel displays with the welcome message for the applicant
- Non-space member becomes a member of the space
- Space card/page reflects the user's new membership status

---

#### 2.6 The approved applicant can then open the Space (W2 Tier 1 item 13, 2026-11-09)

**Spec:** `space-applications-level-0.spec.ts › 2.6 The approved applicant can then open the Space and read its member-only content`. Journey D2 → D8 positive (client-net audit): no case proved the approval GRANTS anything.

**Setup:** the shared `beforeEach` (fresh private L0, policy Applications, one published post callout — `addPostCallout: true` — applied for in the UI by `non.space`).

**Steps / oracles:**

1. Positive control before the decision: `non.space` is not in the Space's MEMBER role set (`userIdsInRole`, lib `readRoleSetUsersInRole`); opening `/<space>` lands on `/<space>/about` with the About dialog and no content feed.
2. The admin clicks Approve on the row; the row moves to "Application approved".
3. Server: `non.space` appears in the MEMBER role set (polled).
4. UI, same persona: `/<space>` now opens the Space itself — exact h1, the member-only post callout heading in the content feed, URL without `/about`, no About dialog.

**Regression it catches:** approval that flips the application state without granting membership, or membership that does not grant READ on the content.

### Applicant bell assertions scoped to the Space (W2 Tier 1 item 13, 2026-11-09)

The applicant (`non.space`) is a shared persona whose bell holds entries from earlier cases and earlier nights, so the unscoped `toContainText(/declined/i)` / `/Welcome to the community/i` passed on history (client-net audit § 2, B5). Each was followed by a scoped one (`applications.helpers.ts › applicantNotificationEntry`), and since test-suites#749 the scoped one alone remains (it implies the unscoped text): a notification button whose text is the full subject carrying THIS run's space name —

- approved: `<space> - Welcome to the community!` (USER_SPACE_COMMUNITY_JOINED)
- declined: `… declined your application to join <space>` (USER_SPACE_COMMUNITY_APPLICATION_DECLINED)

L0 2.1–2.5 use the L0 name; L1 2.1–2.5 and L1-public-parent 2.1/2.2 use the subspace name. The L0 name is run-unique from the scenario factory; the subspace name is not (the factory names it `l1-<scenario name>`, the same in every case and every night), so both L1 files create their scenarios through `withUniqueSubspaceName` (CodeRabbit on #716). Without it, a declined entry left by L1 2.1 satisfied the scoped check in 2.2 and 2.4. 2.2 ("Archive") now asserts a declined notification for THIS space: since client-web#10499 the row action on a new application is "Reject and remove application" (it rejects first), so the declined entry is the expected product behaviour, not an artefact.

**Locator repairs in the same change (client-web#10499).** The row now carries "Reject" and "Reject and remove application"; the non-exact `name: 'Reject'` hit both (strict-mode red in 2.1/2.4 at every level on the local stack's develop client), and the row's "Delete" action is now "Reject and remove application". Both locators are now exact. Nothing was relaxed.

**No new shared-persona mutation.** The new case changes only `non.space`'s membership of this run's own Space, which is deleted with it; the snapshot → enable → restore of in-app channels that existed at the time (`enableApplicationNotifications`) was untouched and nothing was added to it. test-suites#749 later replaced it with `ensureApplicationNotifications`, which leaves the channels on (see Test Optimization Notes).

**Red-proofs (local stack, 2026-11-09):**

| Mutation (temporary) | Case | Red at |
|---|---|---|
| scoped declined entry for `<space name>x` (another space) right after the old unscoped `/declined/i`, which passed on the same panel | L0 2.1 | `button` with `declined your application to join l0-seed-space-applica-…x` not found |
| the Approve click removed | L0 2.6 | the MEMBER role-set read-back never contains the applicant (`expect.poll … toContain`) |

**2.2 "Archive" pinned on the server (QA challenge on #716, 2026-11-10).** After the locator repair, 2.2 asserted exactly what 2.1 asserts: the row leaves the "Application received" list, and the applicant gets a declined entry for this space. Both are also true of a plain Reject, so the case's own behaviour, the archive, was unpinned. L0 and L1 2.2 now read the role set's applications (`applications.helpers.ts › applicationStates`, lib `readRoleSetApplications`, platform admin):

- before the action, `['new']`;
- after the confirm, `['archived']`, polled.

"Reject and remove application" sends REJECT then ARCHIVE (client-web `useCommunityTabData › pendingDelete`). Red-proof, local stack: with the plain "Reject" clicked in L0 2.2 instead, the poll went red, expected `["archived"]`, received `["rejected"]`.

**Server constants now asserted:** the application lifecycle state names `new` / `archived` (2.2, rebaseline candidates). The two subjects are client i18n strings (`crd/i18n/common` `components.inAppNotifications.type.*`), interpolated with server data (space display name).

**Pre-existing reds, not touched:** `10419 IO-2` and `IO-3` fail on the local stack (develop client) at `navigation "Innovation flow phases"` not found on the subspace page — red on the unmodified baseline too; out of scope here. On test-alkem.io (2026-11-09, two runs of the three application files) both are green, so the red belongs to the local client build, not to the specs.

---

## Level 1 (Subspace) Test Suite

### 1. Subspace Discovery and Privacy Indicators

#### 1.1 View Private Level 1 Subspace Card as Non-Member

**Prerequisites:**

- User must be a member of the Level 0 (parent) Space to see Level 1 Subspaces

**Steps:**

1. Sign in as `${TestUser.NON_SPACE_MEMBER}@alkem.io` (non-member who becomes Level 0 member first)
2. Navigate to the Level 0 Space page (use `baseScenario.space.nameId`)
3. Click on the "Subspaces" section in the subheader navigation
4. Locate the Level 1 Subspace card
5. Verify the card displays:
   - Subspace information (name, description, banner/avatar)
   - Lock icon (Material UI `LockOutlinedIcon` - verify using `data-testid="LockOutlinedIcon"`)
6. Click on the subspace card
7. Verify navigation to the subspace About page (URL pattern: `/{spaceNameId}/challenges/{subspaceNameId}`)
8. Verify the About page displays:
   - Subspace details and information
   - Apply button or prompt to apply for membership

**Expected Results:**

- Level 1 Subspace card is visible in the Subspaces section
- Lock icon (`LockOutlinedIcon`) is clearly displayed on the card
- Card contains subspace information (display name, tagline, visual elements)
- Clicking the card navigates to the subspace About page with correct URL pattern
- About page shows subspace information and prompts non-member to apply
- Apply button is visible and accessible

#### 1.2 Submit Application to Level 1 Subspace

**Prerequisites:**

- User is already signed in as `${TestUser.NON_SPACE_MEMBER}@alkem.io` (reuse authenticated page from previous test)
- User is a member of Level 0 Space but not Level 1 Subspace

**Steps:**

1. Navigate to Level 1 Subspace About page (use `baseScenario.space.nameId` and `baseScenario.subspace.nameId`)
   - URL pattern: `/{spaceNameId}/challenges/{subspaceNameId}/about`
2. Locate and click the "Apply" button
3. Verify questionnaire modal/form appears
4. Fill in questionnaire fields with test data:
   - Answer all required questions
   - Example: "I am interested in collaborating on this subspace"
5. Submit the application
6. Verify success confirmation appears (popup/notification)
7. Verify the Apply button is replaced with "Application Pending" or similar status message

**Expected Results:**

- Apply button is clickable on the About page
- Questionnaire modal/form opens upon clicking Apply
- All form fields are accessible and editable
- Submit button becomes enabled after filling required fields
- Success confirmation popup/notification appears after submission
- Original Apply button is no longer visible
- Page displays "Application Pending" or similar status indicator
- User cannot submit duplicate application to the same subspace

#### 1.3 View Pending Applications as Subspace Admin

**Prerequisites:**

- An application has been submitted to Level 1 Subspace (from test 1.2)

**Steps:**

1. Sign in as `${TestUser.SUBSPACE_ADMIN}@alkem.io` (admin of Level 1 & 2)
2. Navigate to the Level 1 Subspace page (URL pattern: `/{spaceNameId}/challenges/{subspaceNameId}`)
3. Locate and click the Settings button (button with aria-label "Settings")
4. Verify navigation to subspace settings page
5. Under the div with `data-testid="subspace-settings"`, locate and click the "Community" tab
6. Verify "Pending applications & invitations" section is visible
7. Verify the submitted application from test 1.2 appears in the list

**Expected Results:**

- Subspace admin can access the subspace page
- Settings button is visible and clickable
- Settings page displays with `data-testid="subspace-settings"`
- Community tab is visible and accessible
- "Pending applications & invitations" section displays
- Previously submitted application is visible in the pending list
- Application shows relevant details (applicant name, submission date, etc.)

---

### 2. Subspace Application Management

**Note:** These tests follow the same patterns as Level 0 tests (2.1-2.5) but operate on Level 1 Subspaces with the following key differences:

- **URL Pattern**: `/{spaceNameId}/challenges/{subspaceNameId}` instead of `/{spaceNameId}`
- **Settings Element**: Button with aria-label "Settings" instead of icon with data-testid
- **Settings Container**: `data-testid="subspace-settings"` instead of `data-testid="space-settings"`
- **Applicant**: `${TestUser.NON_SPACE_MEMBER}@alkem.io` (same as Level 0, but must be Level 0 member first to see subspaces)
- **Admin**: `${TestUser.SUBSPACE_ADMIN}@alkem.io` (admin of Level 1 & 2)
- **Data Model**: Use `baseScenario.subspace` instead of `baseScenario.space`
- **Applying in `beforeEach`**: `/challenges/{subspaceNameId}/about` renders **two** "Apply" buttons for a non-member — one in the page body and one in the About dialog the route opens on top of it, a beat later. Both Level-1 `beforeEach` hooks apply through `applications.helpers.ts::applyFromSubspaceAboutDialog`, which scopes every step to its own dialog (About → questionnaire → "Application submitted"). An unscoped `getByRole('button', { name: 'Apply' })` either hit the body button behind the dialog overlay or opened the questionnaire **under** the About dialog, where its fields are `aria-hidden` — the seven `beforeEach` time-outs of nightly run 40707979543 (2026-10-28). Never relax the scoping back to the page.

#### 2.1 Reject Application to Level 1 Subspace

Follow the same steps as Level 0 test 2.1, substituting Level 1 Subspace references and using the differences noted above.

#### 2.2 Archive Application to Level 1 Subspace

Follow the same steps as Level 0 test 2.2, substituting Level 1 Subspace references and using the differences noted above.

#### 2.3 View and Approve Application to Level 1 Subspace

Follow the same steps as Level 0 test 2.3, substituting Level 1 Subspace references and using the differences noted above.

#### 2.4 View and Reject Application to Level 1 Subspace

Follow the same steps as Level 0 test 2.4, substituting Level 1 Subspace references and using the differences noted above.

#### 2.5 Approve Application Directly from Data Grid

Follow the same steps as Level 0 test 2.5, substituting Level 1 Subspace references and using the differences noted above. The admin will receive a notification about a new subspace application and can navigate directly to the subspace community settings to approve it.

---

## Level 1 Subspace — Public Parent Space Test Suite

**Spec file:** `space-applications-level-1-public-parent.spec.ts`

This suite covers the new flow introduced by PR #9986 and PR #10000: when a Level 0 space is **public** and has `allowSubspaceAdminsToInviteMembers` enabled, a user who is **NOT a member of the parent space** can apply directly to Level 1 subspaces. The client trusts the server-granted `ROLESET_ENTRY_ROLE_APPLY` privilege instead of checking parent membership.

**Seed configuration:**

- Level 0 Space: **Public**, Applications policy, `allowSubspaceAdminsToInviteMembers: true`
- Level 1 Subspace: **Private**, Applications policy
- Applicant (`NON_SPACE_MEMBER`): **NOT** a member of Level 0
- Subspace Admin (`SUBSPACE_ADMIN`): Admin of Level 1

### 1. Subspace Discovery via Public Parent

#### 1.1 Non-parent-member can see L1 subspace card from public L0 space

**Steps:**

1. Navigate to the public L0 space as a non-member
2. Click on the "Subspaces" tab
3. Verify the L1 subspace card is visible
4. Verify the "Private" indicator is shown on the subspace card

**Expected Results:**

- The non-member can see the L0 space dashboard (it's public)
- The Subspaces tab is visible and clickable
- The L1 subspace card is displayed in the Subspaces grid
- The subspace card shows a "Private" label

#### 1.2 Non-parent-member can apply to L1 subspace from About dialog

**Steps:**

1. Navigate to the L1 subspace About page
2. Locate and click the "Apply" button on the About dialog
3. Fill in the questionnaire fields
4. Submit the application
5. Verify success confirmation ("Application submitted") appears
6. Close the success dialog

**Expected Results:**

- The About page/dialog is reachable despite the user not being a parent member
- The "Apply" button is visible (server grants `ROLESET_ENTRY_ROLE_APPLY`)
- The questionnaire opens and accepts answers
- The application is submitted successfully
- Success dialog confirms the submission

#### 1.3 View Pending Application as Subspace Admin

**Steps:**

1. As subspace admin, navigate to subspace settings → Community tab
2. Verify the pending application from the non-parent-member is listed

**Expected Results:**

- The application appears in the "Pending Memberships" section
- It shows "Application received" status

### 2. Subspace Application Management (Public Parent)

The `beforeEach` applies through `applyFromSubspaceAboutDialog` for the same reason as the standard L1 suite (two Apply buttons on the `/about` route; see the note above).

#### 2.1 Approve non-parent-member application to L1 Subspace

Same as the standard L1 2.3 test, but the applicant is a non-parent-member. Verifies that the admin can view the questionnaire, approve the application, and the applicant receives a welcome notification.

#### 2.2 Reject non-parent-member application to L1 Subspace

Same as the standard L1 2.1 test, but the applicant is a non-parent-member. Verifies that the admin can reject the application and the applicant receives a declined notification.

---

<!-- ═════ Section added 2026-10-15 for client-web#10419, in the house plan format. The v2 content above is unchanged. ═════ -->

# Test plan — No dead-end apply control on invitation-only spaces (client-web#10419)

> **Status:** Approved · **Depth:** Light. The requester set this explicitly (`DEPTH=light`). One repo, no elevated-risk trigger, and the change removes a UI state rather than adding a surface · **Story:** [client-web#10419](https://github.com/alkem-io/client-web/issues/10419), fixed by [client-web#10401](https://github.com/alkem-io/client-web/pull/10401) (`f7f44c43`, merged 2026-10-12)

#10401 hides `SpaceAboutApplyButton` whenever it would render only its disabled "Apply not available" fallback. It does this on four surfaces: the L0 Space sidebar, the Space About dialog, the subspace banner above the Innovation-flow tabs, and the Subspace About dialog. The decision goes through the new pure predicate `isApplyUnavailable`. The same PR also collapses three disagreeing copies of `isApplicationPending` into one enum-derived predicate: `{new, approving}`. Before this work, the hidden state had **no system coverage on any surface**, and no test anywhere in `test-suites` seeded an invitation-only community. Five new or extended cases in `space-applications-level-0.spec.ts`, which is already in the nightly, close the gaps. The predicate's full decision table stays at unit level, where the fix put it.

## How to run

```bash
cd client-web   # env per docs/e2e-conventions.md §9 (.env + AUTH_TEST_HARNESS_PASSWORD; KRATOS_ADMIN_URL for member seeding)
pnpm exec playwright test src/functional-e2e/applications/space-applications-level-0.spec.ts -g "10419"
pnpm run test:nightly --project=Applications
```

The suite is in the parallel lane (conventions §8 › Suite parallelism): the three files can run side by side, `PW_LANE=parallel PW_WORKERS=3 pnpm run test:nightly --project=Applications`.

## Risk

| #   | Risk (in user terms)                                                                                                                                                                                                                                   | Likelihood                            | Impact | Level                                                                                                    | Drives           |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------- | ------ | -------------------------------------------------------------------------------------------------------- | ---------------- |
| R1  | A user who does have a way in (Apply, Application pending, Accept invitation, Join, Sign in) loses the control. The cause would be the hide predicate firing in their state: it is a hand-written mirror of the button's cascade, so the two can drift | Medium                                | High   | **High**                                                                                                 | S5–S10, S12, S14 |
| R2  | The dead-end "Apply not available" button returns on one of the four surfaces, either because a connector drops the predicate or because the button gains a branch the mirror lacks                                                                    | Low                                   | Medium | **Medium → P1** at the requester's priority (a regression would reproduce a filed, customer-visible bug) | S1–S4            |
| R3  | A pending application is misread: `approving` shows nothing, or `archived`/`rejected` shows "pending"                                                                                                                                                  | Low (the UI only ever receives `new`) | Medium | Low                                                                                                      | S11              |
| R4  | Subspace parent-path states (parent pending, join or apply to the parent, parent member) are wrongly hidden or shown                                                                                                                                   | Low                                   | Medium | Low                                                                                                      | S12              |

Elevated-risk triggers present: none. ☐ migration · ☐ breaking contract · ☐ authorization/visibility (display only, server privileges unchanged) · ☐ cross-repo · ☐ infra · ☐ data-destructive · ☐ performance.
Non-functional (light): **performance**: no new query, and the predicate is pure. **Security**: the server privilege stays the authority, and the client only stops rendering a disabled control. **Reliability**: the loading path is unchanged (placeholder in the sidebar, nothing elsewhere). **Compatibility**: the mobile drawer mounts the same connector. **Accessibility**: an `aria-disabled` dead end is removed. There is no a11y harness (`docs/qa-knowledge/harness.md`) and nothing new to check.

## Existing coverage before this work

Searched `test-suites` `develop` @ `663c61d9` (client-web, server-api, lib) by the copy "Apply not available", "Application pending", "Sign in to apply" and "Accept invitation", by `CommunityMembershipPolicy.Invitations`, by `applyForEntryRole` and by `ROLESET_ENTRY_ROLE_APPLY`. Also searched client-web `develop` @ `7a37d4c4b` (contains `f7f44c43`) for unit tests.

- **Proven absent:** an invitation-only fixture anywhere (all three packages); any assertion that "Application pending" renders. The three `beforeEach` blocks only accept `/^(Apply|Application pending)$/`. Also absent: any apply assertion on the subspace banner. `public-space/non-member-subspace-navigation.spec.ts › 5.4` checks it under an `if` and can never fail.
- **Unit (client-web):** `src/main/crdPages/space/isApplyUnavailable.test.ts` (13 rows: invitation-only, parent-member arm, and every "stays visible" state); `src/domain/community/applicationButton/isApplicationPending.test.ts` (every `ApplicationState`). No component or connector test exists, so the wiring into the four surfaces is unpinned.
- **Reuse: 6 of 14 scenarios needed no new test.** **Existing tests needing update: 0.** No test asserts the removed copy or a non-`new` pending state. Confirmed unaffected: L0 `1.0`, `1.1`, Application Management `beforeEach`; L1 `1.1`, `1.2`; public-parent `1.2`; `explore-platform-authenticated.spec.ts › 2`; the anonymous "Sign in to apply" specs (the predicate never fires when signed out).

## Scenario → test mapping

| Scenario                                                                                                                                | Covers                                          | Automated by                                                                                                                 | Layer |
| --------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ----- |
| S1 Invitation-only L0, signed-in non-member, nothing pending → no apply control in the **Space sidebar**                                | #10419 expected, R2                             | `space-applications-level-0.spec.ts` › `Invitation-only — no dead-end apply control (client-web#10419) › 10419 IO-1 invitation-only L0: no apply control in the Space sidebar or the Space About dialog` | E2E   |
| S2 Same state → no apply control in the **Space About** dialog                                                                          | #10419, R2                                      | `space-applications-level-0.spec.ts` › `… › 10419 IO-1 …` (Space About dialog half) | E2E   |
| S3 Invitation-only L1 under an invitation-only L0, non-parent-member → no control on the **subspace banner**                            | #10419, R2                                      | `space-applications-level-0.spec.ts` › `… › 10419 IO-2 invitation-only L1 under invitation-only L0: no control on the subspace banner or in the Subspace About dialog` (banner half) | E2E   |
| S4 Same state → no control in the **Subspace About** dialog                                                                             | #10419, R2                                      | `space-applications-level-0.spec.ts` › `… › 10419 IO-2 invitation-only L1 under invitation-only L0: no control on the subspace banner or in the Subspace About dialog` (Subspace About dialog half) | E2E   |
| S5 Applications enabled → "Apply" in the L0 sidebar                                                                                     | R1                                              | `space-applications-level-0.spec.ts › 1.0`                                                                                   | E2E   |
| S6 Applications enabled → "Apply" in Space About                                                                                        | R1                                              | `space-applications-level-0.spec.ts › 1.1`; `explore-platform-authenticated.spec.ts › 2`                                     | E2E   |
| S7 Applications enabled → "Apply" in Subspace About                                                                                     | R1                                              | `space-applications-level-1.spec.ts › 1.2`; `…-public-parent.spec.ts › 1.2`                                                  | E2E   |
| S8 Applications enabled → "Apply" on the **subspace banner**                                                                            | R1                                              | `space-applications-level-0.spec.ts` › `… › 10419 IO-3 applications enabled: "Apply" shows on the subspace banner` | E2E   |
| S9 Server-state pending application (`new`) → "Application pending", applications enabled **and** after the space turns invitation-only | R1 (the issue's "would have seen nothing" case) | `space-applications-level-0.spec.ts` › `… › 10419 IO-4 a pending application keeps "Application pending", with applications enabled and after the space turns invitation-only` | E2E   |
| S10 Just-submitted application (optimistic `hasApplied`) → "Application pending"                                                        | R1                                              | `space-applications-level-0.spec.ts` › `Space Discovery and Applications › 1.1 Submit Application to Level 0 Space` (extended, IO-5) | E2E   |
| S11 Pending predicate: `new`/`approving` pending; `approved`/`rejected`/`archived` not                                                  | R3                                              | client-web `isApplicationPending.test.ts`                                                                                    | Unit  |
| S12 Hide-predicate decision table: loading, signed out, member, invitation, join, pending, apply, parent arms                           | R1, R4                                          | client-web `isApplyUnavailable.test.ts`                                                                                      | Unit  |
| S13 Anonymous → "Sign in to apply" still shows                                                                                          | R1                                              | `explore-platform-anonymous.spec.ts`; `public-space/anonymous-user-access-public-space.spec.ts` (applications-policy spaces) | E2E   |
| S14 Invited user on an invitation-only space → "Accept invitation" still shows                                                          | R1                                              | unit only (S12); see gaps                                                                                                    | Unit  |

### Regression guards

- **IO-1 / IO-2** pin client-web#10419. Root cause: `SpaceAboutApplyButton` falls through to its disabled `about.applyDisabled` branch when no action is available, and all four consumers rendered it without a guard. Both cases must be red against `f7f44c43^`.
- **Settle oracle (as built).** The sidebar and About dialog of an L0 issue no `ApplicationButton` request (the space is already in Apollo's cache), so `applyFlowSettled` waits for `UrlResolver` to finish, a `UserPendingMemberships` started after it, and nothing in flight; the subspace surfaces also wait for their own `ApplicationButton`. On the Phoenix client the three reads are `NativeRouteResolution`, `V2PendingMemberships` and `SpacePage`; since client-web `e74c8b93a` (2026-12-07) a full page load sends them as one `V2SpaceStartup` request, and the helper settles when that request has finished. Shown able to see a control: with the L0 on APPLICATIONS the same IO-1 steps went red on `Apply` 3 of 3 times. **Not shown:** red against `f7f44c43^`. The local client already contains the fix, so IO-1 and IO-2 still need that one run on a pre-fix client.
- **IO-4 (invitation-only row)** pins the interplay the issue calls out. Once the fallback is hidden, a pending applicant whose state the predicate misses sees _nothing_. The case is green before and after the fix and guards later drift.

## Not covered — known gaps

| Scenario                                                                     | Why not automated                                                                                                                                                          | Where it belongs                                                                                                                                                                 |
| ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| S14 "Accept invitation" on an invitation-only space                          | Outside the requested scope. The predicate is unit-pinned (`canAcceptInvitation` short-circuits it)                                                                        | **Recommended P2 follow-up** in this spec: invite `NON_SPACE_MEMBER` on the IO fixture. This is the highest-impact neighbour of R1, because it is the only way into such a space |
| S11 `approving` / `archived` / `rejected` in the UI                          | Unreachable. The button reads `me.communityApplications(states: ["new"])` (`UserPendingMemberships.graphql`), and `approving` is transient inside the approval transaction | Stays in client-web unit                                                                                                                                                         |
| S12 parent arms (parent pending, join or apply to parent, parent-member arm) | Unit-pinned. The E2E wiring is identical to IO-2, and these are outside scope                                                                                              | client-web unit                                                                                                                                                                  |
| Join (open policy); anonymous on invitation-only                             | Unit-pinned (S12); outside scope                                                                                                                                           | client-web unit                                                                                                                                                                  |
| "Contact host" instead of the dead end (#7017)                               | Not built                                                                                                                                                                  | Product backlog. Plan a test once it exists                                                                                                                                      |
| Mobile drawer copy of the sidebar                                            | Same connector and predicate                                                                                                                                               | `PW_BROWSER=mobile-chrome pnpm run test:nightly --project=Applications` if wanted. No checklist row proposed                                                                     |

Proven end to end once the build sheet lands: on an invitation-only L0 and L1, a signed-in non-member with nothing pending sees no apply control on any of the four surfaces. On the same fixture shape, "Apply" appears on all four surfaces when applications are enabled, and a pending application keeps its label even after the space turns invitation-only. **Not proven end to end:** that an invited user still sees "Accept invitation", and the parent-path states on a subspace. Both rest on the client-web unit decision table alone. The behaviour change for `approving` and `archived` cannot be observed through the UI at all.
