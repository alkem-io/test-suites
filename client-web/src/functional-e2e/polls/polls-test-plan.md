# Test plan — Polls: voting and the option lock

> **Status:** Draft — written with the fix for [server-go#290](https://github.com/alkem-io/server-go/issues/290); awaiting QA lead review · **Depth:** light (one rule, one defect, two repos) · **Story:** [server-go#290](https://github.com/alkem-io/server-go/issues/290)

- **Suite:** `client-web/src/functional-e2e/polls/` (acceptance walks, this directory).
- **API coverage** (`server-api/src/functional-api/`), none of which sees what the voter's page does next:
  - `callout/poll/poll-vote-verdict.it-spec.ts` — #290's fifth expectation: `can.respond` and `can.vote` are the same on `node`, `post`, the answers to `vote`, `addPollOption`, `updatePollOptions` and `setPollStatus`, and the `postChanged` push; a signed-in non-member reads "may not" on both reads and in the push. The browser walks cannot see this one: since client-web#10896 the poll reads only `can.vote`, so they stay green if `can.respond` drifts again.
  - `callout/poll/poll-option-edits.it-spec.ts` — editing the options of a poll with votes, open and closed.
  - `callout/poll/poll-results-visibility.it-spec.ts` — who sees which results (visible, hidden, total only).
  - `templates/` (`space-templates-poll-form.it-spec.ts`, `poll-form-callout-templates.it-spec.ts`) — a vote on a template-made poll is accepted.
- **Other browser coverage:** `templates-CRD/template-types/poll-form-save-as-template.spec.ts` casts one vote on a template-made poll's card and reads the total back. It does not check the lock, the removal or a reload.

A poll is a post whose options a member votes on: one option (`max: 1`, radios) or several (`max: 0`, checkboxes). **The rule under test:** a person's options are enabled until their vote is saved, disabled from then on (also after a reload) and enabled again after "Remove my vote"; another person's vote changes the results and nothing else.

**The defect (#290):** the answer to `vote` and the live `postChanged` push carried `can.respond: false` for a poll while the page load carried `true`, and the client read `can.respond` as "may vote". So the options locked for good after any vote — a person's own (a second option could not be added, "Remove my vote" left them locked) or anybody else's (a person who had not voted could no longer vote). A reload unlocked them.

## How to run

Needs a running app reachable from `client-web/.env` and the harness personas registered (`space.member` votes in the browser, `space.admin` over the API). The file seeds its own Space and polls, and deletes the Space when it ends.

```bash
cd client-web
UI_HEADLESS=true pnpm exec playwright test src/functional-e2e/polls --workers=1
```

Nightly: the **`Polls`** project of `config/playwright.config.nightly.ts` (`extended` tier, parallel lane).

## Risk

| #   | Risk (in user terms)                                                              | Likelihood | Impact | Level    | Drives           |
| --- | --------------------------------------------------------------------------------- | ---------- | ------ | -------- | ---------------- |
| R1  | A member cannot vote for several options on a poll that allows it                 | Medium     | High   | **High** | US1-AS1, US1-AS3 |
| R2  | A member's options are disabled because somebody else voted                       | Medium     | High   | **High** | US1-AS3          |
| R3  | After "Remove my vote" the options stay disabled, so the vote cannot be recast    | Medium     | High   | **High** | US1-AS1, US1-AS2, US1-AS4 |
| R4  | A saved vote can be changed without removing it first (options not locked)        | Low        | Medium | Medium   | US1-AS1, US1-AS2, US1-AS4 |
| R5  | The lock is page state only: a reload lets a voter change the vote without removing it | Low   | Medium | Medium   | US1-AS1, US1-AS2, US1-AS4 |
| R6  | Results do not update while the poll is open                                      | Low        | Low    | Low      | US1-AS3          |
| R7  | A vote on a poll takes the reaction control away from everybody who has it open   | Medium     | Low    | Low      | US1-AS3          |
| R8  | The lock works in the post's dialog but not on its card on the Space page         | Low        | Medium | Medium   | US1-AS4          |

## Scenario → test mapping

`us1-vote-lock.spec.ts` — every case reads the vote back as the voter over the API, beside what the page shows.

| Scenario                                                                                                                                                                                                 | Technique                         | Test                                                                                                    |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Several answers: options enabled → two options saved as one vote → options disabled, "Remove my vote" offered → still disabled after reload → remove → enabled and cleared → a new vote is saved and locks | State transition (no vote ⇄ voted) | `US1-AS1 Several answers: two options are saved, then the options stay locked until the vote is removed` |
| One answer: enabled → pick saved → disabled → still disabled after reload → remove → enabled → another pick is saved and locks → remove without a reload → enabled                                                                           | State transition                  | `US1-AS2 One answer: the pick locks the options, and removing the vote unlocks them`                     |
| Another person votes while my poll is open: the result bar moves without a reload, my options stay enabled and unselected and I can still react to the post; I can vote for two options; their next change leaves my vote saved, locked and removable | State transition, two actors | `US1-AS3 Another person's vote moves the results and leaves my options enabled` |
| The same poll on its post's card on the Space page (one answer): enabled → pick saved → disabled, "Remove my vote" offered → still disabled after a reload → remove → enabled | State transition | `US1-AS4 On the Space page card: my vote locks the options, also after a reload, until I remove it` |

`server-api/src/functional-api/callout/poll/poll-vote-verdict.it-spec.ts` — decision table, reader x read path.

| Read path | Member (or the admin, where the change needs the right to edit the post) | Signed-in non-member |
| --- | --- | --- |
| `node`, `post` | `a member may, on both reads and in the answer to their own vote` | `control: a signed-in non-member may not, on both reads` |
| answer to `vote` | same test | no row: the vote is refused |
| answer to `addPollOption` | `a member who adds an option` | no row: refused |
| answer to `updatePollOptions` | `an admin who edits the options` | no row: refused |
| answer to `setPollStatus` | `an admin who reopens the poll` | no row: refused |
| `postChanged` push | `a member still may in the live update that another person's vote pushes to them` | `control: a signed-in non-member may not in the live update that a member's vote pushes to them` |

## Red-proof

2026-12-17, local stack, server-go and client-web `develop`, then with the fixes undone:

| Undone | Browser walks | `poll-vote-verdict.it-spec.ts` |
| --- | --- | --- |
| nothing | 3/3 green, twice | 3/3 green |
| server-go#301 | 3/3 green | both member cases red, the non-member control green |
| server-go#301 and client-web#10896 | 3/3 red: US1-AS1 and US1-AS2 at the lock after the reload, US1-AS3 at "my options stay enabled" | not rerun (the client plays no part) |

The table covers the cases that existed then (US1-AS1 to US1-AS3; the first three of the API file).

2026-12-22, QA PR challenge, local stack with both fixes in place. The defect was simulated, not rebuilt: the browser got a rewritten poll script and rewritten answers, the API file ran through a proxy that rewrote them. Every new assertion went red at least once.

| Simulated | Red |
| --- | --- |
| #290 as it was: votes and pushes answer "may not", and the lock follows that | US1-AS1 and US1-AS2 after the reload, US1-AS3 at "my options stay enabled", US1-AS4 after the reload; every member and admin case of the API file |
| Only the reaction right is lost in the push | US1-AS3 at the reaction control |
| A non-member is told "may" in the push | the non-member push control |

## Not covered here

- Who may vote (member, lead, admin, non-member, anonymous; public and private Space; subspace) and the min/max rules: checked by hand over the API when #290 was investigated (240 combinations, all as designed); not automated — candidates for `server-api`.
- In the browser: polls with hidden results and option editing (both covered over the API, above), "add your own option", closing and reopening a poll, another person's vote on a one-answer poll, and another person's vote or a poll with several answers on the Space page card (US1-AS4 walks a one-answer poll there).
