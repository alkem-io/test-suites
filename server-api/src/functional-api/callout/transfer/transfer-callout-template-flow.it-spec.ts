/**
 * Transfer callout into a template-changed destination flow
 * (alkem-io/server#4970, alkem-io/client-web#9353)
 *
 * Scenario: the destination flow is replaced via an applied space template (all states differ
 * from the source), then a callout is transferred into it.
 * - Destination flow replaced with the custom template states (precondition).
 * - Source state absent in the changed destination flow (precondition).
 * - Transferred callout is present in the destination callouts set.
 * - Transferred callout lands on a valid destination state.
 * - Transferred callout adopts the destination default state.
 */

/*
 * Phoenix: the legacy `transferCallout` is `movePost(id, { parent: <the other space> })`. It was a PHOENIX GAP on
 * 2026-12-08 (develop 78226a9: UNAVAILABLE for any destination outside the post's own container); re-checked on
 * 2026-12-14 on develop 3f4861a: a cross-space move is served (internal/app/post_write.go admitPostTransfer,
 * phoenix specs/000-domain-model/extensibility.md "Cross-space post transfer (L109)"). The legacy
 * `createTemplateFromSpace` is `createTemplate(scope, kind: SPACE, source)` and
 * `updateCollaborationFromSpaceTemplate` is `applyTemplate(target, template, 'flow')`.
 *
 * The last two cases were skipped on the old platform as a known bug (the callout stayed on a state the replaced
 * flow no longer had). Phoenix places the callout on a stage of the destination's current flow, so they run here.
 */
import { applyTemplate, TestUser, TestUserManager, upsertStage } from '@alkemio/tests-lib';
import { newSpace } from '../../journey/conversion/move.support';
import { captureTemplate, flowOf } from '../../templates/template-capture.support';
import { stateNamesOf, transferNewCallout, type Transfer } from './transfer.support';

const ADMIN = TestUser.GLOBAL_ADMIN;

// All-custom state names, different from both the L0 default (Home, ...) and the L1 default
// (Explore, ...), so the transferred callout's source state has no match in the destination.
const CUSTOM_STATES = ['Custom Stage One', 'Custom Stage Two', 'Custom Stage Three', 'Custom Stage Four'];

let destStatesBeforeTemplate: string[];
let transfer: Transfer;

beforeAll(async () => {
  const account = (await TestUserManager.user(ADMIN)).accountId;
  const source = await newSpace({ account });
  const target = await newSpace({ account });
  const targetSubspace = await newSpace({ parent: target.id });
  destStatesBeforeTemplate = await stateNamesOf(targetSubspace.id);

  // Build an innovation flow template with entirely custom states: take the target L0 as a
  // donor, rename all its flow states, then snapshot it as a space template.
  const donorStages = (await flowOf(target.id)).stages;
  if (donorStages.length !== CUSTOM_STATES.length) throw new Error(`the donor has ${donorStages.length} states, ${CUSTOM_STATES.length} expected`);
  for (const [index, stage] of donorStages.entries()) {
    const renamed = await upsertStage(target.id, { id: stage.id, name: CUSTOM_STATES[index], description: 'Custom state' }, ADMIN);
    if (renamed.error) throw new Error(`rename state ${stage.name}: ${JSON.stringify(renamed.error)}`);
  }
  const template = await captureTemplate({ scope: target.id, kind: 'SPACE', source: target.id, displayName: 'Custom Flow Template' });

  // Change the target L1 subspace's innovation flow by applying that template.
  const applied = await applyTemplate(targetSubspace.id, template.id, 'flow', ADMIN);
  if (applied.error) throw new Error(`apply the template: ${JSON.stringify(applied.error)}`);

  // Create the callout in the source L0 space and transfer it to the changed target subspace.
  transfer = await transferNewCallout(source.id, targetSubspace.id, 'Callout transferred to templated flow');
});

// alkem-io/server#4970 / alkem-io/client-web#9353 — a callout transferred into a space whose
// innovation flow was replaced via a template (all states different from the source) must be
// reassigned to the destination default state and stay visible, not orphaned in a state that
// no longer exists.
describe('Transfer callout into a template-changed destination flow', () => {
  test('the destination flow was replaced with the custom template states (precondition)', () => {
    expect(destStatesBeforeTemplate.filter(name => CUSTOM_STATES.includes(name))).toEqual([]);
    expect(transfer.destStates).toEqual(CUSTOM_STATES);
  });

  test('the callout source state is not present in the changed destination flow (precondition)', () => {
    expect(transfer.sourceState).toBeTruthy();
    expect(transfer.destStates).not.toContain(transfer.sourceState);
  });

  test('the transferred callout is present in the destination callouts set', () => {
    expect(transfer.result.error, JSON.stringify(transfer.result.error)).toBeUndefined();
    expect(transfer.inDestination.found).toBe(true);
    expect(transfer.inSource.found).toBe(false);
  });

  test('the transferred callout lands on a valid destination flow state', () => {
    expect(transfer.destStates).toContain(transfer.inDestination.state);
  });

  test('the transferred callout adopts the destination default flow state', () => {
    expect(transfer.inDestination.state).toEqual(CUSTOM_STATES[0]);
  });
});
