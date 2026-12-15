/**
 * The account boundary of a Spaces-collection callout's manual (CUSTOM) selection (workspace#084, T201–T203; callout
 * knowledge CAL-64 "a custom selection can hold only … Spaces of the same account; anything else is refused and
 * nothing is saved", CAL-65 "a selected entry that no longer qualifies stays stored but is not shown", CAL-66 "a
 * custom selection can only hide, never reveal … tells the viewer that some Spaces are hidden, never which or how
 * many", CAL-67 "the list of the account's Spaces offered for selection is only for people who may edit the Space",
 * CAL-04 / SEC-084-01 "a member cannot create one or turn an own callout into one").
 *
 * WHY THIS LIVES HERE: the boundary is a join over the account of each selected space's top-level ancestor, and only a
 * run against a real database proves it (spec 084 Clarifications rev 5, COMP-01). This file is the feature's executed
 * security proof (SC-002).
 *
 * Phoenix (served since develop 78226a9):
 * - a SPACES callout is a `spaces` post; CUSTOM is `settings.selection.mode: 'custom'`;
 * - the selected spaces are the post's ordered `item` references, replaced as a whole by
 *   `setReferences(post, "item", ids)` under the post's UPDATE. They are never part of the settings and no field
 *   serves the stored ids to anybody: a reader gets the rendered collection `content.spaces` (the selected spaces of
 *   the host's account the reader may read, in the stored order) and `content.hasHiddenSpaces`;
 * - the picker (legacy `accountSpaces`) is `spaces(filter: { accountOf: <host space> })`;
 * - a top-level space changes account with `transfer(id, account)`; a subspace leaves with `moveSpace`.
 *
 * PRODUCT RULING P24 (confirmed 2026-12-14): a spaces-collection callout holds "only the direct subspaces of its
 * own space"; "any space" was not chosen. It stands for now: Product wants "any space" later, after UX work
 * (PRODUCT-ISSUES P24). The ruling's words ("direct subspaces") and the spec (084: any space of the same account,
 * case 4) differ; that was not settled in the second review and case 4 follows the spec.
 *
 * PHOENIX DEFECT against the ruling (seen 2026-12-08 on develop 78226a9, no row in phoenix specs/000-domain-model/
 * functional-changes.md): the boundary is enforced when the collection is READ, not when the selection is WRITTEN.
 * `setReferences` accepts a space of another account (and stores it: answer without error); the read then leaves it
 * out for every reader. Cases 1 and 2 hold the rule (refused, nothing saved) and are skipped; the case right after
 * them runs and proves what protects the boundary today.
 *
 * Every space, account and person is created here. The home account belongs to a throwaway user, so the picker
 * lists this file's spaces only.
 */
import {
  createPost,
  errorCode,
  execute,
  moveSpace,
  PhoenixErrorCode,
  PlatformRole,
  PostKind,
  readPost,
  TestUser,
  transfer,
  updatePost,
  updateSpaceSettings,
  type GraphqlActor,
} from '@alkemio/tests-lib';
import { plainUser, platformUser, type Person } from '../_support/platform-users';
import { newSpace, seat, type SpaceRef } from '../journey/conversion/move.support';
import { createdId, must } from './phoenix-posts.helpers';
import { createSpacesCollectionPost, readSpacesCollection, selectSpaces } from './spaces-collection/spaces-collection.request.params';

const ADMIN = TestUser.GLOBAL_ADMIN;

let home: Person; // owns the home account
let foreignOwner: Person; // owns another account
let resourceAdmin: Person;
let hostAdmin: Person; // admin of the host space
let member: Person; // member of the host space only
let host: SpaceRef; // home account, public
let hostL1: SpaceRef;
let hostL2: SpaceRef;
let otherL0: SpaceRef; // home account, restricted: the member cannot read it
let otherL1: SpaceRef;
let foreign: SpaceRef; // foreign account, public
let n = 0;

/** A published CUSTOM collection on the host with `selected` as its selection; its id. */
const newCustomCollection = async (selected: string[]) => {
  const created = await createSpacesCollectionPost(host.id, `account-scope-${++n}-${host.handle}`, { selection: { mode: 'custom' } });
  const id = createdId(created);
  if (!id) throw new Error(`create collection: ${JSON.stringify(created.error)}`);
  if (selected.length) must(await selectSpaces(id, selected), 'seed the selection');
  return id;
};

const PICKER = 'query AccountSpacesPicker($host: UUID!) { spaces(filter: { accountOf: $host }, first: 500) { edges { node { id } } } }';
const pickerAs = (actor: GraphqlActor) => execute<any, any>(PICKER as any, { host: host.id }, actor);

beforeAll(async () => {
  [home, foreignOwner] = await Promise.all([
    platformUser('scope-home', PlatformRole.FEATURE_BETA_TESTER),
    platformUser('scope-foreign', PlatformRole.FEATURE_BETA_TESTER),
  ]);
  resourceAdmin = await platformUser('scope-ra', PlatformRole.RESOURCE_ADMIN);
  [hostAdmin, member] = await Promise.all([plainUser('scope-admin'), plainUser('scope-member')]);
  host = await newSpace({ account: home.accountId }, 'PUBLIC');
  hostL1 = await newSpace({ parent: host.id });
  hostL2 = await newSpace({ parent: hostL1.id });
  otherL0 = await newSpace({ account: home.accountId }, 'RESTRICTED');
  otherL1 = await newSpace({ parent: otherL0.id });
  foreign = await newSpace({ account: foreignOwner.accountId }, 'PUBLIC');
  await seat(hostAdmin, [host], ['admin']);
  await seat(member, [host]);
}, 300_000);

describe('Spaces-collection CUSTOM selection — the account boundary', () => {
  // PHOENIX DEFECT against ruling P24 (file header): setReferences(post, "item", [foreign]) answers without error.
  // Issue: alkem-io/server-go#178 (filed 2026-12-14).
  test.skip('case 1 (AC4 / FR-003, create) — a foreign-account id is rejected and nothing is persisted', async () => {
    const id = await newCustomCollection([]);

    const refused = await selectSpaces(id, [foreign.id], hostAdmin.actor);

    expect(errorCode(refused)).toBe(PhoenixErrorCode.VALIDATION);
    expect((await readSpacesCollection(id))?.spaces).toEqual([]);
  });

  // PHOENIX DEFECT against ruling P24 (file header): setReferences(post, "item", [hostL1, foreign]) answers without error.
  // Issue: alkem-io/server-go#178 (filed 2026-12-14).
  test.skip('case 2 (AC4 / FR-003b, update) — a NEWLY ADDED foreign id is rejected and the stored list is unchanged', async () => {
    const id = await newCustomCollection([hostL1.id]);

    const refused = await selectSpaces(id, [foreign.id, hostL1.id], hostAdmin.actor);

    expect(errorCode(refused)).toBe(PhoenixErrorCode.VALIDATION);
    // Unchanged: still the one space, and it did not move behind the refused one.
    must(await selectSpaces(id, [hostL1.id, hostL2.id]), 'control: an in-account addition is accepted');
    expect((await readSpacesCollection(id))?.spaces).toEqual([hostL1.id, hostL2.id]);
  });

  // What holds the boundary today (SC-002), next to the two skipped cases: a foreign space that was written into the
  // selection is rendered to nobody — not even to the platform admin, who may read it — and is not reported hidden.
  test('a foreign-account space written into the selection is never rendered and never reported hidden', async () => {
    const id = await newCustomCollection([foreign.id, hostL1.id]);
    // Positive control: the foreign space is public, so "not rendered" is the boundary and not a missing read right.
    expect((await execute<any, any>('query ScopeForeign($id: UUID!) { node(id: $id) { id } }' as any, { id: foreign.id }, member.actor)).data?.node?.id).toBe(foreign.id);

    for (const reader of [ADMIN, hostAdmin.actor, member.actor, 'anonymous'] as GraphqlActor[]) {
      const read = await readSpacesCollection(id, reader);
      expect(read?.spaces).toEqual([hostL1.id]);
      expect(read?.hasHiddenSpaces).toBe(false);
    }
  });

  test('case 3 (AC7 / FR-003b) — an id that has LEFT the account is dropped silently, with no error', async () => {
    const leaving = await newSpace({ parent: host.id });
    const id = await newCustomCollection([leaving.id, hostL1.id]);
    expect((await readSpacesCollection(id))?.spaces).toEqual([leaving.id, hostL1.id]);

    // The subspace moves under a top-level space of the foreign account.
    must(await moveSpace(leaving.id, foreign.id, resourceAdmin.actor), 'move out of the account');

    const read = await readSpacesCollection(id, hostAdmin.actor);
    expect(read?.spaces).toEqual([hostL1.id]);
    expect(read?.hasHiddenSpaces).toBe(false);
  });

  test('case 4 (AC1 / FR-004a, FR-017) — a space under a DIFFERENT L0 of the same account and the host’s own L2 are accepted, persisted and rendered whole', async () => {
    const id = await newCustomCollection([]);

    const saved = await selectSpaces(id, [otherL1.id, hostL2.id, otherL0.id], hostAdmin.actor);

    expect(saved.error, JSON.stringify(saved.error)).toBeUndefined();
    // The platform admin reads all three: the whole selection, in the stored order.
    expect(await readSpacesCollection(id)).toMatchObject({ mode: 'custom', spaces: [otherL1.id, hostL2.id, otherL0.id], hasHiddenSpaces: false });
  });

  test('case 5 (AC2 / FR-010) — accountSpaces offers the account’s spaces at every level and never the foreign one', async () => {
    const res = await pickerAs(hostAdmin.actor);

    expect(res.error, JSON.stringify(res.error)).toBeUndefined();
    const offered: string[] = res.data.spaces.edges.map((e: { node: { id: string } }) => e.node.id);
    // The host admin is offered the spaces of the account they may read; otherL0 is restricted and not theirs.
    expect(offered).toEqual(expect.arrayContaining([host.id, hostL1.id, hostL2.id]));
    expect(offered).not.toContain(foreign.id);
    // The platform admin reads every space of the account: every level of both trees, and still not the foreign one.
    const all: string[] = (await pickerAs(ADMIN)).data.spaces.edges.map((e: { node: { id: string } }) => e.node.id);
    expect(all).toEqual(expect.arrayContaining([host.id, hostL1.id, hostL2.id, otherL0.id, otherL1.id]));
    expect(all).not.toContain(foreign.id);
  });

  test('case 6 (AC3 / FR-009) — accountSpaces is refused to an actor holding READ but not UPDATE on the host space', async () => {
    // The member reads the host space (control) …
    expect((await execute<any, any>('query ScopeHost($id: UUID!) { node(id: $id) { id } }' as any, { id: host.id }, member.actor)).data?.node?.id).toBe(host.id);
    // … and is refused the list; the host admin, who may edit the space, gets it (case 5).
    expect(errorCode(await pickerAs(member.actor))).toBe(PhoenixErrorCode.FORBIDDEN);
    expect(errorCode(await pickerAs('anonymous'))).toBe(PhoenixErrorCode.FORBIDDEN);
    expect((await pickerAs(hostAdmin.actor)).error).toBeUndefined();
  });

  test('case 7 (AC7 / US4, account transfer) — a space transferred out of the account drops out of the collection at read time, is not reported hidden, and is omitted on the next save', async () => {
    const leaving = await newSpace({ account: home.accountId }, 'PUBLIC');
    const id = await newCustomCollection([leaving.id, hostL1.id]);
    expect((await readSpacesCollection(id, member.actor))?.spaces).toEqual([leaving.id, hostL1.id]);

    must(await transfer(leaving.id, foreignOwner.accountId, ADMIN), 'transfer to the foreign account');

    for (const reader of [ADMIN, hostAdmin.actor, member.actor] as GraphqlActor[]) {
      const read = await readSpacesCollection(id, reader);
      expect(read?.spaces).toEqual([hostL1.id]);
      expect(read?.hasHiddenSpaces).toBe(false);
    }
    // The next save is the list the editor was shown (Phoenix serves no stored ids, so the departed one cannot come
    // back with it); the collection reads the same afterwards.
    must(await selectSpaces(id, [hostL1.id], hostAdmin.actor), 'next save');
    expect((await readSpacesCollection(id))?.spaces).toEqual([hostL1.id]);
  });

  // PHOENIX DEFECT (seen 2026-12-08 on develop 78226a9): where members may create callouts (`allow_callouts: true`), a
  // member's createPost of kind `spaces` is accepted (so is kind `contributors`; kind `form` is refused FORBIDDEN),
  // and the member then curates its selection with setReferences. CAL-04 / rights row W3: a Subspaces, Contributors
  // or Form callout is for admins only, "even where members may create callouts". With `allow_callouts: false` all
  // four kinds are refused FORBIDDEN, so the admin-only guard is missing, not the setting.
  // Issue: alkem-io/server-go#174 (filed 2026-12-14).
  test.skip('case 8 (SEC-084-01, update) — a member cannot turn their own callout into a SPACES collection; the stored framing is unchanged', async () => {
    must(await updateSpaceSettings(host.id, { allow_callouts: true }, ADMIN), 'members may create callouts');
    // Control: the member creates a callout of their own.
    const own = await createPost({ parent: host.id, displayName: `own-${host.handle}`, kind: PostKind.TEXT, publish: true }, member.actor);
    const ownId = createdId(own);
    expect(ownId, JSON.stringify(own.error)).toBeDefined();

    // Phoenix has no change of kind (updatePost takes none); the two ways left to a member are both refused.
    const asNew = await createSpacesCollectionPost(host.id, `member-spaces-${host.handle}`, { selection: { mode: 'custom' } }, member.actor);
    expect(errorCode(asNew)).toBe(PhoenixErrorCode.FORBIDDEN);
    const bySettings = await updatePost(ownId!, { settings: { selection: { mode: 'custom' }, card_variant: 'expanded' } }, member.actor);
    expect(errorCode(bySettings)).toBe(PhoenixErrorCode.VALIDATION);

    expect((await readPost(ownId!, ADMIN)).data?.post?.contentKind).toBe(PostKind.TEXT);
    expect(await readSpacesCollection(ownId!)).toBeNull();
  });

  test('case 9 (SEC-084-CW-01) — a viewer without UPDATE on the callout reads the mode but an empty selectedIds', async () => {
    // otherL0 and otherL1 are restricted: the member may not read them.
    const id = await newCustomCollection([otherL0.id, hostL1.id, otherL1.id]);
    // Control: the platform admin is given the whole selection.
    expect(await readSpacesCollection(id)).toMatchObject({ spaces: [otherL0.id, hostL1.id, otherL1.id], hasHiddenSpaces: false });

    for (const reader of [member.actor, 'anonymous'] as GraphqlActor[]) {
      const read = await readSpacesCollection(id, reader);
      // The mode is readable; the settings carry nothing but the mode and the card variant — no ids.
      expect(read?.mode).toBe('custom');
      expect(read?.settingKeys).toEqual(['card_variant', 'selection', 'selection.mode']);
      // Only what the reader may read is rendered; that something is hidden is told, never which or how many.
      expect(read?.spaces).toEqual([hostL1.id]);
      expect(read?.hasHiddenSpaces).toBe(true);
    }
    // And the member cannot change the selection (control of "without UPDATE").
    expect(['FORBIDDEN', 'NOT_FOUND']).toContain(errorCode(await selectSpaces(id, [hostL1.id], member.actor)));
  });
});
