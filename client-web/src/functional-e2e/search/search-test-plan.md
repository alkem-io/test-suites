# Test plan — global search and the Space sidebar search (W2 journey 8)

> **Status:** Draft (built, green locally) · **Depth:** standard (read-only surfaces; the risk is the rebuild returning the wrong set, or leaking across Spaces) · **Source:** `docs/qa/server-rebuild/plan.md` § W2 row 8; client-net audit rows B4 / M1 and § 4 item 24; issue [test-suites#719](https://github.com/alkem-io/test-suites/issues/719)

There is no diff. The basis is the plan, the audit, and product source read at client-web `origin/develop` @ `25ded1467` and server `origin/develop` @ `e120d25a1`. Before this suite **no Playwright spec typed a query** into either search surface: `sidebar-widgets/us1` and `space-settings-write/us3` assert the sidebar's `Search posts` box exists, and `explore-platform/explore-spaces-search-count` (#700) drives the `/spaces` explorer's own search box, which is a different surface. The sidebar widget has a deferred plan (`sidebar-search/sidebar-search-test-plan.md`, TC-01…TC-10, none built) and one manual ACC run.

The journey's oracle (plan row 8): **this run's own run-unique names are found, another run's are not**, with a positive control that makes each absence meaningful.

## How to run

```bash
cd client-web && PW_BROWSER=chromium UI_HEADLESS=true pnpm run test:local-stack --project="Local stack — search"
cd client-web && pnpm exec playwright test --config=config/playwright.config.local-stack.ts src/functional-e2e/search/
```

- **Needs a search backend:** Elasticsearch with the `alkemio-data-*` index templates (`reporting-orchestration/elastic/elk/.scripts/search/`), wired to the server (`ELASTICSEARCH_URL`). Every case is tagged `@local-stack`: the shared test cluster does not run a search backend, so the nightly project `Search` (tier `extended`) excludes all five until it does.
- `beforeAll` rebuilds the index (`ingestSearchFromScratch`), waits for **that ingest task** to finish (lib `readTask`: `COMPLETED`, or the hook fails with the task's errors), then expects the search API, as the viewer, to return **exactly** this run's fixtures. The new indices go live only at the end of the ingest (the aliases swap), which takes minutes on a large database: about 4.5 minutes on the local develop copy. The task wait is bounded by **`SEARCH_INGEST_TIMEOUT_MS`** (default 360 000 ms, lib `searchIngestTimeoutMs()`); a timeout reads "the search ingest did not finish within N ms". `beforeAll`'s own timeout is 150 s plus two ingests.
- **One retry, for a known server defect** (alkem-io/server#6382): two overlapping from-scratch ingests race, and an earlier one that finishes after ours swaps in an index read before our fixtures existed. On a shared backend another user's ingest can do that (it happened once while this file was built: this run's posts were indexed, the other Space was not). If the completed ingest's index lacks the fixtures, the hook ingests once more; a second miss fails the hook.
- The ingest builds new indices and swaps the aliases at the end, so other users of the stack keep searching during it, but each run swaps the index for everyone on that backend. Run the file alone, one worker. Two files that ingest at the same time can still swap in an index built before the other file's fixtures existed; that is why the journey is one file, and why it should not run beside `explore-spaces-search-count` with more than one worker.
- No `KRATOS_ADMIN_URL` needed: nothing joins a Space. The viewer is the harness persona `non.space`, read-only.

## Risk

| # | Risk (in user terms) | Likelihood | Impact | Level | Drives |
|---|---|---|---|---|---|
| R1 | Search finds nothing, or misses a Space, Subspace or post that exists and the user may see (index projection, mapping, or result hydration broken on the rebuild) | Medium (rebuild) | High | **High** | GS-1, GS-2, SB-1 |
| R2 | Search returns things that do not match the query (another run's data, a post without the word) | Medium | Medium | Medium | GS-1, GS-2 |
| R3 | A Space-scoped search returns another Space's content (`searchInSpaceFilter`) | Low-Med | High | **Medium-High** | GS-3, SB-1, SB-2 |
| R4 | The sidebar search ignores the tab: it lists another tab's posts (`searchInFlowStateFilter`) | Medium | Medium | Medium | SB-1, SB-2 |
| R5 | The sidebar's count disagrees with what is listed | Low | Low | Low | SB-1, SB-2 |
| R6 | Clearing the sidebar search leaves the tab filtered | Low | Medium | Low | SB-1 |

Elevated-risk triggers: [x] authorization/visibility (scope filters) · [x] cross-repo contract (client ↔ server ↔ Elasticsearch projection, rebuilt) · [ ] migration · [ ] breaking contract · [x] infra/config (a search backend the test cluster lacks) · [ ] data-destructive · [ ] performance-sensitive.

## Existing coverage before this work

Searched test-suites `origin/develop` @ `ef405cc0` plus #700 rebased on it, for `search(`, `searchInFlowStateFilter`, `FlowStateSearch`, `Platform Search`, `Search posts`, `searchbox`. Every hit was opened.

| Area | State | Evidence |
|---|---|---|
| Global search, API | **Strong.** Categories, filters, the 10-term limit, `searchInSpaceFilter`, archived Spaces, the public/private Space and Subspace visibility matrices | `server-api/…/search/search.it-spec.ts` |
| Spaces total and paging, API + `/spaces` explorer | **Full** for its story | `server-api/…/search/search-spaces-total.it-spec.ts`, `explore-platform/explore-spaces-search-count.spec.ts` (#700) |
| Global search overlay, UI | **None** | — |
| Sidebar search widget, UI | Presence only (no query typed) | `sidebar-widgets/us1-default-rendering`, `space-settings-write/us3` |
| Flow-state scoped search, API | **None** (`searchInFlowStateFilter` had no caller outside generated code) | — |

Reuse: the visibility matrices, the term limit and the Spaces count are not repeated here. 0 existing tests are invalidated.

## Personas and data

`non.space` (member of neither Space) is the viewer of every case and the actor of every lib read-back, so the API and the browser answer the same user. The file seeds two PUBLIC L0 Spaces through `TestScenarioFactory`:

- **mine** — named after `word` = `jeight<uid>`, with one PUBLIC L1. Its first tab holds `J8 <postWord> first` and `J8 control <uid>`; its last tab holds `J8 <postWord> last`.
- **other** — named after `otherWord`, drawn from the same generator: exactly what another run of this file leaves behind. Its first tab holds `J8 <postWord> elsewhere`: the same post word in another Space.

Teardown is `teardownScenario` for both Spaces in the file-level `afterAll`, which also runs after a failed `beforeAll`.

## Scenario → test mapping

Techniques: **EP** equivalence partitions (own / other run; in / out of scope; this tab / other tab) · **DT** scope × location · **UC** use-case walk.

| ID | Scenario | Technique | Oracle | Automated by | Layer |
|---|---|---|---|---|---|
| GS-1 | From `/home`, Search → type this run's word → Enter | EP, UC | No scope chip. The Spaces section lists exactly `l0-<word>-…` and `l1-<word>` (sorted names equal); `otherWord` appears nowhere in the results. Positive control: removing the chip and searching `otherWord` lists exactly the other Space, and `word` appears nowhere | `us1-global-and-sidebar-search.spec.ts` › GS-1 | UI (+ lib in the precondition) |
| GS-2 | From `/home`, search the post word | EP | The Posts section has exactly 3 cards: first, last and elsewhere; the control post (same Space and tab, no word) is absent | › GS-2 | UI |
| GS-3 | Inside my Space, open Search: scope chip "Currently searching: <my Space>"; search the post word, then widen to Entire platform | DT, EP | Scoped: 2 cards (first, last), elsewhere absent. Widened: 3 cards, elsewhere present — the positive control that the scoped absence came from the scope, not the index | › GS-3 | UI |
| SB-1 | My Space, first tab: type the post word into the sidebar's Search posts | EP | Lib (`searchCallouts` with the Space and tab) returns exactly `first`. The summary reads `1 item related to "<postWord>"`; `first` is shown; `last`, `control` and `elsewhere` have no item on the page. Positive controls: before searching, `first` and `control` are in the feed. Clear filters: the summary goes and `control` is back | › SB-1 | UI + lib |
| SB-2 | My Space, last tab: same search | EP | Lib returns exactly `last`. Summary `1 item …`; `last` shown; `first` and `elsewhere` absent | › SB-2 | UI + lib |
| — | Visibility matrices, term limit, archived Spaces, Space-scoped API search | — | — | `server-api/…/search/search.it-spec.ts` | covered (API) |
| — | Spaces total, paging, `/spaces` explorer count | — | — | #700 specs | covered |

The run-unique oracle: `word` and `otherWord` come from `UniqueIDGenerator`, so a search for this run's word that returned any other Space would show a name this run did not create, and the whole-pane `getByText(otherWord)` count catches the other run in any section (Spaces, Organisations, Posts).

### Regression guards

- **GS-1:** the projection drops Subspaces, or hydrates the wrong Space for a hit; or a query matches by prefix / fuzz across run ids.
- **GS-2:** posts are not projected, or framing titles are not searchable.
- **GS-3 / SB-1 / SB-2:** `searchInSpaceFilter` or `searchInFlowStateFilter` ignored on the rebuild — the other Space's post, or the other tab's, would appear.
- **SB-1 clear:** the cleared filter is kept and the tab stays filtered.

## Not covered — known gaps

| Scenario | Why not automated | Where it belongs |
|---|---|---|
| Tag-chip search, the 10-term request shape, burst debounce, `{{matches}}` literal, `N+` convergence | Planned as TC-04, TC-07…TC-09 in the sidebar-search plan; out of J8's oracle | `sidebar-search-test-plan.md` |
| A private Space's content hidden from a non-member in search | Covered at API level by the visibility matrices | `search.it-spec.ts` |
| Users and Organisations categories | Shared personas are not run-unique, so the "found / not found" oracle cannot be built on them without creating users | built: SF-1 (`us2-category-filters.spec.ts`, throwaway users and organisations under a run-unique word) — section "US2 — category filters" below |
| Search on the shared test cluster | No Elasticsearch there | ruling S-1 |
| Whiteboard text not searchable | Known product defect server#6457 (SV-15) | sidebar-search manual run |

## Open rulings for the lead

| # | Question | Provisional default |
|---|---|---|
| S-1 | #719 asks for two green runs on test-alkem.io, but the test cluster runs no Elasticsearch (this plan, `sidebar-search` and #700 all say so). Add a search backend to the test cluster, or accept local-stack-only for J8? | local-stack only (`@local-stack`); the nightly project lists the file and runs nothing |
| S-2 | Is a full index rebuild per run acceptable on the shared validation environment the rebuild will use (W3)? | yes on the local stack; revisit for W3 (an incremental ingest or a test-only reindex would be cheaper) |

## Build notes (2026-11-12)

Built uncommitted on `qa/w2-journey-8` (= #700 rebased on `develop`). New lib function `searchCallouts` (folded callout search with optional Space and tab scope), exported from the barrel and listed in the lib contract with `ingestSearchFromScratch` and `searchSpacesAndSubspaces`.

**Search backend.** The local develop server is wired to the sandbox Elasticsearch (its own `alkemio-data-<user>-` index pattern). A from-scratch ingest of the local copy takes about 4.5 minutes (≈435 Spaces, 1 400 Subspaces, 12 000 callouts). The first build polled for 150 s and so always timed out before the alias swap; the wait is now on the ingest task, bounded by `SEARCH_INGEST_TIMEOUT_MS`. #700's `explore-spaces-search-count` and `search-spaces-total.it-spec.ts` had the same 120 s poll and now use `searchIngestTimeoutMs()` too.

**Locators.** Written from client-web source, then checked on the first live run: all matched (dialog "Platform Search", regions "Search results" / "Spaces results" / "Posts results", the "Search input" box and the "Active search terms" chips, the scope button "Change search scope. Currently searching: …", the sidebar's "Search posts" searchbox, its `status` summary and "Clear filters"). No locator changes were needed.

**Local runs** (chromium, headless, one worker, the file alone): two consecutive runs on 2026-11-12, **5/5 passed** each (5.1 min, almost all of it the ingest), no retry needed; teardown removed both Space trees each time and no Space or organisation named `jeight*` was left (anonymous `spaces` / `organizations` read). An earlier run with the task wait in place was also 5/5 (5.3 min).

**Red-proof** (one sabotage per case, run once, then restored byte-identical; a failed case restarts the worker, so each re-seeded and re-ingested):

| Case | Sabotage | Failed at |
|---|---|---|
| GS-1 | searches the other run's word where this run's is expected (a server returning another run's Space) | the Spaces names poll: expected `[l0-<word>-…, l1-<word>]`, received `[l0-<otherWord>-…]` |
| GS-2 | adds a second term the control post carries (a post without the word returned) | `cards` `toHaveCount(3)`: received 4 |
| GS-3 | widens the scope to Entire platform before searching (the Space scope ignored) | `cards` `toHaveCount(2)`: received 3 |
| SB-1 | asserts the hit's own item absent (proves the by-id absence check sees rendered search results) | `postItem(first)` `toHaveCount(0)`: received 1 |
| SB-2 | read-back without the tab filter (`searchInFlowStateFilter` dropped) | `postIdsFoundFor` `toEqual([last])`: received `[first, last]` |

**Product observations.** No product defect found. The first red-proof run hit the overlapping-ingest race (server#6382) on the shared backend, which is why the retry exists; a later run hit one transient 502 while the server restarted, which the task wait now retries.

## US2 — category filters (workspace#147, client-web#10871)

> **Status:** Built; run live (section "Runs" below) · **Runs in:** the local-stack runner only, by hand; the nightly runs none of it (ruling S-1) · **Depth:** standard (read-only surface; the risk is a long section blocking another category, and counts that are not totals) · **Source:** agents-hq `specs/147-search-category-filters/` (spec US1–US3, FR-012, SC-001/002/004; operator decisions D1–D8), issue [client-web#10871](https://github.com/alkem-io/client-web/issues/10871) · **Spec:** `us2-category-filters.spec.ts`

The overlay's category sidebar becomes filters: an All entry first (the sum of the counts, selected on open), a category shows only its section, the selected filter (`aria-pressed`) and the section in view (`aria-current`, desktop only) are two markers, a section loads automatically up to three more pages and then offers Load more, and Users and Organisations are counted from their own typed totals.

```bash
cd client-web && PW_BROWSER=chromium UI_HEADLESS=true PW_WORKERS=1 pnpm exec playwright test \
  --config=config/playwright.config.local-stack.ts --project='Local stack — search' \
  src/functional-e2e/search/us2-category-filters.spec.ts
```

- **Needs a search backend** wired to server-go. On server-go's `deploy/local` stack both parts are needed: `ELASTICSEARCH_URL=http://elasticsearch:9200` in the environment of `core`, and `--profile search` on `docker compose up`. Without it the first search of `beforeAll` fails with that instruction, before anything is seeded.
- **Not in the nightly.** Every case is `@local-stack`. The nightly project `Search` lists the file and runs nothing, and no workflow runs `test:local-stack`: these cases protect a release only when someone runs them. A search index on the test cluster is an ops decision (S-1).
- **No ingest.** server-go indexes asynchronously and no lib search read exists for it, so `beforeAll` waits through the UI on signals the develop client of the time showed too (so a red-proof run reached every case): the Posts entry reads 24 and at least one Users or Organisations card carries the run word, submitting the search again each attempt. Contributor indexing can lag that signal, so every case that counts searches again until every sidebar entry reads its total (`settleTotals`): no case depends on an earlier one. An attempt reads the answer once it is in and searches again when it is not the expected one, because an answer on screen does not change.
- **Default mode, one worker** (`e2e-conventions.md` §2): the cases share one `beforeAll` fixture per worker; a failed case restarts the worker, which seeds again under a new run word, so every later case still reaches its own assertion.

### Risk

| # | Risk (in user terms) | Likelihood | Impact | Level | Drives |
|---|---|---|---|---|---|
| R-a | A long section blocks reaching another category: selecting Users keeps loading posts and pushes Users away (#10871) | High (reproduced on develop) | High | **High** | SF-2 |
| R-b | Users and Organisations show the hits loaded so far, not their totals: Organisations reads 0 and is disabled while it has results | High (reproduced on develop) | Medium | **Medium-High** | SF-1 |
| R-c | The filter or a marker is wrong: All missing or not first, the selected entry not pressed, the in-view marker stuck or on the wrong entry | Medium | Medium | Medium | SF-1, SF-3, SF-5 |
| R-d | Automatic loading is unbounded: a long section keeps loading on scroll and never offers Load more | Medium | Medium | Medium | SF-4, SF-2 (the three pages of the All view) |

Elevated-risk triggers: [ ] authorization/visibility · [x] cross-repo contract (the client reads server-go's typed contributor totals) · [ ] migration · [ ] breaking contract · [x] infra/config (a search backend the test cluster lacks) · [ ] data-destructive · [x] performance-sensitive (request volume).

### Personas and data

The viewer is the global admin, read-only (the oracle is counts and filtering, not visibility, which `server-api` covers); the overlay is opened from `/home`, unscoped, except in SF-6. Per worker, `beforeAll` seeds under the run word `word = jfilt<uid>` (one token):

- 5 throwaway users `<word> User NN` (`registerTestUser`);
- 6 organisations `SF <word> organisation NN` (`createTestOrganization`, as the global admin);
- one PUBLIC Space (`TestScenarioFactory`) whose names do **not** carry the word, with 24 published posts `SF <word> post NN` in its first tab.

Users and organisations are seeded first, the posts last. Every count oracle counts only what this run seeded with `word`; parked actors of earlier runs keep their data and carry other words. `afterAll` (also after a failed `beforeAll`; every step is attempted) removes every seeded organisation (`parkActor` SCRUB, the only mode server-go v1.5.0 accepts for one) and parks every user (KEPT, which also removes the sign-in identity and sessions), then fails the hook if any step failed; the Space and its 24 posts stay, because client-web runs leave Space deletion off (`TestScenarioFactory.deleteSpacesOnCleanUp`, see `teardownScenario`), and the run word keeps them out of later runs' counts. The page's `SearchOverlay` requests are recorded (`variables.input`) for SF-2.

### Scenario → test mapping

Techniques: **EP** equivalence partitions (selected / not selected; category with / without results) · **ST** state transition (All → category → All; top → mid → bottom → top) · **UC** use-case walk.

| ID | Scenario (spec) | Technique | Oracle | Automated by |
|---|---|---|---|---|
| SF-1 | US1-AS1, SC-002 | EP | The `Result categories` navigation lists All, Spaces, Posts, Responses, Users, Organisations in that order; only All is `aria-pressed`. With **Posts selected** (no user or organisation on screen, so only their first 4 are loaded) the counts read All 35, Spaces 0, Posts 24, Responses 0, Users 5, Organisations 6; Spaces and Responses disabled, Users and Organisations enabled | › SF-1 |
| SF-2 | US1-AS2..AS4, SC-001 (#10871) | ST, UC | Users selected: only the `Users results` region, also after a new search. All: Posts loads its three pages by itself, seen by the request recorder (the positive control). From that bound, four Users selections, the first included: only `Users results`, with exactly the 5 seeded users. All scrolled to its end, then Posts (16 cards, overflows the pane): only that region, `scrollTop` 0. Posts scrolled to its end, then All: the regions Posts, Users, Organisations in that order, `scrollTop` 0. Organisations: only its region. After one more search round trip: zero requests with a `COLLABORATION_TOOLS` / `FRAMINGS` cursor since the first of the four selections | › SF-2 |
| SF-3 | US2-AS1..AS3 | ST, BVA | At the top All carries `aria-pressed` and `aria-current`. With the auto-load bound reached (Posts 16, Users 5, Organisations 6), in view is: Posts with its top 200px above the pane's; Users with its top 100px below the pane's; Posts again with it 140px below (the line is 120px, FR-004); Organisations at the bottom (the last, short section); All back at the top. All stays the only pressed entry. Posts selected: Posts carries both | › SF-3 |
| SF-4 | US3-AS1, US3-AS2 | ST | Posts selected, pane scrolled to its end repeatedly: a `Load more` button appears with exactly 16 cards; click → 20, the first 16 unchanged; click → exactly the 24 seeded posts, each once, and no button | › SF-4 |
| SF-5 | US1-AS6 (D8) | EP | Fresh context at 390x844: the first pill is All, the only pressed one, with the same counts; Organisations → only its region, that pill pressed; All → the three regions back, All pressed. No pill carries `aria-current`, with All or a category selected | › SF-5 |
| SF-6 | US1-AS7 as amended by R-1 (server-go#310) | EP | Overlay opened inside the seeded Space (scope chip: that Space): All 24, Posts 24 (a total, not the at most 16 loaded), Users 0 and Organisations 0 and disabled. SF-1 finds the same word's 5 users and 6 organisations on the entire platform, so the zeros come from the scope | › SF-6 |

### Regression guards

- **SF-1:** All missing, not first or not selected; Users / Organisations counted from loaded hits (Organisations 0 and disabled); All not the sum.
- **SF-2:** the #10871 defect — a further page of Posts asked while another category is selected, by the first selection or a repeated one; a filter that scrolls instead of filtering; a filter, or All, not opened at the top; the sections in another order.
- **SF-3:** the in-view marker driven by the selection, stuck on or skipping a section, switching at another line, or never reaching a last section shorter than the pane; All losing its highlight while scrolling.
- **SF-4:** automatic loading without a bound, or a bound with no way to continue; a page that repeats posts or replaces the loaded ones.
- **SF-5:** the pills not filtering, All not first, or the pills marking the section in view on a small screen.
- **SF-6:** scoped counts that are the number of results loaded (they were until server-go#310), or a search that ignores the scope.

### Red-proof (2026-12-16, against client-web `develop` before the feature)

Expected: every case passes the shared readiness wait and fails at its own first feature assertion. A case that fails in `beforeAll` invalidates the red-proof.

| Case | Expected failure on develop | Observed |
|---|---|---|
| SF-1 | the first navigation entry is not All | failed at `categoryNav(dialog).getByRole('button')` `toHaveText([...])`: 5 entries received, no All |
| SF-2 | after selecting Users, regions other than `Users results` are still shown (or Users is disabled — the count defect) | failed at `shownSections(dialog)` `toHaveCount(1)`: received 3 |
| SF-3 | All has no `aria-pressed` | failed at `entry(dialog, 'All')` `toHaveAttribute('aria-pressed', 'true')`: element not found |
| SF-4 | no `Load more` button appears | failed at `loadMore(dialog)` `toBeVisible()`: element not found |
| SF-5 | the first pill is not All | failed at `pills.first()` `toHaveText(/^All\s*\d+$/)`: received `Spaces0` |

The table is the record of that run: SF-1 to SF-5 were strengthened on 2026-12-22, after the feature had merged, and that client was not built again.

Measured bucket split of the 24 posts (expected all in one server bucket): not measured directly. SF-4 reaches exactly 16 cards and then `Load more`, which only holds when the posts page as one bucket; on the verification seed of the first run the server answered the text posts as `COLLABORATION_TOOLS`.

### Runs

Run of 2026-12-16 on an isolated local stack: client-web `develop` 5 failed, each at its own assertion after the shared readiness wait; client-web `feat/147-search-category-filters` (420f194db) 5 passed, twice.

Runs of 2026-12-22 on the local stack with real Elasticsearch, client-web `develop` @ `35036c43b` (the filters merged) and server-go `develop` @ `297479a`: SF-1 to SF-6 passed twice in a row (27.7 s and 29.1 s), and SF-3 passed 8 times out of 8. Each assertion added or changed that day was seen to fail once, on a fault edited into the served client code, into the search answer, or into a copy of the test. These are runs by hand; none of the cases has run in the nightly.

### Not covered end to end

| Scenario | Covered by instead |
|---|---|
| US1-AS5 (D7): the filter kept across a scope change and a type filter; All again after close and reopen (SF-2 covers it across a new search) | client-web T010 `'the selected filter survives a new search, a scope change and a type filter, and is All again after close and reopen'`; US1 verification walk AS5 |
| US1-AS7: a scoped search with users and organisations who are members of the Space (SF-6 covers posts, and the zeros of non-members) | client-web T002; server-go `cmd/core/search_buckets_test.go` |
| US1-AS8: a selected category without results after a new search | client-web `'says so when the selected category has no results, and keeps the filter'` |
| US2-AS3 with the category scrolled (SF-3 reads both markers at the top of the pane) | client-web unit tests; US2 verification walk AS3 |
| US2-AS4 beyond the `aria-pressed` / `aria-current` attributes SF-3 asserts (the font weight: not colour alone) | client-web T010 `font-semibold` assertions; US2 verification walk AS4 |
| US3-AS3 / SC-003 for the Users and Organisations sections (too few seeded to reach the bound; SF-2 counts the three Posts pages of the All view), and no fourth automatic load on a further scroll | client-web T010 / T011; US3 verification walks AS1 and AS3 |
| US3-AS4: when the bound restarts | client-web T011; US3 verification walk AS4 |
| US3-AS5: a failed page | client-web T002 `'a failed users page is reported once and not asked again'`, the existing content-bucket failed-page test; US3 verification walk AS5 |
| US3-AS6: keyboard focus after Load more loads the last page | client-web `'keeps keyboard focus in the section when Load more loads the last page'`, `'does not take focus when the last page arrives after the user moved on'` |
| US3-AS7: the Load more button busy while its page loads | client-web `'Load more is busy while its page loads, and takes focus back when the page is in'`, `'a section is loading more only while its own page is on its way'` |
| The Responses and Spaces type filters (same code path as Posts) | client-web unit tests |
| Whether a parked actor still matches search | unknown; the cases search a run-unique term, so earlier runs' parked actors cannot count |
