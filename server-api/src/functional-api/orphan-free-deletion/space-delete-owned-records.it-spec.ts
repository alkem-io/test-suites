/**
 * Orphan-free deletion - spaces (alkem-io/server#6614, fix alkem-io/server#6637)
 *
 * Plan: ./orphan-free-deletion-test-plan.md
 *
 * A Space carries TWO profiles. `Space.profile` is the Space actor's own
 * profile (ProfileType.SPACE); `Space.about.profile` (SPACE_ABOUT) is what the
 * UI shows. Only the actor profile and its storage bucket leaked before
 * #6637: `removeSpaceAbout` already deleted the about profile. Every oracle
 * here is therefore captured from `space.profile`; the about profile is only
 * a control. An oracle built on `about.profile` would be green on a server
 * without the fix and prove nothing.
 *
 * - SD-1: Space delete removes the actor profile, its storage bucket and their
 *   policies.
 * - SD-2: the same with a document in that bucket (the risk-bearing class,
 *   which now routes through file-service on the delete path). The delete must
 *   still succeed, and the document's policy and file must be gone.
 *
 * Not asserted here: community guidelines, innovation flow, innovation-flow
 * state, room / communication, template and template-default policies on the
 * Space path. They leaked until server#6678 and are now pinned by GA-4 in
 * `group-a-delete-owned-records.it-spec.ts`.
 */

// PHOENIX GAP (whole file; seen 2026-12-08 on develop 78226a9): a space cannot be deleted through Phoenix's API. Sent
// `mutation { deleteSpace(id: …) { deletedId } }` as the platform admin: HTTP 422, code VALIDATION — the field is not
// in the schema, and no archive / retire mutation exists either; only `deletePreflight(id)`, a read that lists what
// would block a delete. No body is written: there is no operation to call. When the delete lands, the API half of the
// oracle is `expectGone` on the space, its stages, posts and files (as GA-5 and GA-7 do for templates and packs).
describe('Orphan-free deletion - spaces (server#6614)', () => {
  test.skip('SD-1 - deleting a space deletes its actor profile and storage bucket', () => {});

  test.skip('SD-2 - deleting a space whose bucket holds a document succeeds and removes the document policy and file', () => {});
});
