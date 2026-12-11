# Alkemio Templates - Comprehensive Test Plan

**Seed:** `./client-web/src/functional-e2e/seed-public-space.spec.ts`

**GitHub Issues:**

- https://github.com/alkem-io/alkemio/issues/1738 - Templates Feature Implementation
- https://github.com/alkem-io/test-suites/issues/490 - Templates Testing Coverage

## Executive Summary

This comprehensive test plan covers template creation, management, verification, and usage across the Alkemio platform. Templates enable consistent collaboration patterns and reusable structures for spaces, reducing setup time and ensuring quality standards.

**Scope:**

- **4 Template Types** covering 60+ detailed test scenarios
- **40+ Callout Template Combinations** with different framing and response options
- **3 Coverage Areas**: Template CRUD operations, template usage/application, and template verification

**Key Test Areas:**

1. Collaboration Tool (Callout) Templates - CRUD and Usage
2. Post Templates - CRUD and Usage
3. Community Guidelines Templates - CRUD and Usage
4. Whiteboard Templates - CRUD and Usage
5. Template Library Management
6. Template Application/Usage in Spaces

**Template Types Available:**

- **Collaboration Tool (Callout) Templates** - Structured collaboration tools with various framing and response options
- **Post Templates** - Ready-to-use post structures with default content
- **Community Guidelines Templates** - Pre-configured community standards and conduct rules
- **Whiteboard Templates** - Visual collaboration canvases with predefined content

---

## Application Overview

This test plan covers template management within Alkemio Spaces. Templates are reusable structures that help space administrators quickly set up consistent collaboration tools, posts, guidelines, and whiteboards.

### Template Locations

- **Space Settings - Templates**: `/space/[:spaceNameId]/settings/templates`
- **Template Usage - Callouts**: When creating new callouts in collaboration areas
- **Template Usage - Posts**: When creating new posts in callout feeds
- **Template Usage - Whiteboards**: When creating new whiteboards

### Test Data Structure (from scenario config)

The test scenarios create:

- **Organization** with admin
- **Space (L0)** - Public
  - Admins: SPACE_ADMIN
  - Members: SPACE_MEMBER, SPACE_ADMIN
  - Tutorial callouts disabled
  - Template library initialized

### Personas to Cover

| Persona          | Role                  | Expected Access                                          |
| ---------------- | --------------------- | -------------------------------------------------------- |
| SPACE_ADMIN      | Space admin + lead    | Full CRUD on all templates in space library              |
| SPACE_MEMBER     | Space member          | Use published templates, view template library           |
| SUBSPACE_ADMIN   | Subspace admin + lead | Full CRUD on subspace templates, inherit space templates |
| NON_SPACE_MEMBER | Not a member          | No access to template library                            |
| GLOBAL_ADMIN     | Platform admin        | Full access everywhere                                   |

---

## Test Scenarios

### Category 1: Collaboration Tool (Callout) Template - Creation & Verification

Collaboration Tool Templates are the most complex template type, supporting multiple framing types and response options.

#### Framing Types

- **None** - No additional content
- **Whiteboard** - Embedded collaborative canvas
- **Memo** - Rich text content block
- **Call to Action** - Button with link

#### Response Options

- **None** - No contributions allowed
- **Links & Files** - Collection of links and file attachments
- **Posts** - Collection of text posts
- **Memos** - Collection of formatted memos
- **Whiteboards** - Collection of collaborative canvases

#### 1.1 Create Callout Template - Framing: None, Response: None, Comments: Disabled

**User:** SPACE_ADMIN
**Priority:** P1 - Critical
**Test File:** `callout-tests.spec.ts` - Test #1

**Steps:**

1. Navigate to Space settings → Templates
2. Locate "Collaboration Tool Templates" section
3. Click "Create new" button
4. Fill in template metadata:
   - Display name: "Simple Callout Template"
   - Description: Test template description
   - Tags: ["template", "test"]
5. Fill in callout details:
   - Callout title
   - Callout description
   - Callout tags
6. Select Framing: None
7. Select Response Options: None
8. Disable comments
9. Click "Create"

**Expected Results:**

- Template is created successfully
- Template appears in Collaboration Tool Templates list
- Template can be previewed
- All metadata is correctly saved
- Template is ready for use

---

#### 1.2 Create Callout Template - Framing: None, Response: None, Comments: Enabled

**User:** SPACE_ADMIN
**Priority:** P1 - Critical
**Test File:** `callout-tests.spec.ts` - Test #2

**Steps:**

1. Follow steps 1-7 from test 1.1
2. Enable comments on callout
3. Click "Create"

**Expected Results:**

- Template is created with comments enabled
- When used, resulting callout allows comments
- Comment toggle appears in template preview

---

#### 1.3 Create Callout Template - Framing: Whiteboard, Response: None, Comments: Disabled

**User:** SPACE_ADMIN
**Priority:** P1 - Critical
**Test File:** `callout-tests.spec.ts` - Test #3

**Steps:**

1. Follow steps 1-6 from test 1.1
2. Select Framing: Whiteboard
3. Add content to embedded whiteboard
4. Select Response Options: None
5. Disable comments
6. Click "Create"

**Expected Results:**

- Template is created with whiteboard framing
- Whiteboard content is saved
- Template preview shows whiteboard canvas
- When used, callout contains the whiteboard with saved content

---

#### 1.4 Create Callout Template - Framing: Whiteboard, Response: None, Comments: Enabled

**User:** SPACE_ADMIN
**Priority:** P1 - Critical
**Test File:** `callout-tests.spec.ts` - Test #4

**Steps:**

1. Follow steps from test 1.3
2. Enable comments on callout
3. Click "Create"

**Expected Results:**

- Template created with whiteboard and comments enabled
- Both features work when template is used

---

#### 1.5 Create Callout Template - Framing: Memo, Response: None, Comments: Disabled

**User:** SPACE_ADMIN
**Priority:** P1 - Critical
**Test File:** `callout-tests.spec.ts` - Test #5

**Steps:**

1. Follow steps 1-6 from test 1.1
2. Select Framing: Memo
3. Fill in rich text memo content
4. Select Response Options: None
5. Disable comments
6. Click "Create"

**Expected Results:**

- Template created with memo content
- Memo formatting is preserved
- Template preview shows memo content
- When used, callout displays formatted memo

---

#### 1.6 Create Callout Template - Framing: Memo, Response: None, Comments: Enabled

**User:** SPACE_ADMIN
**Priority:** P1 - Critical
**Test File:** `callout-tests.spec.ts` - Test #6

**Steps:**

1. Follow steps from test 1.5
2. Enable comments on callout
3. Click "Create"

**Expected Results:**

- Template created with memo and comments enabled
- Both features work correctly when used

---

#### 1.7 Create Callout Template - Framing: Call to Action, Response: None, Comments: Disabled

**User:** SPACE_ADMIN
**Priority:** P1 - Critical
**Test File:** `callout-tests.spec.ts` - Test #7

**Steps:**

1. Follow steps 1-6 from test 1.1
2. Select Framing: Call to Action
3. Fill in CTA button text
4. Fill in CTA URL
5. Select Response Options: None
6. Disable comments
7. Click "Create"

**Expected Results:**

- Template created with CTA button
- Button text and URL are saved
- Template preview shows CTA button
- When used, callout displays clickable CTA

---

#### 1.8 Create Callout Template - Framing: Call to Action, Response: None, Comments: Enabled

**User:** SPACE_ADMIN
**Priority:** P1 - Critical
**Test File:** `callout-tests.spec.ts` - Test #8

**Steps:**

1. Follow steps from test 1.7
2. Enable comments on callout
3. Click "Create"

**Expected Results:**

- Template created with CTA and comments
- All features work when template is applied

---

#### 1.9 Create Callout Template - Framing: None, Response: Links & Files, Comments: Disabled, Contrib: ON

**User:** SPACE_ADMIN
**Priority:** P1 - Critical
**Test File:** `callout-tests.spec.ts` - Test #9

**Steps:**

1. Follow steps 1-6 from test 1.1
2. Select Framing: None
3. Select Response Options: Links & Files
4. Enable contributions for both Admins and Members
5. Disable comments
6. Click "Create"

**Expected Results:**

- Template created with links & files collection
- Contribution settings saved correctly
- When used, both admins and members can add links/files
- Template preview shows response options

---

#### 1.9b Create Callout Template - Framing: None, Response: Links & Files, Comments: Disabled, Contrib: OFF

**User:** SPACE_ADMIN
**Priority:** P2
**Test File:** `callout-tests.spec.ts` - Test #9b

**Steps:**

1. Follow steps from test 1.9
2. Disable contributions for both Admins and Members
3. Click "Create"

**Expected Results:**

- Template created with contributions disabled
- When used, no one can add contributions
- Read-only links & files collection

---

#### 1.9c Create Callout Template - Framing: None, Response: Links & Files, Comments: Disabled, Contrib: Admin Only

**User:** SPACE_ADMIN
**Priority:** P2
**Test File:** `callout-tests.spec.ts` - Test #9c

**Steps:**

1. Follow steps from test 1.9
2. Enable contributions for Admins only
3. Disable contributions for Members
4. Click "Create"

**Expected Results:**

- Template created with admin-only contributions
- When used, only admins can add links/files
- Members can view but not contribute

---

#### 1.10 Create Callout Template - Framing: None, Response: Links & Files, Comments: Enabled, Contrib: ON

**User:** SPACE_ADMIN
**Priority:** P1 - Critical
**Test File:** `callout-tests.spec.ts` - Test #10

**Steps:**

1. Follow steps from test 1.9
2. Enable comments on callout
3. Click "Create"

**Expected Results:**

- Template created with links/files and comments
- All features work correctly when applied

---

#### 1.11-1.16 Callout Templates - Framing: Whiteboard/Memo/CTA, Response: Links & Files

**User:** SPACE_ADMIN
**Priority:** P1 - Critical
**Test File:** `callout-tests.spec.ts` - Tests #11-16

**Coverage:**

- Test #11: Whiteboard + Links & Files + Comments Disabled
- Test #12: Whiteboard + Links & Files + Comments Enabled
- Test #13: Memo + Links & Files + Comments Disabled
- Test #14: Memo + Links & Files + Comments Enabled
- Test #15: Call to Action + Links & Files + Comments Disabled
- Test #16: Call to Action + Links & Files + Comments Enabled

**Expected Results:**

- All combinations of framing and response options work correctly
- Multiple features can be combined in a single template
- Templates apply all settings when used

---

#### 1.17 Create Callout Template - Framing: None, Response: Posts, Comments: Disabled, Contrib: ON

**User:** SPACE_ADMIN
**Priority:** P1 - Critical
**Test File:** `callout-tests.spec.ts` - Test #17

**Steps:**

1. Follow steps 1-6 from test 1.1
2. Select Framing: None
3. Select Response Options: Posts
4. Configure post contribution settings:
   - Default post title
   - Default post description
   - Enable comments on posts
   - Admins can contribute: Yes
   - Members can contribute: Yes
5. Disable comments on main callout
6. Click "Create"

**Expected Results:**

- Template created with posts collection
- Default post settings are saved
- When used, members can create posts
- Posts collection appears in callout
- Individual posts allow comments per configuration

---

#### 1.17b-1.17f Callout Templates - Response: Posts with Various Contribution Permissions

**User:** SPACE_ADMIN
**Priority:** P2
**Test File:** `callout-tests.spec.ts` - Tests #17b-17f

**Coverage:**

- Test #17b: Posts, Contrib OFF, Comments on Posts: ON
- Test #17c: Posts, Contrib Admin Only, Comments on Posts: ON
- Test #17d: Posts, Contrib ON, Comments on Posts: OFF
- Test #17e: Posts, Contrib OFF, Comments on Posts: OFF
- Test #17f: Posts, Contrib Admin Only, Comments on Posts: OFF

**Expected Results:**

- Contribution permissions are correctly enforced
- Comments on individual posts respect template settings
- Different combinations of permissions work as configured

---

#### 1.18 Create Callout Template - Framing: None, Response: Posts, Comments: Enabled, Contrib: ON

**User:** SPACE_ADMIN
**Priority:** P1 - Critical
**Test File:** `callout-tests.spec.ts` - Test #18

**Steps:**

1. Follow steps from test 1.17
2. Enable comments on main callout
3. Click "Create"

**Expected Results:**

- Template created with posts and comments enabled
- Both callout-level and post-level comments work
- All contribution settings respected

---

#### 1.19-1.24 Callout Templates - Framing: Whiteboard/Memo/CTA, Response: Posts

**User:** SPACE_ADMIN
**Priority:** P1 - Critical
**Test File:** `callout-tests.spec.ts` - Tests #19-24

**Coverage:**

- Test #19: Whiteboard + Posts + Comments Disabled
- Test #20: Whiteboard + Posts + Comments Enabled
- Test #21: Memo + Posts + Comments Disabled
- Test #22: Memo + Posts + Comments Enabled
- Test #23: Call to Action + Posts + Comments Disabled
- Test #24: Call to Action + Posts + Comments Enabled

**Expected Results:**

- All combinations work correctly
- Posts collection integrates with framing content
- Multiple features coexist properly

---

#### 1.25 Create Callout Template - Framing: None, Response: Memos, Comments: Disabled, Contrib: ON

**User:** SPACE_ADMIN
**Priority:** P1 - Critical
**Test File:** `callout-tests.spec.ts` - Test #25

**Steps:**

1. Follow steps 1-6 from test 1.1
2. Select Framing: None
3. Select Response Options: Memos
4. Configure memo contribution settings:
   - Default memo title
   - Default memo description
   - Admins can contribute: Yes
   - Members can contribute: Yes
5. Disable comments
6. Click "Create"

**Expected Results:**

- Template created with memos collection
- Default memo settings saved
- When used, members can create memos
- Memos collection appears in callout

---

#### 1.25b-1.25c Callout Templates - Response: Memos with Various Contribution Permissions

**User:** SPACE_ADMIN
**Priority:** P2
**Test File:** `callout-tests.spec.ts` - Tests #25b-25c

**Coverage:**

- Test #25b: Memos, Contrib OFF
- Test #25c: Memos, Contrib Admin Only

**Expected Results:**

- Contribution permissions are correctly enforced
- Different permission levels work as configured

---

#### 1.26-1.32 Callout Templates - Various Framing Types, Response: Memos

**User:** SPACE_ADMIN
**Priority:** P1 - Critical
**Test File:** `callout-tests.spec.ts` - Tests #26-32

**Coverage:**

- Test #26: None + Memos + Comments Enabled
- Test #27: Whiteboard + Memos + Comments Disabled
- Test #28: Whiteboard + Memos + Comments Enabled
- Test #29: Memo + Memos + Comments Disabled
- Test #30: Memo + Memos + Comments Enabled
- Test #31: Call to Action + Memos + Comments Disabled
- Test #32: Call to Action + Memos + Comments Enabled

**Expected Results:**

- All combinations work correctly
- Memos collection integrates with all framing types
- Settings are properly applied when templates are used

---

#### 1.33 Create Callout Template - Framing: None, Response: Whiteboards, Comments: Disabled, Contrib: ON

**User:** SPACE_ADMIN
**Priority:** P1 - Critical
**Test File:** `callout-tests.spec.ts` - Test #33

**Steps:**

1. Follow steps 1-6 from test 1.1
2. Select Framing: None
3. Select Response Options: Whiteboards
4. Configure whiteboard contribution settings:
   - Default whiteboard title
   - Default whiteboard content
   - Admins can contribute: Yes
   - Members can contribute: Yes
5. Disable comments
6. Click "Create"

**Expected Results:**

- Template created with whiteboards collection
- Default whiteboard settings saved
- When used, members can create whiteboards
- Whiteboards collection appears in callout
- Default whiteboard template applied to new contributions

---

#### 1.33b-1.33c Callout Templates - Response: Whiteboards with Various Contribution Permissions

**User:** SPACE_ADMIN
**Priority:** P2
**Test File:** `callout-tests.spec.ts` - Tests #33b-33c

**Coverage:**

- Test #33b: Whiteboards, Contrib OFF
- Test #33c: Whiteboards, Contrib Admin Only

**Expected Results:**

- Contribution permissions correctly enforced
- Only authorized users can create whiteboards
- Permission levels work as configured

---

#### 1.34-1.40 Callout Templates - Various Framing Types, Response: Whiteboards

**User:** SPACE_ADMIN
**Priority:** P1 - Critical
**Test File:** `callout-tests.spec.ts` - Tests #34-40

**Coverage:**

- Test #34: None + Whiteboards + Comments Enabled
- Test #35: Whiteboard + Whiteboards + Comments Disabled
- Test #36: Whiteboard + Whiteboards + Comments Enabled
- Test #37: Memo + Whiteboards + Comments Disabled
- Test #38: Memo + Whiteboards + Comments Enabled
- Test #39: Call to Action + Whiteboards + Comments Disabled
- Test #40: Call to Action + Whiteboards + Comments Enabled

**Expected Results:**

- All combinations work correctly
- Whiteboards collection integrates with all framing types
- Template-level whiteboard (framing) and whiteboard collection coexist
- All settings properly applied when templates are used

---

#### 1.41 Create Callout Template - With References

**User:** SPACE_ADMIN
**Priority:** P2
**Test File:** `callout-tests.spec.ts` - Test #41

**Steps:**

1. Follow steps 1-6 from test 1.1
2. Add callout references:
   - Reference title
   - Reference URL
3. Add multiple references
4. Select Framing: None
5. Select Response Options: None
6. Disable comments
7. Click "Create"

**Expected Results:**

- Template created with references
- References appear in template preview
- When used, callout displays all reference links
- Reference links are clickable and open correctly

---

### Category 2: Post Template - Creation & Verification

Post templates provide ready-to-use structures for creating consistent posts across the platform.

#### 2.1 Navigate to Templates Settings

**User:** SPACE_ADMIN
**Priority:** P1 - Critical
**Test File:** `post-template.spec.ts` - Test #1.0

**Steps:**

1. Navigate to space home page
2. Click "Settings" tab
3. Click "Templates" sub-tab

**Expected Results:**

- Templates page loads successfully
- URL contains `/settings/templates`
- All template sections visible
- "Post Templates" section appears

---

#### 2.2 Create Post Template

**User:** SPACE_ADMIN
**Priority:** P1 - Critical
**Test File:** `post-template.spec.ts` - Test #1.1

**Steps:**

1. Navigate to Templates settings page
2. Locate "Post Templates" section
3. Click "Create New" button
4. Fill in template form:
   - Display name: "Test Post Template"
   - Description: Template description
   - Tags: ["template", "post"]
   - Default content: Markdown formatted text
5. Click "Create"

**Expected Results:**

- Template creation dialog appears
- All form fields accept input
- Template is created successfully
- Template appears in Post Templates list
- Default content is preserved with formatting

---

#### 2.3 Verify Post Template

**User:** SPACE_ADMIN
**Priority:** P1 - Critical
**Test File:** `post-template.spec.ts` - Test #1.2

**Steps:**

1. After creating template, verify it appears in list
2. Click on template to view details
3. Verify all saved fields match input

**Expected Results:**

- Template appears in list with correct name
- Display name matches input
- Description matches input
- Tags are displayed correctly
- Default content preview is available
- Markdown formatting is rendered correctly

---

#### 2.4 Use Post Template

**User:** SPACE_ADMIN
**Priority:** P1 - Critical
**Test File:** `post-template.spec.ts` - Test #1.3

**Steps:**

1. Navigate to space collaboration page
2. Open a post collection callout
3. Click "Add Post" or "Post" button
4. Click "Find Template" button
5. Select created post template from list
6. Verify default content is pre-filled
7. Optionally modify content
8. Click "Post" to create

**Expected Results:**

- Template selection dialog appears
- Created template is available in list
- Selecting template pre-fills post form
- Default content appears in editor
- Markdown formatting is preserved
- User can modify pre-filled content
- Post is created with template content
- Post appears in feed with correct formatting

---

#### 2.5 Edit Post Template

**User:** SPACE_ADMIN
**Priority:** P2
**Test File:** To be implemented

**Steps:**

1. Navigate to Templates settings page
2. Locate created post template
3. Click edit/pencil icon
4. Modify template fields
5. Click "Save"

**Expected Results:**

- Edit dialog opens with current values
- All fields can be modified
- Changes are saved successfully
- Template list reflects updates
- Future uses of template include changes

---

#### 2.6 Delete Post Template

> Automated by `post-template.spec.ts › 1.4`; see [Delete, comments and a member contribution](#delete-comments-and-a-member-contribution-w2-tier-1-item-16). "Existing posts created from template are unaffected" is **not covered**: the spec never creates a post from the template, and a post keeps no link to its template (the server's only references to a template are `template_default` and `innovation_flow_state.defaultCalloutTemplateId`), so a delete has no path to a post.

**User:** SPACE_ADMIN
**Priority:** P2
**Test File:** `post-template.spec.ts` - Test #1.4

**Steps:**

1. Navigate to Templates settings page
2. Locate post template to delete
3. Click delete/trash icon
4. Confirm deletion

**Expected Results:**

- Confirmation dialog appears
- Template is removed from list
- Template no longer available for use
- Existing posts created from template are unaffected

---

### Category 3: Community Guidelines Template - Creation & Verification

Community Guidelines templates help establish consistent standards for community behavior and conduct.

#### 3.1 Navigate to Templates Settings

**User:** SPACE_ADMIN
**Priority:** P1 - Critical
**Test File:** `community-guidelines-template.spec.ts` - Test #1.0

**Steps:**

1. Navigate to space home page
2. Click "Settings" tab
3. Click "Templates" sub-tab

**Expected Results:**

- Templates page loads successfully
- URL contains `/settings/templates`
- "Community Guidelines Templates" section appears

---

#### 3.2 Create Community Guidelines Template

**User:** SPACE_ADMIN
**Priority:** P1 - Critical
**Test File:** `community-guidelines-template.spec.ts` - Test #1.1

**Steps:**

1. Navigate to Templates settings page
2. Locate "Community Guidelines Templates" section
3. Click "Create New" button
4. Fill in template metadata:
   - Display name: "Test Community Guidelines Template"
   - Description: Template description
   - Tags: ["template", "CG"]
5. Fill in guidelines content:
   - Guidelines display name
   - Guidelines description/content
   - Add references (optional):
     - Reference title
     - Reference URL
6. Click "Create"

**Expected Results:**

- Template creation dialog appears
- All form fields accept input
- Guidelines content field supports rich text
- Multiple references can be added
- Template is created successfully
- Template appears in Community Guidelines Templates list

---

#### 3.3 Verify Community Guidelines Template

**User:** SPACE_ADMIN
**Priority:** P1 - Critical
**Test File:** `community-guidelines-template.spec.ts` - Test #1.2

**Steps:**

1. After creating template, verify it appears in list
2. Click on template to view details
3. Verify all saved fields match input

**Expected Results:**

- Template appears in list with correct name
- All metadata matches input
- Guidelines content is preserved
- References are displayed correctly
- Content formatting is maintained

---

#### 3.4 Use Community Guidelines Template

**User:** SPACE_ADMIN
**Priority:** P1 - Critical
**Test File:** `community-guidelines-template.spec.ts` - Test #1.3

**Steps:**

1. Navigate to space settings → Community
2. Locate Community Guidelines section
3. Click "Use Template" or similar option
4. Select created community guidelines template
5. Review pre-filled guidelines
6. Optionally modify content
7. Click "Save" or "Apply"

**Expected Results:**

- Template selection dialog appears
- Created template is available
- Selecting template applies guidelines
- Guidelines content appears in space settings
- References are included
- Content can be modified before applying
- Community guidelines are active in space

---

#### 3.5 Edit Community Guidelines Template

**User:** SPACE_ADMIN
**Priority:** P2
**Test File:** To be implemented

**Steps:**

1. Navigate to Templates settings page
2. Locate community guidelines template
3. Click edit/pencil icon
4. Modify template fields
5. Click "Save"

**Expected Results:**

- Edit dialog opens with current values
- All fields can be modified
- Changes are saved successfully
- Template list reflects updates
- Future uses include updated content

---

#### 3.6 Delete Community Guidelines Template

> Automated by `community-guidelines-template.spec.ts › 1.5`, including "existing applied guidelines are unaffected" (the guidelines 1.4 applied from the template still show their title, body and links after the delete); see [Delete, comments and a member contribution](#delete-comments-and-a-member-contribution-w2-tier-1-item-16).

**User:** SPACE_ADMIN
**Priority:** P2
**Test File:** `community-guidelines-template.spec.ts` - Test #1.5

**Steps:**

1. Navigate to Templates settings page
2. Locate template to delete
3. Click delete/trash icon
4. Confirm deletion

**Expected Results:**

- Confirmation dialog appears
- Template is removed from list
- Template no longer available for use
- Existing applied guidelines are unaffected

---

### Category 4: Whiteboard Template - Creation & Verification

Whiteboard templates provide pre-configured visual collaboration canvases with structured prompts.

#### 4.1 Navigate to Templates Settings

**User:** SPACE_ADMIN
**Priority:** P1 - Critical
**Test File:** `whiteboard-template.spec.ts` - Test #1.0

**Steps:**

1. Navigate to space home page
2. Click "Settings" tab
3. Click "Templates" sub-tab

**Expected Results:**

- Templates page loads successfully
- URL contains `/settings/templates`
- "Whiteboard Templates" section appears

---

#### 4.2 Create Whiteboard Template

**User:** SPACE_ADMIN
**Priority:** P1 - Critical
**Test File:** `whiteboard-template.spec.ts` - Test #1.1

**Steps:**

1. Navigate to Templates settings page
2. Locate "Whiteboard Templates" section
3. Click "Create New" button
4. Fill in template metadata:
   - Display name: "Test Whiteboard Template"
   - Description: Template description
   - Tags: ["template", "whiteboard"]
5. Add content to whiteboard canvas:
   - Draw shapes
   - Add text
   - Add sticky notes
6. Click "Create"

**Expected Results:**

- Template creation dialog appears
- Whiteboard canvas is available for editing
- Drawing tools work correctly
- Text can be added
- Template is created with canvas content
- Template appears in Whiteboard Templates list
- Canvas content is saved

---

#### 4.3 Verify Whiteboard Template

**User:** SPACE_ADMIN
**Priority:** P1 - Critical
**Test File:** `whiteboard-template.spec.ts` - Test #1.2

**Steps:**

1. After creating template, verify it appears in list
2. Click on template to view details
3. Verify canvas content is preserved

**Expected Results:**

- Template appears in list with correct name
- All metadata matches input
- Whiteboard preview is available
- Canvas content is preserved correctly
- All drawn elements are visible

---

#### 4.4 Use Whiteboard Template - In Callout

**User:** SPACE_ADMIN
**Priority:** P1 - Critical
**Test File:** `whiteboard-template.spec.ts` - Test #1.3

**Steps:**

1. Navigate to space collaboration page
2. Create new whiteboard callout or open existing
3. Click "Add Whiteboard" or similar option
4. Click "Find Template" button
5. Select created whiteboard template
6. Verify canvas content is pre-filled
7. Optionally modify content
8. Save whiteboard

**Expected Results:**

- Template selection dialog appears
- Created template is available
- Selecting template loads canvas content
- All template elements appear on canvas
- User can modify template content
- Whiteboard is created with template content

---

#### 4.5 Use Whiteboard Template - In Collection

**User:** SPACE_ADMIN
**Priority:** P1 - Critical
**Test File:** To be implemented

**Steps:**

1. Navigate to callout with whiteboards collection
2. Click "Create Whiteboard" or similar
3. Click "Find Template"
4. Select whiteboard template
5. Verify canvas content is pre-filled
6. Save whiteboard to collection

**Expected Results:**

- Template can be used in whiteboard collections
- Canvas content loads correctly
- Whiteboard is added to collection
- Template elements are preserved

---

#### 4.6 Edit Whiteboard Template

**User:** SPACE_ADMIN
**Priority:** P2
**Test File:** To be implemented

**Steps:**

1. Navigate to Templates settings page
2. Locate whiteboard template
3. Click edit/pencil icon
4. Modify canvas content
5. Click "Save"

**Expected Results:**

- Edit dialog opens with current canvas
- Canvas can be modified
- Changes are saved successfully
- Template list reflects updates
- Future uses include updated content

---

#### 4.7 Delete Whiteboard Template

> Automated by `whiteboard-template.spec.ts › 1.4`; see [Delete, comments and a member contribution](#delete-comments-and-a-member-contribution-w2-tier-1-item-16). "Existing whiteboards created from template are unaffected" is covered for what the harness can read: the whiteboard template 1.3 built from it is still stored and listed. Its canvas is not readable from the harness (server#6399).

**User:** SPACE_ADMIN
**Priority:** P2
**Test File:** `whiteboard-template.spec.ts` - Test #1.4

**Steps:**

1. Navigate to Templates settings page
2. Locate template to delete
3. Click delete/trash icon
4. Confirm deletion

**Expected Results:**

- Confirmation dialog appears
- Template is removed from list
- Template no longer available for use
- Existing whiteboards created from template are unaffected

---

### Category 5: Template Library Management

#### 5.1 View All Templates in Library

**User:** SPACE_ADMIN
**Priority:** P1 - Critical
**Test File:** Covered in each template type test

**Steps:**

1. Navigate to space settings → Templates
2. Scroll through all template sections

**Expected Results:**

- All template types are organized in sections:
  - Collaboration Tool Templates
  - Post Templates
  - Community Guidelines Templates
  - Whiteboard Templates
- Each section displays created templates
- Templates show key metadata (name, description)
- Visual indicators for template type

---

#### 5.2 Search/Filter Templates

**User:** SPACE_ADMIN
**Priority:** P2
**Test File:** To be implemented

**Steps:**

1. Navigate to Templates settings
2. Use search/filter functionality
3. Enter template name or tag
4. Review filtered results

**Expected Results:**

- Search/filter UI is available
- Can filter by template type
- Can search by name or tag
- Results update dynamically
- Relevant templates are shown

---

#### 5.3 Template Preview

**User:** SPACE_ADMIN
**Priority:** P2
**Test File:** Covered in verify tests

**Steps:**

1. Navigate to Templates settings
2. Click on template to preview
3. Review preview content

**Expected Results:**

- Preview dialog/page opens
- All template content is visible
- Preview accurately represents how template will be used
- Can close preview and return to list

---

#### 5.4 Template Tags Organization

**User:** SPACE_ADMIN
**Priority:** P3
**Test File:** To be implemented

**Steps:**

1. Create multiple templates with various tags
2. Navigate to Templates settings
3. Verify tags are displayed
4. Use tags for organization/filtering

**Expected Results:**

- Tags are visible on template cards
- Tags help organize templates
- Can filter/search by tags
- Consistent tag display across template types

---

### Category 6: Template Usage & Application

#### 6.1 Use Callout Template from Collaboration Page

**User:** SPACE_ADMIN
**Priority:** P1 - Critical
**Test File:** `callout-template.use.ts`

**Steps:**

1. Navigate to space collaboration page
2. Click "Add Callout" or "Post" button
3. In the creation dialog, click "Find Template"
4. Browse available callout templates
5. Select a template
6. Review pre-filled content
7. Optionally customize
8. Click "Post" or "Create"

**Expected Results:**

- Template selection dialog appears
- All available callout templates are listed
- Selecting template pre-fills the form:
  - Callout title
  - Callout description
  - Callout tags
  - Framing content (whiteboard/memo/CTA)
  - Response options settings
  - Comments settings
  - References
- User can modify any pre-filled content
- Callout is created with template configuration
- Callout appears in collaboration feed
- All template features work correctly

---

#### 6.2 Verify Callout Created from Template - Framing

**User:** SPACE_ADMIN
**Priority:** P1 - Critical
**Test File:** `callout-template.use.ts`

**Steps:**

1. Create callout using template with framing content
2. Verify framing content appears correctly

**For Whiteboard Framing:**

- Whiteboard canvas is present
- Canvas contains template content
- Whiteboard is interactive

**For Memo Framing:**

- Memo content is visible
- Formatting is preserved
- Content matches template

**For Call to Action Framing:**

- CTA button is visible
- Button text matches template
- Button link works correctly
- Clicking opens target URL

**Expected Results:**

- Framing content from template is applied correctly
- All framing types work as expected
- Content is editable after creation

---

#### 6.3 Verify Callout Created from Template - Response Options

**User:** SPACE_ADMIN
**Priority:** P1 - Critical
**Test File:** `callout-template.use.contributions.ts`

**Steps:**

1. Create callout using template with response options
2. Verify response options work correctly

**For Links & Files Collection:**

- Collection is present and functional
- Contribution permissions match template
- Admins/Members can contribute as configured

**For Posts Collection:**

- Posts collection is present
- Default post title/description available
- Contribution permissions enforced
- Comments on posts match template setting

**For Memos Collection:**

- Memos collection is present
- Default memo settings applied
- Contribution permissions enforced

**For Whiteboards Collection:**

- Whiteboards collection is present
- Default whiteboard template available
- Contribution permissions enforced

**Expected Results:**

- Response options from template are configured correctly
- Contribution permissions work as specified
- Default values are applied
- Collection features are fully functional

---

#### 6.4 Verify Callout Created from Template - Comments

**User:** SPACE_ADMIN, SPACE_MEMBER
**Priority:** P1 - Critical
**Test File:** Covered in usage tests

**Steps:**

1. Create callout from template with comments enabled
2. As SPACE_MEMBER, navigate to callout
3. Add a comment
4. Verify comment appears

**For Comments Disabled:**

- Comment input is not visible
- No comment section present

**For Comments Enabled:**

- Comment input is visible
- Members can add comments
- Comments appear in feed
- Comment interactions work

**Expected Results:**

- Comment settings from template are applied
- Enabled/disabled state matches template
- Comments functionality works correctly

---

#### 6.5 Use Template Multiple Times

**User:** SPACE_ADMIN
**Priority:** P2
**Test File:** To be implemented

**Steps:**

1. Use same template to create multiple callouts/posts/whiteboards
2. Verify each usage creates independent instance
3. Modify one instance
4. Verify other instances are unaffected

**Expected Results:**

- Template can be used multiple times
- Each usage creates independent instance
- Changes to one instance don't affect others
- Template remains unchanged in library
- All instances have template configuration

---

#### 6.6 Customize Template Content on Use

**User:** SPACE_ADMIN
**Priority:** P1 - Critical
**Test File:** Covered in usage tests

**Steps:**

1. Select template during creation
2. Modify pre-filled content:
   - Change titles
   - Edit descriptions
   - Adjust settings
3. Create with modified content

**Expected Results:**

- All pre-filled fields are editable
- User can customize before creating
- Customizations are applied to created item
- Template library remains unchanged
- Original template still available for future use

---

### Category 7: Template Inheritance & Scope

#### 7.1 Space Templates Available in Subspaces

**User:** SUBSPACE_ADMIN
**Priority:** P2
**Test File:** To be implemented

**Steps:**

1. As SPACE_ADMIN, create templates in space
2. Navigate to subspace
3. As SUBSPACE_ADMIN, access template library
4. Verify space templates are available

**Expected Results:**

- Space-level templates are inherited by subspaces
- Subspace admins can use space templates
- Templates work correctly in subspace context
- Clear indication of template source (space vs subspace)

---

#### 7.2 Subspace Templates Not Available in Parent Space

**User:** SPACE_ADMIN
**Priority:** P2
**Test File:** To be implemented

**Steps:**

1. As SUBSPACE_ADMIN, create templates in subspace
2. As SPACE_ADMIN, access space template library
3. Verify subspace templates are not visible

**Expected Results:**

- Subspace templates are scoped to subspace
- Not visible in parent space template library
- Template isolation is enforced

---

#### 7.3 Template Inheritance Hierarchy

**User:** GLOBAL_ADMIN
**Priority:** P3
**Test File:** To be implemented

**Steps:**

1. Create templates at multiple levels:
   - Organization level (if supported)
   - Space level
   - Subspace level
2. Verify inheritance cascade
3. Check template availability at each level

**Expected Results:**

- Clear inheritance hierarchy
- Templates cascade down appropriately
- No upward inheritance
- Each level can access own + parent templates

---

### Category 8: Template Permissions & Access Control

#### 8.1 Space Admin Can Create Templates

**User:** SPACE_ADMIN
**Priority:** P1 - Critical
**Test File:** Covered in all template creation tests

**Steps:**

1. Log in as SPACE_ADMIN
2. Navigate to space settings → Templates
3. Verify "Create New" buttons are available
4. Create template successfully

**Expected Results:**

- Space admins have full access to template management
- Can create all template types
- Can edit and delete templates
- Template settings page is accessible

---

#### 8.2 Space Member Cannot Create Templates

**User:** SPACE_MEMBER
**Priority:** P1 - Critical
**Test File:** To be implemented

**Steps:**

1. Log in as SPACE_MEMBER
2. Navigate to space settings
3. Verify Templates tab is not accessible OR
4. Navigate to Templates and verify no edit controls

**Expected Results:**

- Space members cannot access template management
- OR can view templates but cannot create/edit/delete
- Template creation buttons are hidden
- Edit/delete actions are disabled
- Read-only access to template library

---

#### 8.3 Space Member Can Use Templates

**User:** SPACE_MEMBER
**Priority:** P1 - Critical
**Test File:** To be implemented

**Steps:**

1. As SPACE_ADMIN, create templates
2. Log in as SPACE_MEMBER
3. Navigate to collaboration page
4. Create callout/post using template
5. Verify template is applied

**Expected Results:**

- Space members can use templates when creating content
- Template selection dialog is accessible
- All templates available for use
- Templates apply correctly
- Members cannot modify template library

---

#### 8.4 Non-Member Cannot Access Templates

**User:** NON_SPACE_MEMBER
**Priority:** P2
**Test File:** To be implemented

**Steps:**

1. Log in as user not in space
2. Attempt to access space (if public)
3. Verify templates are not accessible

**Expected Results:**

- Non-members cannot access template library
- Cannot use templates even if space is public
- Template-related UI is hidden
- Read-only viewing only (no creation)

---

### Category 9: Template Migration & Export

#### 9.1 Export Templates - No such functional implementation

**User:** SPACE_ADMIN
**Priority:** P3
**Test File:** To be implemented

**Pre-requisite:** Export functionality available

**Steps:**

1. Navigate to Templates settings
2. Select template(s) to export
3. Click export button
4. Download template file(s)

**Expected Results:**

- Templates can be exported
- Export includes all template configuration
- Export format is documented
- Exported templates can be re-imported

---

#### 9.2 Import Templates

**User:** SPACE_ADMIN
**Priority:** P3
**Test File:** To be implemented

**Pre-requisite:** Import functionality available

**Steps:**

1. Navigate to Templates settings
2. Click import button
3. Select template file(s)
4. Confirm import
5. Verify templates appear in library

**Expected Results:**

- Templates can be imported
- Import validates template structure
- Invalid templates show errors
- Valid templates added to library
- Imported templates work correctly

---

#### 9.3 Duplicate/Copy Template

**User:** SPACE_ADMIN
**Priority:** P2
**Test File:** To be implemented

**Steps:**

1. Navigate to Templates settings
2. Select template to duplicate
3. Click duplicate/copy button
4. Optionally rename
5. Verify copy appears in library

**Expected Results:**

- Templates can be duplicated
- Copy has same configuration as original
- Copy can be independently edited
- Original remains unchanged
- Clear naming to distinguish copies

---

### Category 10: Template Testing Matrix

#### 10.1 Callout Template Combinations Coverage

**Reference:** `callout-tests.spec.ts` tests 1-40

**Matrix Dimensions:**

- **Framing Types:** None, Whiteboard, Memo, Call to Action (4)
- **Response Options:** None, Links & Files, Posts, Memos, Whiteboards (5)
- **Comments:** Enabled, Disabled (2)
- **Contribution Permissions:** Various combinations (6 variants)

**Total Combinations Tested:** 40+ test cases

**Coverage Status:**

- ✅ All framing + response combinations (40 tests)
- ✅ Various contribution permission levels (6 variants)
- ✅ Comments on callout enabled/disabled
- ✅ Comments on contributions enabled/disabled (for posts)
- ✅ Admin-only vs member contributions
- ✅ Template with references

**Expected Results:**

- All combinations work correctly
- No conflicts between features
- Settings are properly isolated
- Templates apply all configurations
- Verification passes for all combinations

---

## Test Data Requirements

### Callout Template Data

```typescript
{
  // Template metadata
  displayName: string
  description: string
  tags: string[]

  // Callout base
  calloutTitle: string
  calloutDescription: string
  calloutTags: string[]
  calloutReferences: { title: string, url: string }[]

  // Framing
  framing: {
    type: 'none' | 'whiteboard' | 'memo' | 'callToAction'
    // Type-specific fields
  }

  // Response options
  commentsEnabled: boolean
  responseOptions: {
    type: 'none' | 'linksFiles' | 'posts' | 'memos' | 'whiteboards'
    // Type-specific fields
  }
}
```

### Post Template Data

```typescript
{
  displayName: string
  description: string
  tags: string[]
  defaultContent: string // Markdown
}
```

### Community Guidelines Template Data

```typescript
{
  displayName: string
  description: string
  tags: string[]
  guidelines: {
    displayName: string
    description: string
    references: { title: string, url: string }[]
  }
}
```

### Whiteboard Template Data

```typescript
{
  displayName: string
  description: string
  tags: string[]
  textInWhiteboard: string
  // Canvas drawing data
}
```

---

## Known Issues & Limitations

### Current Limitations

1. **Template Scope:**
   - Templates are space-scoped
   - No organization-level templates (yet)
   - No platform-level templates

2. **Template Versioning:**
   - No version control for templates
   - Changes to template don't affect existing instances
   - No template history

3. **Template Sharing:**
   - No cross-space template sharing
   - No template marketplace
   - Manual export/import required

4. **Search & Discovery:**
   - Limited template search capabilities
   - No template recommendations
   - No usage analytics

### To Be Implemented

From issue #490:

- [ ] Template editing functionality tests
- [x] Template deletion with confirmation tests (post, community guidelines and whiteboard templates; W2 Tier 1 item 16)
- [ ] Template permission enforcement tests
- [ ] Template inheritance tests (space → subspace)
- [ ] Template export/import tests
- [ ] Template search/filter tests
- [ ] Template usage analytics tests

From issue #1738:

- [ ] Organization-level templates
- [ ] Template marketplace
- [ ] Template recommendations
- [ ] Template versioning
- [ ] Template collaboration features

---

## Test Execution Strategy

### Test Phases

**Phase 1: Core Template CRUD (P1)**

- Create templates of all types
- Verify template content
- Use templates to create content
- Verify applied templates work correctly

**Phase 2: Template Features (P1)**

- All framing types
- All response option types
- Comments enabled/disabled
- Contribution permissions

**Phase 3: Template Management (P2)**

- Edit templates
- Delete templates
- Duplicate templates
- Search/filter templates

**Phase 4: Permissions & Access (P2)**

- Role-based access control
- Template inheritance
- Cross-space scope
- Member vs admin access

**Phase 5: Advanced Features (P3)**

- Template export/import
- Template analytics
- Template recommendations
- Template versioning

### Test Environment

- **Platform:** Playwright E2E tests
- **Seed:** Custom scenario with space + templates
- **Users:** SPACE_ADMIN, SPACE_MEMBER, SUBSPACE_ADMIN
- **Browser:** Chromium (primary), Firefox, WebKit (optional)
- **Cleanup:** Configurable via `cleanupAfterTests` flag

### Success Criteria

- ✅ All P1 tests pass
- ✅ Template creation for all types works
- ✅ Template usage applies all settings correctly
- ✅ Template combinations (40+ tests) pass
- ✅ Template verification matches expectations
- ✅ No regression in existing callout/post functionality

---

## Appendix: Test Files Structure

> The legacy `templates/` suite was removed on 2026-09-09; `templates-CRD/` is the only template suite and is the one the nightly config runs.

```
client-web/src/functional-e2e/templates-CRD/instructions.md
client-web/src/functional-e2e/templates-CRD/template-types/callout-tests.spec.ts
client-web/src/functional-e2e/templates-CRD/template-types/community-guidelines-template.spec.ts
client-web/src/functional-e2e/templates-CRD/template-types/forms/callout/callout-template-form.models.ts
client-web/src/functional-e2e/templates-CRD/template-types/forms/callout/callout-template-form.ts
client-web/src/functional-e2e/templates-CRD/template-types/forms/callout/callout-template-framing.ts
client-web/src/functional-e2e/templates-CRD/template-types/forms/callout/collection/index.ts
client-web/src/functional-e2e/templates-CRD/template-types/forms/community-guidelines-template-form.ts
client-web/src/functional-e2e/templates-CRD/template-types/forms/post-template-form.ts
client-web/src/functional-e2e/templates-CRD/template-types/forms/rich-text.ts
client-web/src/functional-e2e/templates-CRD/template-types/forms/template-form.models.ts
client-web/src/functional-e2e/templates-CRD/template-types/forms/template-form.ts
client-web/src/functional-e2e/templates-CRD/template-types/forms/whiteboards/whiteboard-dialog.ts
client-web/src/functional-e2e/templates-CRD/template-types/forms/whiteboard-template-form.ts
client-web/src/functional-e2e/templates-CRD/template-types/post-template.spec.ts
client-web/src/functional-e2e/templates-CRD/template-types/section-helpers.ts
client-web/src/functional-e2e/templates-CRD/template-types/usage/callout-template.use.ts
client-web/src/functional-e2e/templates-CRD/template-types/usage/contributions/callout-template.use.contributions.ts
client-web/src/functional-e2e/templates-CRD/template-types/usage/contributions/callout-template.use.links.ts
client-web/src/functional-e2e/templates-CRD/template-types/usage/contributions/callout-template.use.memos.ts
client-web/src/functional-e2e/templates-CRD/template-types/usage/contributions/callout-template.use.posts.ts
client-web/src/functional-e2e/templates-CRD/template-types/usage/contributions/callout-template.use.whiteboards.ts
client-web/src/functional-e2e/templates-CRD/template-types/verify/callout-template-verify.ts
client-web/src/functional-e2e/templates-CRD/template-types/verify/community-guidelines-template-verify.ts
client-web/src/functional-e2e/templates-CRD/template-types/verify/open-template.ts
client-web/src/functional-e2e/templates-CRD/template-types/verify/post-template-verify.ts
client-web/src/functional-e2e/templates-CRD/template-types/verify/template-verify.ts
client-web/src/functional-e2e/templates-CRD/template-types/verify/verify-opened-template.ts
client-web/src/functional-e2e/templates-CRD/template-types/verify/whiteboard-template-verify.ts
client-web/src/functional-e2e/templates-CRD/template-types/whiteboard-template.spec.ts
```

---

## Related Documentation

- **Callouts Test Plan:** [callouts-test-plan.md](callouts-test-plan.md)
- **Templates Architecture:** GitHub Issue #1738
- **Testing Requirements:** GitHub Issue #490
- **Scenario Factory Documentation:** [test-scenario-factory-capabilities.md](../../../lib/docs/test-scenario-factory-capabilities.md)

---

## Revision History

| Version | Date       | Author         | Changes                    |
| ------- | ---------- | -------------- | -------------------------- |
| 1.0     | 2026-01-05 | GitHub Copilot | Initial test plan creation |

---

**Test Plan Status:** ✅ 40+ Callout Template Tests Implemented, Post/CG/Whiteboard Templates Implemented

**Next Steps:**

1. Complete template editing tests
2. Implement template deletion tests
3. Add permission enforcement tests
4. Add template inheritance tests
5. Implement template export/import tests

---

## Documents with content in post templates (client-web#10423)

> **Status:** Approved — QA lead, in-session, 2026-10-19 · **Depth:** Light · **Story:** [client-web#10423](https://github.com/alkem-io/client-web/issues/10423) (epic alkemio#1843) · **Diff:** [server#6666](https://github.com/alkem-io/server/pull/6666) + [client-web#10429](https://github.com/alkem-io/client-web/pull/10429), merged 2026-10-15 (`workspace#085-document-post-templates`) · **API half:** [test-suites#674](https://github.com/alkem-io/test-suites/pull/674) (open; `server-api/collabora/collabora-template-isolation.it-spec.ts`, the byte-level isolation proof AC1/AC2/AC3/AC6)

A template creator uploads a real file into a post template; every post created from it gets its own copy. The spec left two things to humans — the apply flow in a browser (R-12) and the innovation-pack route across accounts (R-11) — and persisted no browser walk at all. `templates-CRD/template-types/document-template-content.spec.ts` (nightly *Templates*) covers both.

Fixtures: `server-api/.../storage/files-to-upload/doc.pdf` for the browser authoring walk (the spec's own choice) and `templates-CRD/fixtures/document-template.docx`, a 978-byte minimal OOXML document generated for this plan, for the seeded template the apply walks copy. Every byte assertion compares sha256 of the file on disk with the bytes behind the document's `previewUrl` (storage REST).

| Case | Covers | Result 2026-10-19 (local stack, client-web `fa98c933b`, server `901f96281`) |
| --- | --- | --- |
| DT-1 | US1-S1 in the browser: Create collaboration-tool template → Document → upload `doc.pdf` → staged name + Remove file → Save → listed; API: `documentType` PDF derived from the file, bytes = fixture | green ×3 |
| DT-2 | **R-12 / human check 2**: Add Post → Find Template → Use template (.docx template) → Document chip checked, title prefilled → Post; the post offers "Open Document"; API: a distinct document, WORDPROCESSING, bytes = fixture; the template unchanged | green ×3 |
| DT-3 | AC2 in the browser: a plain member applies the same template; three distinct documents, all the fixture's bytes | green ×3 |
| DT-4 | **R-11 / human check 4**: a document template in an innovation pack on the organisation's account, applied (API, the exact mutation the client sends) from a space on the `space.admin` user's own account by that user, who holds no role in the pack's owner — accepted, own copy, fixture bytes | green ×3 |

Still manual: human check 1 (type in the real Collabora editor of a post, autosave, confirm the template and a sibling post are unchanged — AC3 proxies it with `replaceCollaboraDocument` in #674) and human check 3 (a real Word document keeps its formatting in Collabora; the generated fixture has one paragraph). Not covered: `.xlsx` / `.pptx` through the UI; the unentitled-space refusal (spec R-2, accepted as shipped behaviour); "Save as template" for document posts (out of scope by ruling).

Finding for the delivery pipeline: the `collabora` vitest project that holds #674's four cases is not part of `test:nightly` (`--project nightly`), so once merged they run only when invoked by name.


---

## Collaboration-tool template round-trip (client-web#10443, server#6682)

> **Status:** Approved — QA lead, in-session, 2026-10-19 · **Depth:** Light · **Found during:** Release 78 verification of client-web#10423 on dev (QA lead, 2026-10-19); neither defect belongs to a Release 78 story · **Spec:** `templates-CRD/template-types/collaboration-tool-template-roundtrip.spec.ts` (nightly Templates)

What a Space admin saves in the collaboration-tool template form must come back when the template is used or edited, and the creator must be able to edit the content they put into it. Two gaps were reproduced from a fresh scenario on the local stack and pinned with `test.skip`. The result column records that 2026-10-19 reproduction as it was; the automation column is each case's status now. The client-web#10443 pin on RT-2 and RT-3 was lifted by `workspace#096-collaboration-tool-template-with-documen` (client-web#10443 fixed); MT-1 and MT-2 stay pinned on server#6682. The first passing run of the un-skipped RT-2 and RT-3 against a client carrying the fix is recorded below the table.

| Case | Covers | Result 2026-10-19 (local stack, client-web `fa98c933b`, server `901f96281`) | Automation |
| --- | --- | --- | --- |
| RT-1 | Template form → Responses = Documents → Save; API: `allowedTypes = ["COLLABORA_DOCUMENT"]` (the server stores it) | green | automated |
| RT-2 | Add Post → Find Template → Use template: title prefilled **and Responses = Documents** | red → **client-web#10443** (`calloutTemplateMapper` maps `CollaboraDocument → 'none'`; no chip checked) | automated, un-skipped (client-web#10443 fixed) |
| RT-3 | Preview → Edit template: Responses = Documents | red → **client-web#10443** (same mapper) | automated, un-skipped (client-web#10443 fixed) |
| RT-4 | Edit template → change the description → Save: the new description is read back from the server (the save happened), and `allowedTypes` is unchanged (no write-back loss) | green | automated |
| MT-1 | Template form → Add to post = Memo → Save; API as the creator: `memo.createdBy` = creator, `myPrivileges` ∋ `UPDATE_CONTENT` | red → **server#6682** (`createdBy` null: the template path creates the callout without a `userID`) | skipped, pinned on server#6682 |
| MT-2 | Preview → Edit template → Open memo: the creator's editor is `contenteditable="true"` | red → **server#6682** (renders `contenteditable="false"`) | automated, un-skipped 2026-12-11 (server-go `ccd5b48`, client-web `d44a8b193`, 2026-12-11); was skipped, pinned on server#6682 |

**First passing run with the fix, 2026-11-02 (22:39 UTC):** RT-1, RT-2, RT-3 and RT-4 green, MT-1 and MT-2 skipped as pinned (4 passed, 2 skipped, exit 0). Isolated local stack, Chromium, client-web `dbbce7f22` (`fix/096-collaboration-tool-template-with-documen`, client-web#10543), server `65c4d1292` (`develop`, unchanged), test-suites `a7949c00`. Run reference: `workspace#096-collaboration-tool-template-with-documen` live round `full-1793658438-0`, track `test-suites-roundtrip`.

RT-2…RT-4 and MT-2 run on templates seeded by API as the same creator, so each case stands alone; RT-1 and MT-1 keep the browser authoring walk the QA lead followed on dev. Not a defect, recorded for the record: a post whose response type is Documents has no default document and no pre-populate control (client-web#10083 — documents are added to the published post), and the Documents chips are greyed out on a Space without `SPACE_FEATURE_OFFICE_DOCUMENTS` (the scenario is entitled in `beforeAll`). A Documents template applied on such a Space now preselects the greyed Documents chip, and publishing with it selected is refused by the server.

---

## Delete, comments and a member contribution (W2 Tier 1 item 16)

> 2026-11-09, branch `qa/w2-tier1-templates`. Source: client-net audit `docs/qa/server-rebuild/client-net-audit/README.md` §4 item 16 and `g4-templates-forms-forum.md`. The audit's other ask, replacing the hidden `test.fail` on client-web#10283, was done on develop by PR #682 (`verify/callout-template-verify.ts`: the preview must decode). It is not redone here.

### Template delete: un-commented, with a positive control and a read-back

`post-template › 1.4`, `community-guidelines-template › 1.5` and `whiteboard-template › 1.4` were commented out ("Delete flow not yet implemented for the redesigned Templates UI"). The CRD flow exists: the card's "Template actions" menu → Delete → the "Delete template?" alert → "Delete template". The three cases now share `template-types/delete-template.ts › deleteTemplateAndVerify`:

1. **Positive control:** each spec's `beforeAll` seeds a second template through the lib (`seedDeleteControlTemplate`: a Post template with a run-unique name). Before the delete, both cards are listed and the server holds the template exactly once.
2. **Confirm:** the alert names the template ("“<name>” will be permanently deleted."). The read-back waits for the browser's own `deleteTemplate` response (`expectMutationAnswered`). The dialog closes **before** the mutation answers (client-web `useTemplatesManager.confirmDelete` clears the pending delete first). A templates-set read that lands mid-delete failed once with `ENTITY_NOT_FOUND` on the half-deleted template's `profile` (see *Findings*).
3. **Server:** `readTemplatesSetTemplates` (session actor) no longer holds the name, holds exactly one template fewer, and still holds the control.
4. **UI after a reload:** the control card is visible (the list rendered), then the deleted card's preview button count is 0.

Regressions guarded: delete that does not persist (optimistic UI removal only); delete that removes the wrong or more than one template; the alert targeting another template; an absence read before the list rendered.

### Cases 1–8: the comments setting is asserted

`2`/`4`/`6`/`8` ("Comments: Enabled") used to assert exactly what their "Disabled" twins assert: `verifyContributionSettings`, the only place that read "Allow comments", returns early for `responseType: 'none'`. `usage/callout-template.use.comments.ts › verifyCalloutCommentsSetting` now runs for every case with no response type and a non-Poll/Form framing (1–8, 41):

- **Feed:** the published callout's card offers "Expand comments" exactly when the template enabled comments (client-web `PostCard` draws no comments footer for a comments-off callout with no messages). The card's Settings menu is asserted first, so a missing thread is the setting, not an undrawn card. Added by the PR challenge (QA-CH-03).
- **UI:** the published callout's Edit dialog, once its saved values are bound (the title box holds the callout's title) → More options → "Allow comments" is checked exactly when the template set it. The dialog is left with Escape.
- **API:** new lib `readCalloutsSetCalloutResponses` (session actor): exactly one stored callout with that title, and `settings.framing.commentsEnabled` equals the template's choice.

Regression guarded: the template's comments flag lost on template save or on "Use template" (either direction), which no case could see before.

### 17m: a member contributes to a template-made callout

New case `17m`, which runs right after `17` (Posts, members can add). `usage/contributions/callout-template.use.member.ts › verifyMemberAddsPost` opens a separate browser context as `space.member` (`openPersonaPage`; the shared persona is only read, never changed). The member sees case 17's callout and its "Add Post" button. The create dialog is pre-filled with the template's default response title. The member posts under a run-unique title, and the title renders in the card. The server (`readCalloutsSetCalloutResponses` as the member) stores exactly one post with that title on that callout, `createdBy` = the member's user id.

Regression guarded: "Members can add" honoured only as a switch state. Before this case no member persona ever acted on a template-made callout.

### 17cm: the member is refused on a Contrib: Admin callout

New case `17cm`, right after `17c` (Posts, Admins can add ON, Members can add OFF). `verifyMemberCannotAddPost` opens `space.member` again. The member sees 17c's callout and its Settings menu (the card rendered) but no "Add Post" on it. The member's `createContributionOnCallout` is refused with `CALLOUT_CLOSED` "Only admins are allowed to contribute to this Callout" (server `callout.resolver.mutations.ts`); the same call by `space.admin` is accepted, so the call itself is valid. Read back as the member: the admin's post is stored, the member's is not.

Regression guarded: "Members can add = OFF" not honoured (in the card or on the API). 17m alone only proved the ON row.

### Results (local stack, 2026-11-09)

Scope run: A = `post-template`, `community-guidelines-template`, `whiteboard-template` (16 cases after the change, 13 before); B = `callout-tests` cases 1–8, 17, 17m, 41 (`-g`, 11 cases after, 9 before). The full 69-case `callout-tests` was not run.

| Run | A | B |
|---|---|---|
| baseline (unmodified) | 13/13 | 9/9 (1–8, 17) |
| after 1 | 15/16: `post 1.4` red. The read-back raced the delete mutation (F-16-1). Fixed by waiting for the browser's `deleteTemplate` response | 11/11 |
| after 2 | 12/16: `whiteboard 1.1 Create` (unchanged case) red. The whiteboard editor dialog ("Drawing canvas") did not open; 3 later serial cases did not run. Green in the baseline and in runs 1, 3 and 4; attributed to timing under the parallel agent's load | 11/11 |
| after 3 | 16/16 | — |
| after 4 | 16/16 | — |

After the last change, A is green twice (runs 3 and 4) and B twice (runs 1 and 2).

### Red-proofs — item 16 (one run each)

| Oracle | Mutation | Result |
|---|---|---|
| delete read-back (post 1.4) | delete cancelled (Escape at the alert) | **red** — `"<name>" is no longer stored`: expected length 0, received 1 |
| delete UI after reload (post 1.4) | delete cancelled, server checks removed | **red** — the deleted card's preview button count expected 0, received 1 |
| comments UI (case 2) | expected state inverted | **red** — "Allow comments" expected unchecked, received checked |
| comments read-back (case 2) | UI check removed, expected value inverted | **red** — stored `commentsEnabled` expected false, received true |
| member post in the card (17m) | the member's Post never submitted (Escape) | **red** — the member's post button not found in the card |
| member post read-back (17m) | not submitted, UI check removed | **red** — "the member post is stored once on that callout": received 0 |

### Findings

**F-16-1: a templates-set read that overlaps a template delete fails as a whole (server, low).** Not a blocker for the delete itself: the delete completes and a later read is clean.

- **Seen:** once in `post-template › 1.4` (run 1, before the test waited for the mutation). Reproduced deterministically with a lib-only probe on the local stack: create a Post template, run two loops of `readTemplatesSetTemplates` while `deleteTemplate` runs. All 5 attempts showed 2–4 reads failing with `ENTITY_NOT_FOUND` at `lookup.templatesSet.templates[i].profile` ("Could not load relation 'profile' for Template for the given key: …").
- **Cause (server develop `51eb90878`):** `TemplateService.delete` (`src/domain/template/template/template.service.ts`) deletes the profile, then the authorization policy, then the template row, with no transaction. A reader in between still lists the row, its non-null `profile` cannot be loaded, and the whole `templatesSet` query errors.
- **Product effect:** any viewer of a space's template list (or of the deleting client's own refetch) during a delete gets an error instead of the list. client-web already works around one symptom: `useTemplatesManager.ts` reads with a one-shot query because a refetch after delete "surfaces a spurious ENTITY_NOT_FOUND toast".
- **Test-side handling:** the read-back waits for the browser's own `deleteTemplate` response (`expectMutationAnswered`). No `test.skip` is needed: delete works.
- **Disposition:** not filed. Proposed for the board as a small server issue. Per the workspace hardening gate, the simplest remedy (one transaction around the delete, or removing the row before its children) is for the fixer to choose.

### Constants asserted

- The alert copy `Delete template?` / `“<name>” will be permanently deleted.` / `Delete template` and the kebab label `Template actions` are client-web i18n strings (`crd-templates`). They move with the client, not with the server rebuild.
- **Rebaseline candidate:** `settings.framing.commentsEnabled` is the server field read for the comments setting. Under the rebuilt schema the read-back moves to wherever the flag lives.
- Template delete removes only the target (`length − 1`). This is not a server constant, but it holds only while the space's templates set has no server-side default templates added or removed concurrently.

### PR challenge (test-suites#715, 2026-11-10)

Challenged against the audit's item 16 and this plan's delete sections, on the local stack (server `develop` `51eb90878`, client-web `develop` `907103f5f`). What the challenge changed:

| ID | Finding | Change |
|---|---|---|
| QA-CH-01 | The `readCalloutsSetCalloutResponses` contract case checked types only, and its post check sat behind `if (contribution.post)` on a callout that takes links only, so it never ran | Seeds a Posts callout with comments OFF and one post by the admin; asserts `commentsEnabled` false (and true on the seeded post callout), the post title and `createdBy` = the admin |
| QA-CH-02 | `verifyCalloutTemplateUsage` took `calloutsSetId` as optional and skipped the comments check without it | Required; the guard is gone |
| QA-CH-03 | The comments check read the setting, not what a user sees | The feed card's "Expand comments" is asserted too (above) |
| QA-CH-04 | Only the "Members can add = ON" row was exercised by a member | New case `17cm` (above) |
| QA-CH-05 | The three delete sections expect "existing items created from the template are unaffected"; nothing pinned it | Community guidelines 1.5 re-reads the guidelines 1.4 applied (title, body, every link); whiteboard 1.4 requires the template 1.3 built from it to be stored and listed before and after; post: not covered, with the reason, in § 2.6 |
| QA-CH-06 | § 2.6 / 3.6 / 4.7 still said "Test File: To be implemented" | Point at the cases |
| QA-CH-07 | F-16-1's cause was not in the knowledge base | `docs/qa-knowledge/harness.md` (CRD template dialogs) |

**F-16-1, reproduced independently.** A lib-only probe outside the specs (create a Post template, two concurrent `readTemplatesSetTemplates` loops while `deleteTemplate` runs as the global admin) failed 2–3 of ~20 reads in each of 5 of 5 attempts with `ENTITY_NOT_FOUND` "Could not load relation 'profile' for Template" at `lookup.templatesSet.templates[0].profile`; the delete itself succeeded and the next read was clean every time. Cause confirmed in the server source: `TemplateService.delete` deletes the profile, the authorization and the row without a transaction, and `template.profileId` is `ON DELETE SET NULL`. Attribution: product defect, minor; no case is affected while the specs wait for `deleteTemplate`.

**Red-proofs added by the challenge (one run each, the file restored byte-identical after):**

| Oracle | Mutation | Result |
|---|---|---|
| feed comments (case 2) | expected count inverted | **red** at `callout-template.use.comments.ts:37`: expected 0, received 1 |
| feed comments (case 1) | expected count inverted | **red** at the same line: expected 1, received 0 |
| 17cm card | member persona swapped for the admin | **red** at `callout-template.use.member.ts:140`: "Add Post" count expected 0, received 1 |
| 17cm API refusal | admin persona, card check removed | **red** at `:168` "the member is refused": expected `["CALLOUT_CLOSED"]`, received `undefined` |
| guidelines unaffected (CG 1.5) | 1.4 not run (no guidelines applied) | **red**: the guidelines heading not visible |
| made-from-it kept (WB 1.4), before | 1.3 not run | **red** at `delete-template.ts:74`: its preview button not visible |
| made-from-it kept (WB 1.4), after | the derived template also deleted right after the browser's delete | **red** at `delete-template.ts:115` "… is still stored" |
| contract `commentsEnabled` | expected `true` | **red**: expected false to be true |
| contract post author | expected the space admin | **red**: post author mismatch |

**Runs after the challenge (local stack):** the full `Templates` project twice — run 1 95 passed + 4 skipped (21.6 min); run 2 stopped in the whiteboard file's `beforeAll`, where the unchanged `setupAuthentication` hung on `page.goto('/home')` until the 120 s hook timeout (environment, the stack answered normally right after; 90 passed, 4 did not run, nothing left behind); run 3 95 passed + 4 skipped (21.7 min). Timings in run 1: the delete cases 6.0 s (post), 8.3 s (community guidelines, incl. the guidelines re-read), 6.0 s (whiteboard); 17m 11.0 s; 17cm 5.9 s; cases 1–8 and 41 9–14 s each. The four skips are the recorded `collaboration-tool-template-roundtrip` defects (client-web#10443, server#6682). Contract project: 25/25.

