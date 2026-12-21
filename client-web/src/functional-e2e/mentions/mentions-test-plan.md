# Test plan — mentions in the Matrix form (workspace#145-unified-mentions)

> **Status:** Built 2026-12-17 · **Source:** `agents-hq/specs/145-unified-mentions/` (spec, plan "Slice A-test",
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
pnpm run test:local-stack --project="Local stack — mentions"
```

`@local-stack`: comments and chat go browser → Matrix, which the shared test cluster cannot serve. The file is one
serial walk; it seeds a public Space with a post (`createBaseScenario`, `addPostCallout`), two disposable users A
and B who join it by invitation, and a group conversation of A and B (`createRoom`), and deletes all of it in
`afterAll`. The Space is deleted by the file itself (`deleteSpaceTree` as the platform admin, then a read that must
find nothing), because the legacy `TestScenarioFactory.cleanUpBaseScenario` deletes nothing in client-web. server-go
tombstones a deleted Space: it can no longer be read, and its rows move under the tombstones root.

## Scenario → test mapping

Techniques: **UC** use-case walk with the stored event read back · **EP** sender partition (the web client vs
another Matrix client) · **NC** negative with a positive control.

| ID | Scenario | Technique | Oracle | Spec task |
|---|---|---|---|---|
| M-1 | A picks B from the comment box's "@" list and sends | UC | Stored event (A's session, `messages()`): `body` is exactly `@<B> <text>`, no `](`, no address; `format` is `org.matrix.custom.html`; `formatted_body` holds `<a href="https://matrix.to/#/<B's Matrix id>"><B></a>`; `m.mentions` equals `{user_ids: [B]}`. B sees a link named exactly `@<B>` to B's profile. B gets one mention notification for the post's room | T005, T006 |
| M-2 | A picks B in the group chat and sends | UC | The M-1 stored-event checks on the group room; B sees the chip | T007 |
| M-3 | B sends an Element-form mention of A to the post and to the group; the pill's text is a stale name, not A's | EP | A sees a link named exactly `@<A's current name>` to A's profile in each, and the stale name is nowhere on screen (US4-AS1: the chip shows the actor's current name, resolved from the declared id, not the pill's text) | T008 |
| M-4 | B sends `@<A> <text>` with no `m.mentions` and no HTML form | NC | Positive control: the whole text is shown. No `@<A>` chip and no link naming A | T009 |
| M-5 | Notifications settle, per channel (US3-AS1: one per enabled channel; US3-AS2: a mention declared by another Matrix client notifies like one from the web client) | NC | B sends one more Element-form comment mention of A, after every event of M-1..M-4: the sentinel. In-app: A's notification for the sentinel arrives, found by its message id (the settle signal, and US3-AS2); then each user's TOTAL mention notifications, from any room: A has exactly two, both for the post's comment (M-3's comment and the sentinel; M-3's chat and M-4's typed `@A` raised none), B has exactly one, for M-1's comment (M-2's chat raised none: a conversation sends none). Email: A's mail for the sentinel arrives (same signal), and A has exactly two mention mails; B's mail is polled for on its own (delivery is unordered), then B has exactly one, quoting the stored body as `@<B> <text>` with no `](` (contract, "Server") | T006, T007 |

## Settle and its residual risk

M-5's negatives close on an event, not a timer: the sentinel, a comment mention of A that B sends at the start of
M-5, after every event M-1..M-4 sent. Its notification is found by its message id and its mail by its text, so
neither can be confused with an earlier one. server-go delivers outbox rows at least once and unordered across rows (server-go
`docs/events-notifications-search.md`, "Delivery guarantees"), so a retried earlier row could land after the signal.
Each consumer holds one message at a time (`MaxAckPending = 1`), so a run without retries is exact. No product
constant bounds a retry (the backoff runs to 10 minutes), so no honest window exists. Rejected: a fixed sleep (no
constant to derive it from); the `notificationRecipients` preview (it predicts a hypothetical event from server
internals, not what this message did).

## Red-proofs (2026-12-17, local server-go dev stack, client-web `develop` @ `f96764335`)

Two sabotage runs, each seen red at the intended line and then removed:
- **Write path** — A's browser rewrote the send to the pre-#10885 form (`[@Name](/user/…)` in `body`, no HTML form):
  M-1 red at `body reads "@Name" and the text`.
- **Read path** — A's browser stripped `format`/`formatted_body` from every event it read: M-3 red at the chip
  (the comment itself was found, so the red is the missing chip, not a missing message).

A third, for the settle signal (2026-12-21, local server-go dev stack; client image built from the base clone at client-web `develop` @ `7d8bd8a00`):
- **A late extra notification** — M-4 also sent a declared comment mention of A, before the sentinel: M-5 red at
  `A: two mention notifications in all` (received 3).

Not run: the suite against a client-web build without #10885. The stack's client is built from the base clone, and
the write-path sabotage sends exactly the form the old client sent.

## Not covered

| Scenario | Why |
|---|---|
| An edit (`m.replace`) of a mention (US1-AS3, US2-AS4, US3-AS4) | Read side unit-tested in client-web#10885 (`matrixEvents.test.ts` › "an edit replaces all of them with those of its new content"); the web client offers no edit of a sent comment or chat message to walk. Whether an edit that adds a mention notifies is slice B, not designed |
| A reply keeps its `m.relates_to` and its mention set (US1-AS4, contract rule 5) | Unit-tested in client-web#10885 (`useCrdRoomComments.test.tsx` and `useConversationView.test.ts` › "a reply with a mention keeps its relation"); a UI reply walk would add the thread UI, which forum-discussions J3-2 covers |
| An actor mentioned twice is declared once (contract rule 3, FR-009) and notified once | Declaration unit-tested (`mentionMarkup.test.ts` › "declares an actor once however often the message mentions it"); the notify-once side needs a second walk for one assertion. Follow-up |
| A message with no mention is sent as today (contract rule 6) | Unit-tested (`mentionMarkup.test.ts` › "leaves a message with no mention as it is"; `useCrdRoomComments.test.tsx` › "sends a comment with no mention without a rich form") |
| A `matrix.to` anchor not in `m.mentions` is an ordinary link (contract, read table) | Unit-tested (`MessageHtml.test.tsx` › "the same anchor for a person the message does not declare is an ordinary link"); confirmed on the local stack by the QA challenge of this PR (2026-12-17) |
| A display name with markup characters (FR-013) | Unit-tested (`mentionMarkup.test.ts` › "keeps a name with markup characters literal, escaped for HTML"); the harness's disposable users are alphanumeric (`Crud <token>`) |
| The chip shows the new name after a rename (US1-AS5, SC-004) | M-3 proves the chip takes the name from the actor, not from the message (a stale pill text never reaches the screen). A rename itself is not walked: one more profile edit for a rule M-3 already discriminates |
| A virtual contributor mention invokes it once (US3-AS3) | Virtual contributors are paused (client-web#10398; `contributors-crud` VC 3.5 pins the paused "@" list) |
| A mention of someone who cannot read the room does not notify them (US3-AS5) | The "@" list offers only the room's readers, so the UI cannot produce it; it needs a sent Element-form event naming an outsider. Follow-up |
| Element and other Matrix clients render the web client's pill (US2-AS1, SC-002's other directions) | Manual: needs a real Element client. This suite pins the standard form those clients read (M-1, M-2) |
| Existing messages written before #10885 (US5, SC-005) | Slice C, not designed (spec plan) |
| A mention whose actor no longer resolves (plain `@Name`) | Needs a deleted user; server-go cannot delete users (PHOENIX GAP in forum-discussions helpers) |
| Contract rule 7 (an unresolvable draft mention is refused) | The composer cannot produce one by picking; client-web unit tests cover it |
| Mentions in a forum discussion | forum-discussions E5-1 is skipped because its "@" list offered nobody. A last-name search here offered nobody too, which the display-name prefix rule alone explains; a full-name search on a forum was not retried. The rule under test is the same in every room, so the walk uses a Space post |
| A room mention (`m.mentions.room`) shows as a room mention, not a person (US4-AS3, FR-015) | **client-web defect [alkem-io/client-web#10931](https://github.com/alkem-io/client-web/issues/10931); the case is written once it is fixed.** client-web parses `mentionsRoom` (`matrixEvents.ts:410`) but nothing renders it: an `@room` from Element shows as plain text (reproduced on the local stack, 2026-12-17). The product ruling is that a distinct room mention is required; plain text is not enough |
