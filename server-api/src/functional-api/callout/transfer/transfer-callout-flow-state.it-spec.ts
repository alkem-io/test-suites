/**
 * Transfer callout — destination flow state matching
 * (alkem-io/server#6021; verified against server#4970, client-web#9353)
 *
 * Scenarios:
 * - No-match L1 -> L0 (same tree): source state absent in destination -> adopts destination default; visible.
 * - Match L0 -> L0 (different spaces, shared flow): source state present -> keeps its state; visible.
 * - No-match cross-space L0 -> L1 subspace (different L0): adopts destination default; visible.
 * - Cross-space L1 -> L1 subspace (different L0, server#4970): matching state kept; visible.
 */

/*
 * Phoenix: the legacy `transferCallout` is `movePost(id, { parent: <the other space> })`. It was a PHOENIX GAP on
 * 2026-12-08 (develop 78226a9: UNAVAILABLE for any destination outside the post's own container); re-checked on
 * 2026-12-14 on develop 3f4861a: a cross-space move is served (internal/app/post_write.go admitPostTransfer,
 * phoenix specs/000-domain-model/extensibility.md "Cross-space post transfer (L109)").
 *
 * The flow state is the post's stage, compared by name as the legacy specs did. In the two "present in destination"
 * blocks the callout starts on the LAST state both flows share, not on the default one: on the default state
 * "keeps its matching state" and "adopts the destination default" are the same answer and the case could not tell
 * them apart.
 */
import { TestUser, TestUserManager } from '@alkemio/tests-lib';
import { newSpace, type SpaceRef } from '../../journey/conversion/move.support';
import { stateNamesOf, transferNewCallout, type Transfer } from './transfer.support';

// Tree A and tree B: a top-level space with one subspace each, on the default flows.
let spaceA: SpaceRef;
let subspaceA: SpaceRef;
let spaceB: SpaceRef;
let subspaceB: SpaceRef;

/** The last state name both spaces have: a matching state that is not the default of either. */
const lastSharedState = async (sourceId: string, destinationId: string) => {
  const dest = await stateNamesOf(destinationId);
  const shared = (await stateNamesOf(sourceId)).filter(name => dest.includes(name));
  const state = shared[shared.length - 1];
  if (!state || state === dest[0]) throw new Error(`no shared non-default state: destination has ${dest.join(', ')}, shared ${shared.join(', ')}`);
  return state;
};

beforeAll(async () => {
  const account = (await TestUserManager.user(TestUser.GLOBAL_ADMIN)).accountId;
  spaceA = await newSpace({ account });
  subspaceA = await newSpace({ parent: spaceA.id });
  spaceB = await newSpace({ account });
  subspaceB = await newSpace({ parent: spaceB.id });
});

// alkem-io/server#6021 — when a callout is transferred across spaces, it must adopt the
// destination's default flow state if its current state name does not exist in the
// destination, and keep its state name when the destination has a matching state.
// Verified against alkem-io/server#4970 and alkem-io/client-web#9353.
describe('Transfer callout - destination flow state matching', () => {
  describe('source state name absent in destination', () => {
    // Source = L1 subspace, destination = its L0 space: their default flows differ.
    let transfer: Transfer;

    beforeAll(async () => {
      transfer = await transferNewCallout(subspaceA.id, spaceA.id, 'Transfer no-match callout');
    });

    test('source state is not one of the destination states (precondition)', () => {
      expect(transfer.sourceState).toBeTruthy();
      expect(transfer.destStates).not.toContain(transfer.sourceState);
    });

    test('callout adopts the destination default flow state', () => {
      expect(transfer.result.error, JSON.stringify(transfer.result.error)).toBeUndefined();
      expect(transfer.inDestination.state).toEqual(transfer.destStates[0]);
    });

    test('transferred callout is visible in the destination', () => {
      expect(transfer.inDestination.found).toBe(true);
      expect(transfer.inSource.found).toBe(false);
    });
  });

  describe('source state name present in destination', () => {
    // Source and destination are both L0 spaces, so they share the same default flow states.
    let transfer: Transfer;

    beforeAll(async () => {
      transfer = await transferNewCallout(spaceA.id, spaceB.id, 'Transfer match callout', await lastSharedState(spaceA.id, spaceB.id));
    });

    test('source state is one of the destination states (precondition)', () => {
      expect(transfer.sourceState).toBeTruthy();
      expect(transfer.destStates).toContain(transfer.sourceState);
      expect(transfer.sourceState).not.toEqual(transfer.destStates[0]);
    });

    // FIXED PHOENIX DEFECT (seen 2026-12-14 on develop 3f4861a): a callout on the L0 state "Knowledge" was sent with
    // `movePost(id, { parent: <another L0 space with the same four states> })`; the move succeeded and the callout
    // came back on "Home", the destination's first state. The rule (server#6021; legacy
    // callout.transfer.service.ts re-binds the flow state by name against the target, else the default) keeps the
    // matching state. Phoenix takes the first stage whenever the request names none (internal/app/post_write.go
    // postMovePlacement -> postStageChoice(choices, nil)); no FC row signs the difference.
    // Filed as alkem-io/server-go#238. Fixed by alkem-io/server-go#277 (release 88); seen passing 2026-12-16 on develop efbd39c.
    test('callout keeps its matching flow state', () => {
      expect(transfer.result.error, JSON.stringify(transfer.result.error)).toBeUndefined();
      expect(transfer.inDestination.state).toEqual(transfer.sourceState);
    });

    test('transferred callout is visible in the destination', () => {
      expect(transfer.inDestination.found).toBe(true);
      expect(transfer.inSource.found).toBe(false);
    });
  });

  describe('source state name absent in destination (L0 space -> another L0 space L1 subspace)', () => {
    // Source = L0 space, destination = the L1 subspace of a *different* L0 space: a genuine
    // cross-space transfer, and their default flows differ so the L0 callout's state does
    // not exist in the destination subspace.
    let transfer: Transfer;

    beforeAll(async () => {
      transfer = await transferNewCallout(spaceA.id, subspaceB.id, 'Transfer L0 to L1 callout');
    });

    test('source state is not one of the destination states (precondition)', () => {
      expect(transfer.sourceState).toBeTruthy();
      expect(transfer.destStates).not.toContain(transfer.sourceState);
    });

    test('transferred callout is visible in the destination', () => {
      expect(transfer.inDestination.found).toBe(true);
      expect(transfer.inSource.found).toBe(false);
    });

    test('callout adopts the destination default flow state', () => {
      expect(transfer.result.error, JSON.stringify(transfer.result.error)).toBeUndefined();
      expect(transfer.inDestination.state).toEqual(transfer.destStates[0]);
    });
  });

  // alkem-io/server#4970 — transferring a callout from the L1 subspace of one L0 to the L1
  // subspace of a *different* L0 must leave it visible on the destination subspace. Both
  // subspaces share the default L1 flow, so the source state matches and must be kept.
  describe('cross-space transfer between two L1 subspaces (server#4970)', () => {
    let transfer: Transfer;

    beforeAll(async () => {
      transfer = await transferNewCallout(
        subspaceA.id,
        subspaceB.id,
        'Transfer L1 subspace to L1 subspace',
        await lastSharedState(subspaceA.id, subspaceB.id)
      );
    });

    test('source state is one of the destination states (precondition)', () => {
      expect(transfer.sourceState).toBeTruthy();
      expect(transfer.destStates).toContain(transfer.sourceState);
      expect(transfer.sourceState).not.toEqual(transfer.destStates[0]);
    });

    test('transferred callout is visible in the destination subspace', () => {
      expect(transfer.inDestination.found).toBe(true);
      expect(transfer.inSource.found).toBe(false);
    });

    // FIXED PHOENIX DEFECT (seen 2026-12-14 on develop 3f4861a): a callout on the L1 state "Evaluate" was sent with
    // `movePost(id, { parent: <the L1 subspace of another L0, same five states> })`; the move succeeded and the
    // callout came back on "Explore", the destination's first state. The rule (server#6021, server#4970) keeps the
    // matching state — see the L0 -> L0 case above for the server code; no FC row signs the difference.
    // Filed as alkem-io/server-go#238. Fixed by alkem-io/server-go#277 (release 88); seen passing 2026-12-16 on develop efbd39c.
    test('callout keeps its matching flow state', () => {
      expect(transfer.result.error, JSON.stringify(transfer.result.error)).toBeUndefined();
      expect(transfer.inDestination.state).toEqual(transfer.sourceState);
    });
  });
});
