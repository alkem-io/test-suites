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
`afterAll`.

## Scenario → test mapping

Techniques: **UC** use-case walk with the stored event read back · **EP** sender partition (the web client vs
another Matrix client) · **NC** negative with a positive control.

| ID | Scenario | Technique | Oracle | Spec task |
|---|---|---|---|---|
| M-1 | A picks B from the comment box's "@" list and sends | UC | Stored event (A's session, `messages()`): `body` is exactly `@<B> <text>`, no `](`, no address; `format` is `org.matrix.custom.html`; `formatted_body` holds `<a href="https://matrix.to/#/<B's Matrix id>"><B></a>`; `m.mentions` equals `{user_ids: [B]}`. B sees a link named exactly `@<B>` to B's profile. B gets one mention notification for the post's room | T005, T006 |
| M-2 | A picks B in the group chat and sends | UC | The M-1 stored-event checks on the group room; B sees the chip | T007 |
| M-3 | B sends an Element-form mention of A to the post and to the group; the pill's text is a stale name, not A's | EP | A sees a link named exactly `@<A's current name>` to A's profile in each, and the stale name is nowhere on screen (US4-AS1: the chip shows the actor's current name, resolved from the declared id, not the pill's text) | T008 |
| M-4 | B sends `@<A> <text>` with no `m.mentions` and no HTML form | NC | Positive control: the whole text is shown. No `@<A>` chip and no link naming A | T009 |
| M-5 | Notifications settle, per channel (US3-AS1: one per enabled channel) | NC | In-app: A's mention notification for M-3's comment arrives (the settle signal: it was sent after M-2's chat mention); then B has exactly one mention notification for the post and none for the group (a conversation sends none). Email: A's mention mail for M-3's comment arrives (same signal); then B has exactly one mention mail, quoting the stored body as `@<B> <text>` with no `](` (contract, "Server") | T006, T007 |

## Red-proofs (2026-12-17, local server-go dev stack, client-web `develop` @ `f96764335`)

Two sabotage runs, each seen red at the intended line and then removed:
- **Write path** — A's browser rewrote the send to the pre-#10885 form (`[@Name](/user/…)` in `body`, no HTML form):
  M-1 red at `body reads "@Name" and the text`.
- **Read path** — A's browser stripped `format`/`formatted_body` from every event it read: M-3 red at the chip
  (the comment itself was found, so the red is the missing chip, not a missing message).

Not run: the suite against a client-web build without #10885. The stack's client is built from the base clone, and
the write-path sabotage sends exactly the form the old client sent.

## Not covered

| Scenario | Why |
|---|---|
| An edit (`m.replace`) of a mention | Contract row covered by client-web unit tests; no UI case here |
| A mention whose actor no longer resolves (plain `@Name`) | Needs a deleted user; server-go cannot delete users (PHOENIX GAP in forum-discussions helpers) |
| Contract rule 7 (an unresolvable draft mention is refused) | The composer cannot produce one by picking; client-web unit tests cover it |
| Mentions in a forum discussion | The "@" list of a forum discussion offers nobody (forum-discussions E5-1 is skipped for it) |
| A room mention (`m.mentions.room`) shows as a room mention, not a person (US4-AS3, FR-015) | **Open product decision.** client-web parses `mentionsRoom` (`matrixEvents.ts:410`) but nothing renders it: an `@room` from Element shows as plain text (reproduced on the local stack, 2026-12-17). Whether plain text satisfies "never a person", or a distinct room-mention rendering is required, is undecided; the case is written once that is ruled |
