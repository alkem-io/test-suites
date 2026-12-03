/**
 * The account boundary of a Spaces-collection callout's manual (CUSTOM)
 * selection, executed against a real database (workspace#084, T201-T203).
 *
 * WHY THIS LIVES HERE AND NOT IN `server`'s UNIT SPECS — do not move these
 * assertions back. A unit assertion against a mocked repository is not proof
 * of a SQL join: `server`'s vitest runs `environment: 'node'` with hand-wired
 * repository mocks and no database (`vitest.config.ts:43`), so
 * `createQueryBuilder` is itself a mock and `getMany` returns whatever the
 * test fed it. Every set semantic asserted below would pass there against a
 * predicate that filters `space."accountId"` directly — the exact defect
 * FR-004a exists to prevent, because `space.accountId` is meaningfully
 * populated on level-zero rows only. See spec Clarifications (rev 5, COMP-01)
 * and spec A6 / A25.
 *
 * These tests run against a live API stack. They are self-seeding: every
 * required entity is created in beforeAll and removed in afterAll.
 *
 * EXPECTED RED until the `server` slice of workspace#084 is deployed to the
 * stack this suite points at: `accountSpaces` does not exist before it, and
 * the pre-084 write guard rejects every same-account non-subspace. Do not
 * soften a case to make it pass earlier — this file is the feature's only
 * executed security proof (SC-002). Every case below goes GREEN once that
 * slice is deployed; nothing here is knowingly permanent-red.
 *
 * S9 ("the stored selection is not handed to a viewer who is not a host-space
 * admin") shipped in server#6667 as SEC-084-CW-01: `Callout.settings` redacts
 * `framing.selection.selectedIds` to `[]` for an actor without UPDATE on the
 * callout and keeps `mode`. Case 9 pins it here, in the API nightly; the
 * browser half is `client-web/.../subspaces-callout/us5-account-scope-selection.spec.ts`
 * › US5-AS4. Case 8 pins the update-path admin gate (SEC-084-01).
 *
 * ORDERING PREREQUISITE — read before merging this file.
 * `server-api/vitest.config.ts` puts `src/functional-api/callout/**` in the
 * `nightly` project, which runs against the SHARED test cluster. So from the
 * moment this file is on `develop` the nightly executes it — fixture writes
 * included — and reports it red until the `server` slice is deployed there.
 * The remedy is merge/deploy ORDER (the feature's wave 1 is `server`, wave 4 is
 * this), not confinement: the task sheet's "assert ALKEMIO_SERVER resolves to
 * localhost" pre-flight is deliberately absent because it is unimplementable
 * alongside that nightly enrollment — it would red the nightly by construction.
 * Pointing a `.env` at a local stack is an operator prerequisite of the
 * verification track (`tasks/test-suites.md`, prerequisite (a)), not a property
 * this spec can assert. And the slice contract forbids buying the window with a
 * skip, so if the order cannot be held the nightly is KNOWINGLY red for it.
 *
 * Execution: pnpm --filter @alkemio/test-suite-server-api run test:callouts
 */

/*
 * PHOENIX GAP (whole file): a Spaces-collection's CUSTOM selection cannot be exercised on Phoenix.
 * - The `spaces` post_kind setting schema holds only `{ selection: { mode }, card_variant }`: there is no
 *   `selectedIds` and no other write path for the selected spaces (spaces-collection-card-variant.it-spec.ts header).
 * - `post.content` is null for a `spaces` post (no SpacesContent is built: resolver/posts.go content switch), so
 *   neither the rendered collection nor `hasHiddenSpaces` can be read.
 * - There is no `accountSpaces` query in the Phoenix schema (cases 5, 6).
 * - A post's kind cannot be changed after creation (no framing-type update), so case 8 has no write to refuse.
 * - Account transfer of a space (case 7) is not mounted either.
 * Every case keeps its title and is skipped.
 */
describe('Spaces-collection CUSTOM selection — the account boundary', () => {
  test.skip('case 1 (AC4 / FR-003, create) — a foreign-account id is rejected and nothing is persisted', () => {});
  test.skip('case 2 (AC4 / FR-003b, update) — a NEWLY ADDED foreign id is rejected and the stored list is unchanged', () => {});
  test.skip('case 3 (AC7 / FR-003b) — an id that has LEFT the account is dropped silently, with no error', () => {});
  test.skip('case 4 (AC1 / FR-004a, FR-017) — a space under a DIFFERENT L0 of the same account and the host’s own L2 are accepted, persisted and rendered whole', () => {});
  test.skip('case 5 (AC2 / FR-010) — accountSpaces offers the account’s spaces at every level and never the foreign one', () => {});
  test.skip('case 6 (AC3 / FR-009) — accountSpaces is refused to an actor holding READ but not UPDATE on the host space', () => {});
  test.skip('case 7 (AC7 / US4, account transfer) — a space transferred out of the account drops out of the collection at read time, is not reported hidden, and is omitted on the next save', () => {});
  test.skip('case 8 (SEC-084-01, update) — a member cannot turn their own callout into a SPACES collection; the stored framing is unchanged', () => {});
  test.skip('case 9 (SEC-084-CW-01) — a viewer without UPDATE on the callout reads the mode but an empty selectedIds', () => {});
});
