# client-web on Phoenix — port status

Status of the Playwright suite against **Phoenix** (the Go server rewrite) on the local stack
(`phoenix/deploy/local`, gateway `:3400`) with the phoenix branch of client-web. How to port a spec:
[`phoenix-porting.md`](./phoenix-porting.md). The lib: [`../../lib/README.md`](../../lib/README.md).

**Last full nightly run (2026-12-04, client `phoenix` 7a3ff3eca, Phoenix f391652, fresh database): 342 passed · 2 failed ·
571 skipped · 18 min** (2 workers, chromium). The two failures are client-side and left red: Support navigation's Home
link is covered by the language-offer banner on a fresh database (the banner must never block, FR-020), and Authz admin
guard 5.2 lands on the client's "offline" error page (cause not confirmed).
Every skip carries its reason in the code: `PHOENIX GAP` (the server does not serve it), `CLIENT GAP` (the phoenix
client still sends legacy GraphQL or does not render it), `PHOENIX DEFECT` (reproduced server fault),
`COULD NOT MAKE WORK` (unattributed). `grep -rn "PHOENIX GAP\|CLIENT GAP\|PHOENIX DEFECT\|COULD NOT MAKE WORK" src`
lists them.

```bash
cp .env.default .env                       # Phoenix values, PW_BROWSER=chromium
npx playwright test --config=config/playwright.config.nightly.ts --project="Space"
```

## Per project

| Project | Passed | Failed | Skipped |
|---|---|---|---|
| Language offer setup | 2 | 0 | 0 |
| Platform smoke | 3 | 0 | 1 |
| Authentication | 25 | 0 | 3 |
| Session revocation | 12 | 0 | 0 |
| Space | 12 | 0 | 12 |
| Public Space | 16 | 0 | 6 |
| Space join and invite | 6 | 0 | 1 |
| Subspace create | 2 | 0 | 1 |
| Space settings write | 8 | 0 | 0 |
| Memberships | 8 | 0 | 12 |
| Memberships — serial | 2 | 0 | 1 |
| Content editing | 0 | 0 | 7 |
| Whiteboard guest share | 0 | 0 | 10 |
| Profile editing | 2 | 0 | 8 |
| Contact leads | 0 | 0 | 5 |
| Support navigation | 2 | 0 | 2 |
| Explore platform | 18 | 0 | 4 |
| Callouts | 22 | 0 | 15 |
| Form callout framing | 23 | 0 | 6 |
| Form callout framing — serial | 0 | 0 | 6 |
| Templates | 4 | 0 | 20 |
| Templates — serial | 0 | 0 | 4 |
| Templates — collaboration tools 1–16, 41 | 0 | 0 | 19 |
| Templates — collaboration tools 17–24 | 0 | 0 | 15 |
| Templates — collaboration tools 25–40 | 0 | 0 | 20 |
| Templates — collaboration tools 42–58 | 0 | 0 | 17 |
| Authz admin guard | 11 | 0 | 9 |
| Platform roles | 49 | 0 | 12 |
| Applications | 10 | 0 | 16 |
| Default Template Per Flow State | 2 | 0 | 3 |
| Callout placement | 4 | 0 | 3 |
| File uploads | 0 | 0 | 4 |
| Task boards | 1 | 0 | 4 |
| Community guidelines | 2 | 0 | 0 |
| User Profile | 3 | 0 | 29 |
| Forum categories | 2 | 0 | 0 |
| Timeline | 5 | 0 | 9 |
| Language offer | 16 | 0 | 0 |
| Chat avatars | 12 | 0 | 3 |
| Messaging notifications | 3 | 0 | 0 |
| Subspaces callout | 2 | 0 | 21 |
| Subspaces callout — serial | 0 | 0 | 11 |
| Space banner | 3 | 0 | 0 |
| Sidebar widgets | 14 | 0 | 16 |
| Classifications | 7 | 0 | 12 |
| Account deletion | 1 | 0 | 10 |
| Account deletion — serial | 0 | 0 | 2 |
| Callout reactions | 0 | 0 | 3 |
| Callout reaction notifications | 0 | 0 | 4 |
| Organization space invitations | 0 | 0 | 18 |
| Organization space invitations — serial | 0 | 0 | 7 |
| Organization user associates | 1 | 0 | 41 |
| Organization email invitations | 4 | 0 | 20 |
| Support org community admin | 0 | 0 | 6 |
| Organization space membership | 0 | 0 | 17 |
| Contribution notify switch | 2 | 0 | 2 |
| Comment images | 6 | 0 | 9 |
| Comment images — serial | 9 | 0 | 0 |
| Contributors callout | 3 | 0 | 40 |
| Contributors callout — serial | 0 | 0 | 9 |
| Contributors CRUD | 3 | 0 | 24 |
| Memo PDF download | 0 | 0 | 6 |
| Whiteboard collaboration | 0 | 0 | 2 |
| Forum discussions | 1 | 0 | 0 |
| Innovation packs | 0 | 0 | 3 |
| Admin organisations | 0 | 0 | 2 |

## What blocks the skipped cases

### Phoenix (server) gaps
- **No organizations** (create/update/delete) and **no virtual contributors / innovation packs** creation — every
  organization-centric walk (org invitations, associates, org space membership, org profile pages, admin
  organisations, org-hosted spaces) is skipped.
- **No deletion** of spaces, users or organizations — teardown removes only Kratos identities; spaces stay
  (run-unique handles, harness plan with 100 000 space slots).
- **User pages**: `node(id)` of a user and `updateActor` answer UNAVAILABLE (GAP-RF1-ACTOR-FACE-PLACEHOLDERS).
- **`Space.subspaces` is empty** and `spaces(filter: {ids})` is UNAVAILABLE — the Subspaces grid lists nothing.
- **Notifications** missing for: inviting an existing user, reactions, form responses (`post.response.created.v1`
  has no consumer); no RabbitMQ push counters.
- **Templates**: POST/SPACE/DOCUMENT templates need a structural body; no `deleteTemplate`; no post templates.
- **Collab documents** (whiteboard/memo) answer UNAVAILABLE on the local stack (`COLLAB_PUBLIC_BASE_URL` unset);
  office documents refused with ENTITLEMENT; memo PDF export 501; no guest access in the schema.
- **Search** (WP-SRCH1), **second factor**, plan assignment (`assignPlan`), transfers/conversions, login-email
  change, Spaces Reader seeding — not served.
- Role-rule refusals (audit-reader exclusivity, spaces-reader service profile, self-assignment) answer generic
  "invalid"/"forbidden" with no actionable code.
- Contributors post content is always null; Subspaces post content null; a new subspace gets no sidebar config;
  `Post.can.readAllResponses/moderateResponses` always false; form response visibility not returned.
- **PHOENIX DEFECT**: five concurrent responses on a one-response form stored two (form-callout-framing US2-AS12,
  intermittent race).

### Phoenix client (client-web `phoenix` branch) gaps
The client still sends legacy GraphQL, which Phoenix rejects (422 VALIDATION), for: callout create/publish/edit/
delete, contributions, feed reorder, form writes and response listing, task-board writes; Settings → Templates,
template picker, Save-as-template, classification picker, Innovation Library and pack pages; the Account tab
(Hosted Spaces "Not available"); user settings/profile tabs; reference, gallery, avatar and group-photo uploads;
admin Users / Spaces / Licensing / Transfers; Contact Leads; forum mention list; account deletion.
Also: subspace pages render without their sidebar (no Add Post, no Community, no Create); subspace settings route
to Access Restricted although `can.update` is true; request events compared in upper case (`'APPROVE'`, `'CANCEL'`)
while Phoenix sends lower case — no Approve/Reject/Revoke buttons, no Accept on the About dialog; the reactions bar
is never rendered; image comments lose their mime type; calendar "Add event" hidden; unticking Lead+Admin in one save
re-grants Lead.

### Behaviour changes the specs now expect (not gaps)
- Top-level space membership only by join / apply / invite; direct grants only in subspaces.
- Hidden things read as **not found** (FC-D36): "Page not found" instead of the redirect dialog.
- The creator is the only lead ("Space Lead", singular); new spaces start RESTRICTED with member video calls off.
- No "Verify your email" step after registration (no `show_verification_ui` hook in Phoenix's Kratos).
- E-mail contact consent is `core.email_contact`, separate from chat (`core.user_contact`).
- Uploaded images are re-encoded (bytes differ).
