/**
 * Virtual contributors on different engines (contributor-management knowledge; legacy "Virtual Contributor Engine
 * Types Model Card").
 *
 * Phoenix: the platform lists its engines in `config.aiEngines`, each with what a reader has to know about it
 * (external or not, where it is hosted, whether it uses the web, …) and whether it is switched on. A virtual
 * contributor is created on one of them and its model card repeats that engine's description. The facts asserted per
 * engine are the legacy ones; an engine that is switched off, or that does not exist, cannot be used.
 *
 * Who is shown a model card at all follows who reads the virtual contributor: vc-access.it-spec.ts.
 */
import { createAgent, errorCode, PhoenixErrorCode, PlatformRole, UniqueIDGenerator } from '@alkemio/tests-lib';
import { platformUser, type Person } from '../../../_support/platform-users';
import { cardOf, platformEngines, type Engine } from './model-card.support';

const uid = () => `vceng${UniqueIDGenerator.getID()}`.toLowerCase();

describe('Virtual contributor engine types', () => {
  let engines: Engine[];
  /** An account holds three virtual contributors, so the engines are spread over two hosts. */
  let hosts: Person[];
  const created: Record<string, string> = {};
  const USED = ['expert', 'generic', 'guidance', 'libra-flow'];

  beforeAll(async () => {
    engines = await platformEngines();
    hosts = [await platformUser('vceng-host', PlatformRole.FEATURE_VC_CAMPAIGN), await platformUser('vceng-host2', PlatformRole.FEATURE_VC_CAMPAIGN)];
  });

  const hostOf = (engine: string) => hosts[USED.indexOf(engine) < 3 ? 0 : 1];

  test('the platform lists its engines, and the four in use are switched on', async () => {
    const names = engines.map(e => e.name);
    expect(new Set(names).size).toBe(names.length);
    for (const name of USED) expect(engines.find(e => e.name === name), name).toMatchObject({ enabled: true });
  });

  test.each(USED)('a virtual contributor is created on %s and reads back on that engine', async name => {
    const host = hostOf(name);
    const res = await createAgent(host.accountId, { displayName: uid(), engine: name }, host.actor);
    expect(res.error, JSON.stringify(res.error)).toBeUndefined();
    created[name] = res.data!.createAgent.node.id;

    expect((await cardOf(created[name], host.actor)).engine).toBe(name);
  });

  // Depends on the creations above.
  test.each(USED)('the model card of the one on %s repeats the platform\'s description of that engine', async name => {
    const { card } = await cardOf(created[name], hostOf(name).actor);
    expect(card!.aiEngine).toEqual(engines.find(e => e.name === name));
  });

  // The legacy facts, per engine.
  test.each`
    name            | isExternal | hostingLocation | openWeights | usedForTraining | web      | restricted
    ${'expert'}     | ${false}   | ${'Sweden, EU'} | ${false}    | ${false}        | ${false} | ${'Yes'}
    ${'generic'}    | ${true}    | ${'Unknown'}    | ${true}     | ${null}         | ${true}  | ${'No'}
    ${'libra-flow'} | ${true}    | ${'Unknown'}    | ${true}     | ${null}         | ${true}  | ${'Yes'}
  `('$name is described as external=$isExternal, hosted in $hostingLocation, web=$web, restricted to its knowledge=$restricted', ({ name, isExternal, hostingLocation, openWeights, usedForTraining, web, restricted }) => {
    expect(engines.find(e => e.name === name)).toMatchObject({
      isExternal,
      hostingLocation,
      isUsingOpenWeightsModel: openWeights,
      isInteractionDataUsedForTraining: usedForTraining,
      canAccessWebWhenAnswering: web,
      areAnswersRestrictedToBodyOfKnowledge: restricted,
    });
  });

  test('guidance is described as internal, with no web access and no training on interactions', () => {
    expect(engines.find(e => e.name === 'guidance')).toMatchObject({
      isExternal: false,
      isUsingOpenWeightsModel: false,
      isInteractionDataUsedForTraining: false,
      canAccessWebWhenAnswering: false,
      areAnswersRestrictedToBodyOfKnowledge: 'Yes',
    });
    expect(engines.find(e => e.name === 'guidance')!.hostingLocation).toBeTruthy();
  });

  test('an internal and an external engine give different model cards', async () => {
    const [internal, external] = [await cardOf(created.expert, hosts[0].actor), await cardOf(created.generic, hosts[0].actor)];
    expect(internal.card!.aiEngine!.isExternal).toBe(false);
    expect(external.card!.aiEngine!.isExternal).toBe(true);
    expect(internal.card!.aiEngine).not.toEqual(external.card!.aiEngine);
    // Monitoring is stated on both.
    expect(internal.card!.monitoring).toEqual({ isUsageMonitoredByAlkemio: true });
    expect(external.card!.monitoring).not.toBeNull();
  });

  // The second host has room left (one of three used), so a refusal here is about the engine, not the allowance.
  test('an engine that is switched off cannot be used', async () => {
    const off = engines.find(e => !e.enabled);
    expect(off, 'the platform lists at least one switched-off engine').toBeDefined();
    const res = await createAgent(hosts[1].accountId, { displayName: uid(), engine: off!.name }, hosts[1].actor);
    expect(errorCode(res)).toBe(PhoenixErrorCode.UNAVAILABLE);
  });

  test('an engine the platform does not list cannot be used', async () => {
    const res = await createAgent(hosts[1].accountId, { displayName: uid(), engine: 'no-such-engine' }, hosts[1].actor);
    expect(errorCode(res)).toBe('NOT_FOUND');
    expect(errorCode(res)).not.toBe(PhoenixErrorCode.ENTITLEMENT);
  });
});
