/**
 * Transfer callout into a changed destination flow (alkem-io/client-web#9353)
 *
 * Scenario:
 * - The destination's first flow state is renamed so the flow no longer holds the callout's
 *   source state; after transfer the callout is visible and adopts the destination default state.
 */

/*
 * Phoenix: the legacy `transferCallout` is `movePost(id, { parent: <the other space> })`. It was a PHOENIX GAP on
 * 2026-12-08 (develop 78226a9: UNAVAILABLE for any destination outside the post's own container); re-checked on
 * 2026-12-14 on develop 3f4861a: a cross-space move is served (internal/app/post_write.go admitPostTransfer,
 * phoenix specs/000-domain-model/extensibility.md "Cross-space post transfer (L109)"). A flow state is a stage,
 * renamed with `upsertStage`.
 */
import { TestUser, TestUserManager, upsertStage } from '@alkemio/tests-lib';
import { newSpace } from '../../journey/conversion/move.support';
import { flowOf } from '../../templates/template-capture.support';
import { transferNewCallout, type Transfer } from './transfer.support';

// The destination's first flow state is renamed to this, so the destination flow no longer
// contains the callout's source state ("Home"), reproducing alkem-io/client-web#9353.
const RENAMED_FIRST_STATE = 'Reframed Start 9353';

let transfer: Transfer;

beforeAll(async () => {
  const account = (await TestUserManager.user(TestUser.GLOBAL_ADMIN)).accountId;
  const source = await newSpace({ account });
  const destination = await newSpace({ account });

  // Change the destination's innovation flow: rename its first (default) state so the flow
  // no longer contains "Home" — the state the transferred callout comes from.
  const first = (await flowOf(destination.id)).stages[0];
  const renamed = await upsertStage(destination.id, { id: first.id, name: RENAMED_FIRST_STATE }, TestUser.GLOBAL_ADMIN);
  expect(renamed.error, JSON.stringify(renamed.error)).toBeUndefined();

  // Create a callout on the source's default state and transfer it into the destination whose flow no longer has it.
  transfer = await transferNewCallout(source.id, destination.id, 'Callout transferred to changed flow');
});

// alkem-io/client-web#9353 — a callout transferred into a space whose innovation flow has been
// changed (so it no longer contains the callout's source state) must still land on a valid
// destination state and remain visible, instead of being orphaned in an unmatched state.
describe('Transfer callout into a changed destination flow', () => {
  test('the callout source state is not present in the changed destination flow (precondition)', () => {
    expect(transfer.destStates[0]).toEqual(RENAMED_FIRST_STATE);
    expect(transfer.sourceState).toBeTruthy();
    expect(transfer.destStates).not.toContain(transfer.sourceState);
  });

  test('the transferred callout is visible in the destination', () => {
    expect(transfer.result.error, JSON.stringify(transfer.result.error)).toBeUndefined();
    expect(transfer.inDestination.found).toBe(true);
    expect(transfer.inSource.found).toBe(false);
  });

  test('the transferred callout lands on a valid destination flow state', () => {
    expect(transfer.destStates).toContain(transfer.inDestination.state);
  });

  test('the transferred callout adopts the destination default flow state', () => {
    expect(transfer.inDestination.state).toEqual(RENAMED_FIRST_STATE);
  });
});
