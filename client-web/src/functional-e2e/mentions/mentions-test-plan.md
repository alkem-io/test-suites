# Test plan — mentions in the Matrix form (workspace#145-unified-mentions)

> **Status:** Built 2026-12-17, updated 2026-12-22 for `specs/152-group-chat-mention-notify` (server-go#367) and comment
> edits (client-web#10944) · **Source:** `agents-hq/specs/145-unified-mentions/` (spec, plan "Slice A-test",
> `contracts/matrix-mention-event.md`, `tasks/test-suites.md`) · **Change under test:** alkem-io/client-web#10885
> (Release 88). server-go needed no change (alkem-io/server-go#232 records the server side).

A chat or comment mention has one stored meaning: the mentioned actor, by stable id, in the standard Matrix form.
`body` reads `@Name`, `formatted_body` holds a `https://matrix.to/#/@<uuid>:<server>` anchor and `m.mentions` lists
the user. The web client writes that form, shows it as a chip whichever Matrix client sent it, and shows a typed
`@Name` without a declared mention as plain text. Release 88 QA verified chat on acceptance only; comment mentions
and the Element form had no automation.

## How to run

```bash
cd client-web
pnpm run test:nightly --project=Mentions                       # what the nightly runs
pnpm run test:local-stack --project="Local stack — mentions"   # the same file, from the local-stack config
```

Runs nightly as `Mentions`, in the serial lane. It needs what every nightly walk has: the app, the identity admin API,
the mail sink and, for the shared set-up, PostgreSQL. Matrix is served by the platform on the app's own origin. It was
`@local-stack` until 2026-12-22, for a reason that dates from the separate homeserver. **It has not run on
test-alkem.io yet.** The file is one serial walk; it seeds a public Space with a post (`createBaseScenario`, `addPostCallout`), two disposable users A
and B who join it by invitation, and a group conversation of A and B (`createRoom`). `afterAll` removes the Space, the
group (both members leave, each answer checked) and both sign-in identities; the two platform users stay, because
server-go cannot delete users. The Space is deleted by the file itself (`deleteSpaceTree` as the platform admin, then a read that must
find nothing), because the legacy `TestScenarioFactory.cleanUpBaseScenario` deletes nothing in client-web. server-go
tombstones a deleted Space: it can no longer be read, and its rows move under the tombstones root.

## Scenario → test mapping

Techniques: **UC** use-case walk with the stored event read back · **EP** sender partition (the web client vs
another Matrix client) · **NC** negative with a positive control.

| ID | Scenario | Technique | Oracle | Spec task |
|---|---|---|---|---|
| M-1 | A picks B from the comment box's "@" list and sends | UC | Stored event (A's session, `messages()`): `body` is exactly `@<B> <text>`; `format` is `org.matrix.custom.html`; `formatted_body` is exactly `<a href="https://matrix.to/#/<B's Matrix id>"><B></a> <text>`; `m.mentions` equals `{user_ids: [B]}`. B sees a link named exactly `@<B>` to B's profile. B gets one mention notification for the post's room | T005, T006 |
| M-2 | A picks B in the group chat and sends | UC | The M-1 stored-event checks on the group room; B sees the chip. B's notification is asserted in M-5 | T007 |
| M-3 | B sends an Element-form mention of A to the post and to the group; the pill's text is a stale name, not A's | EP | A sees a link named exactly `@<A's current name>` to A's profile in each, and the stale name is nowhere on screen (US4-AS1: the chip shows the actor's current name, resolved from the declared id, not the pill's text) | T008 |
| M-4 | B sends `@<A> <text>` with no `m.mentions` and no HTML form | NC | Positive control: the whole text is shown. No `@<A>` chip and no link naming A | T009 |
| M-5 | Notifications settle, per channel (US3-AS1; US3-AS2: a mention declared by another Matrix client notifies like one from the web client; spec 152 FR-001, FR-004: a group-chat mention notifies in-app and by push, never by email) | NC | B sends the sentinel, one more Element-form comment mention of A, after every event of M-1..M-4; its notification (found by message id) and its mail reach A. Then each user's TOTAL, from any room, and its split by room. In-app: A has exactly three (two for the post's comments: M-3's and the sentinel; one for the group: M-3's), B exactly two (M-1's comment, M-2's chat), and the group's one carries the chat's name. M-4's typed `@A` raised none. Email: A has exactly two (the two comments), B exactly one, quoting the stored body as `@<B> <text>` with no `](` (contract, "Server"); the group chat sent none | T006, T007 |
| M-6 | A edits a comment that mentions nobody and picks B from the "@" list (spec 152 US3-AS3) | UC | Stored event: `m.relates_to` replaces the comment, `m.new_content` is the Matrix form of M-1, and the top-level `m.mentions` equals `{user_ids: [B]}`. B sees the new text with the chip and "Edited", and the old text is gone. After a second sentinel B has exactly one more in-app notification (for the post's comments) and one more mail, which quotes the edited text | — |
| M-7 | A attaches an image to a comment, picks B from the "@" list, adds text and sends (regression guard for client-web#10950) | UC | Stored event: `msgtype` is `m.image`, `url` is an `mxc://` address, and the caption is exactly the Matrix form of M-1. B sees the image and, in its caption, a link named exactly `@<B>` to B's profile. After a sentinel B has exactly one more in-app notification than after M-6 (for the post's comments) and one more mail, which quotes the caption. Comments only: chat sends the text and the image as two messages | — |
| M-8 | A edits M-6's comment again, keeping B (US3-AS4, US1-AS3 "keep") | NC | The editor opens on `@<B> <text>`. Stored event: `m.relates_to` replaces the same comment, `m.new_content` is the Matrix form of M-1, and the top level names nobody. B sees the new text with the chip. After a sentinel B's in-app and mail totals are M-7's | — |

## Settle and its residual risk

The totals of M-5 to M-8 close on an event, not a timer: the sentinel, a comment mention of A that B sends after
every event before it (`settleNotifications`). Its notification is found by its message id and its mail by its text, so
neither can be confused with an earlier one. server-go delivers outbox rows at least once and unordered across rows (server-go
`docs/events-notifications-search.md`, "Delivery guarantees"), so a retried earlier row could land after the signal.
Each consumer holds one message at a time (`MaxAckPending = 1`), so a run without retries is exact. No product
constant bounds a retry (the backoff runs to 10 minutes), so no honest window exists. Rejected: a fixed sleep (no
constant to derive it from); the `notificationRecipients` preview (it predicts a hypothetical event from server
internals, not what this message did).

## Builds the suite was run against

| Date | client-web | server-go | Result |
|---|---|---|---|
| 2026-12-17 | `develop` @ `f96764335`, then `8bb53e097` | not recorded | M-1 to M-5 passed |
| 2026-12-21 | `develop` @ `7d8bd8a00` | not recorded (before server-go#367) | M-1 to M-5 passed |
| 2026-12-22 | `develop` @ `70ae8626c` | `develop` @ `42f3a3a` | M-1 to M-6 passed, twice in a row; forum comments (E5-1 included) 4 of 4, twice in a row |
| 2026-12-22 | `develop` @ `35036c43b` (includes client-web#10949) | `develop` @ `7ac83b3`, then `31e6627` | M-1 to M-7 passed, twice in a row on each |
| 2026-12-22 | `develop` @ `35036c43b` | `develop` @ `297479a` | M-1 to M-8 and forum E5-1 passed, twice in a row, through the nightly config against a local stack |

## Red-proofs (2026-12-17, local server-go dev stack, client-web `develop` @ `f96764335`)

Two sabotage runs, each seen red at the intended line and then removed:
- **Write path** — A's browser rewrote the send to the pre-#10885 form (`[@Name](/user/…)` in `body`, no HTML form):
  M-1 red at `body reads "@Name" and the text`.
- **Read path** — A's browser stripped `format`/`formatted_body` from every event it read: M-3 red at the chip
  (the comment itself was found, so the red is the missing chip, not a missing message).

A third, for the settle signal (2026-12-21, local server-go dev stack; client image built from the base clone at client-web `develop` @ `7d8bd8a00`):
- **A late extra notification** — M-4 also sent a declared comment mention of A, before the sentinel: M-5 red at
  `A: two mention notifications in all` (received 3).

Against the new totals and M-6 (2026-12-22, client-web `develop` @ `70ae8626c`, server-go `develop` @ `42f3a3a`):
- **The totals before server-go#367** — the file as it was, expecting no group-chat notification: M-5 red at
  `A: two mention notifications in all` (received 3, one naming the group room).
- **A typed "@A" that does notify** — M-4's chat message declared A: M-5 red at `A: three mention notifications in all`
  (received 4).
- **An edit that does not declare the new person** — A's browser dropped the edit's top-level `m.mentions`: M-6 red at
  `the edit declares B as newly mentioned`; with that check taken out, red at
  `B: one more mention notification than in M-5` (received 2).
- **A refused `leave`** — a wrong room id: the clean-up fails and names both steps.

For M-7 (2026-12-22, client-web @ `859f651b0`, the commit before the fix client-web#10949; server-go `develop` @ `7ac83b3`):
- **The product without the fix** — M-1 to M-6 passed and M-7 was red at `the message declares its HTML form` (received
  `undefined`); with the stored-form check taken out, red at `the caption mentions B as a chip` (no such link, while the
  image was visible).

Against M-7's totals and M-8 (2026-12-22, client-web `develop` @ `35036c43b`, server-go `develop` @ `297479a`; assertions
made soft, so every line reports):
- **A caption that declares nobody** — M-7 red at B's in-app totals, the mail total and the quoted caption.
- **A second edit that declares B again** — M-8 red at `the second edit declares nobody as newly mentioned` and at B's
  in-app and mail totals: the server notifies whoever the top level names.
- **A second edit whose new content lost its mention** — M-8 red at the Matrix form and at the chip.

Not run: the suite against a client-web build without #10885. The stack's client is built from the base clone, and
the write-path sabotage sends exactly the form the old client sent.

## Not covered

| Scenario | Why |
|---|---|
| Other edits of a mention (US1-AS3 "remove", US2-AS4; spec 152 US3-AS1, AS2) | M-6 adds a person to a comment and M-8 keeps them. Removing one is not walked. Also elsewhere: chat edits in the web client and from Element (client-web `e2e/specs/145-chat-message-edit.*`, run by hand: no client-web workflow runs `e2e/`), a chat edit that adds a mention (server-go `TestMatrixChatEditMentionOverHTTP`). Not walked through the browser: a chat edit that adds a mention |
| A reply keeps its `m.relates_to` and its mention set (US1-AS4, contract rule 5) | Unit-tested in client-web#10885 (`useCrdRoomComments.test.tsx` and `useConversationView.test.ts` › "a reply with a mention keeps its relation"); a UI reply walk would add the thread UI, which forum-discussions J3-2 covers |
| An actor mentioned twice is declared once (contract rule 3, FR-009) and notified once | Declaration unit-tested (`mentionMarkup.test.ts` › "declares an actor once however often the message mentions it"); the notify-once side needs a second walk for one assertion. In `docs/qa-knowledge/deferred.md` |
| A message with no mention is sent as today (contract rule 6) | Unit-tested (`mentionMarkup.test.ts` › "leaves a message with no mention as it is"; `useCrdRoomComments.test.tsx` › "sends a comment with no mention without a rich form") |
| A `matrix.to` anchor not in `m.mentions` is an ordinary link (contract, read table) | Unit-tested (`MessageHtml.test.tsx` › "the same anchor for a person the message does not declare is an ordinary link"); confirmed on the local stack by the QA challenge of this PR (2026-12-17) |
| A display name with markup characters (FR-013) | Unit-tested (`mentionMarkup.test.ts` › "keeps a name with markup characters literal, escaped for HTML"); the harness's disposable users are alphanumeric (`Crud <token>`) |
| The chip shows the new name after a rename (US1-AS5, SC-004) | M-3 proves the chip takes the name from the actor, not from the message (a stale pill text never reaches the screen). A rename itself is not walked: one more profile edit for a rule M-3 already discriminates |
| A virtual contributor mention invokes it once (US3-AS3) | Virtual contributors are paused (client-web#10398; `contributors-crud` VC 3.5 pins the paused "@" list) |
| A mention of someone who cannot read the room does not notify them (US3-AS5) | Covered at API level: `server-api/src/functional-api/notifications/user/mention-user.it-spec.ts` › "a mentioned user who cannot read the callout is not notified" |
| A mention of an organisation | Covered at API level: `server-api/src/functional-api/notifications/organization/mention-organization.it-spec.ts` |
| Push, the third channel a mention uses (on by default) | No push receiver in the harness, so M-5 and M-6 prove in-app and email only. The push text is asserted in server-go (spec 152 SC-001) |
| A malformed or foreign id in `m.mentions` | Not covered here. Only another Matrix client can send one. In `docs/qa-knowledge/deferred.md` |
| A person declared in `m.mentions` whose name the text does not show | Not covered here. Only another Matrix client can send one; what the reader should see is not specified. In `docs/qa-knowledge/deferred.md` |
| Element and other Matrix clients render the web client's pill (US2-AS1, SC-002's other directions) | Manual: needs a real Element client. This suite pins the standard form those clients read (M-1, M-2) |
| Existing messages written before #10885 (US5, SC-005) | Slice C, not designed (spec plan) |
| A mention whose actor no longer resolves (plain `@Name`) | Needs a deleted user; server-go cannot delete users (PHOENIX GAP in forum-discussions helpers) |
| Contract rule 7 (an unresolvable draft mention is refused) | The composer cannot produce one by picking; client-web unit tests cover it |
| Mentions in a forum discussion | Covered by forum-discussions E5-1, which runs again since 2026-12-22 (it searches by the full name). The rule under test is the same in every room, so this walk uses a Space post |
| A room mention (`m.mentions.room`) shows as a room mention, not a person (US4-AS3, FR-015) | **client-web defect [alkem-io/client-web#10931](https://github.com/alkem-io/client-web/issues/10931); the case is written once it is fixed.** client-web parses `mentionsRoom` (`matrixEvents.ts`, `richTextOf`) but nothing renders it: an `@room` from Element shows as plain text (reproduced on the local stack, 2026-12-17). The product ruling is that a distinct room mention is required; plain text is not enough. What it looks like is still open there, so there is no oracle to write a skipped case against. In `docs/qa-knowledge/deferred.md` |
