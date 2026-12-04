/**
 * Convert L1 to L0 — basic properties, profile URLs (alkem-io/server#6020) and
 * license (alkem-io/server#6022)
 *
 * Scenarios:
 * - Basic properties preserved/updated: level, innovation flow states, visibility, about,
 *   account host, settings, subspaces, community roleSet members/leads/admins.
 * - Calendar events and community updates are preserved after conversion.
 * - Profile URLs (#6020): about URL points to the promoted L0 root; account host org URL is
 *   unchanged; innovationFlow URL points to the promoted L0 root.
 * - License (#6022): parent L0 seeded with Plus; promoted L0 has a Free license and does NOT
 *   inherit the parent's Plus license.
 * - Replaced license (alkem-io/server#6614 §C, fix #6637): the L1's own license and its
 *   authorization policy are deleted by the promotion; the fresh license resolves.
 * - Innovation flow states are carried over verbatim from the L1 (names, descriptions, order),
 *   not reset to the parent L0's platform-default phases (alkem-io/server#6418,
 *   alkem-io/client-web#9528).
 * - Collaboration preserved excluding profile URLs.
 * - Authorization: Space Admin / Space Member cannot execute the conversion.
 */

// PHOENIX GAP: spaces cannot be converted or moved — Phoenix's schema (phoenix/internal/adapter/graphql/schema/*.graphql)
// has no convertSpaceL1ToSpaceL0 / convertSpaceL2ToSpaceL1 / moveSpaceL1ToSpaceL0 / moveSpaceL1ToSpaceL2 /
// moveSpaceL2ToSpaceL1 mutation. The signed design FC-SPACE-MOVE-ANY-DEPTH (one moveSpace(id, parent, account,
// autoInvite, message) intent for every level) is not mounted yet. Every case keeps its title (the rule list,
// journey.md JRN-35..JRN-57) and is skipped; the legacy bodies are in git history (before the Phoenix port).

describe('Convert L1 to L0 - basic', () => {
  test.skip('space level is promoted to L0', () => {});
  test.skip('collaboration is preserved (excluding profile urls)', () => {});
  test.skip('innovation flow states are carried over verbatim from the L1', () => {});
  test.skip('visibility is preserved', () => {});
  test.skip('about fields are preserved after same-L0 conversion', () => {});
  test.skip('about profile url points to the promoted L0 root after promotion', () => {});
  test.skip('account host org url points to the host organization after promotion', () => {});
  test.skip('innovationFlow profile url points to the promoted L0 root after promotion', () => {});
  test.skip('account host is preserved', () => {});
  test.skip('settings are preserved', () => {});
  test.skip('subspaces are preserved (excluding profile urls)', () => {});
  test.skip('community roleSet members are preserved', () => {});
  test.skip('community roleSet leads are preserved', () => {});
  test.skip('community roleSet admins are preserved', () => {});
  test.skip('parent L0 carried a Plus license before conversion', () => {});
  test.skip('promoted L0 has a Free license and does not inherit the parent Plus license', () => {});
  test.skip('replaced subspace license and its policy are deleted (server#6614)', () => {});
  test.skip('calendar events are preserved after conversion', () => {});
  test.skip('community updates messages are preserved after conversion', () => {});
});
describe('Convert L1 to L0 - authorization', () => {
  test.skip('Space Admin cannot execute conversion', () => {});
  test.skip('Space Member cannot execute conversion', () => {});
});
