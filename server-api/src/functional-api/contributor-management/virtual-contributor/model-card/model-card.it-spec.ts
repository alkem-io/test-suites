/**
 * The model card of a virtual contributor (contributor-management knowledge; legacy "Virtual Contributor Model Card").
 *
 * The model card is what a space admin is shown before letting a virtual contributor in: what it may do in a space,
 * what it reads there, which role it needs, which engine answers and whether its use is monitored.
 *
 * The rule (contributor-management knowledge CM-52): a fixed sheet on what it may do in a space, a sheet that follows
 * its engine, and the line "usage monitored by Alkemio", always true. The fixed sheet's values are the legacy server's
 * (`virtual.contributor.model.card.resolver.fields.ts`): tagging on, creating content and community management off;
 * reads the About, not the content or the subspaces; needs the member role, not admin.
 *
 * Phoenix: `Agent.modelCard { spaceUsage aiEngine monitoring }`.
 */
import { createAgent, PlatformRole, UniqueIDGenerator } from '@alkemio/tests-lib';
import { platformUser, type Person } from '../../../_support/platform-users';
import { cardOf, platformEngines } from './model-card.support';

const uid = () => `vccard${UniqueIDGenerator.getID()}`.toLowerCase();

describe('Virtual contributor model card', () => {
  let host: Person;
  let agent: string;

  beforeAll(async () => {
    host = await platformUser('vccard-host', PlatformRole.FEATURE_VC_CAMPAIGN);
    const created = await createAgent(host.accountId, { displayName: uid(), engine: 'expert' }, host.actor);
    expect(created.error, JSON.stringify(created.error)).toBeUndefined();
    agent = created.data!.createAgent.node.id;
  });

  test('a new virtual contributor has a model card with its three parts', async () => {
    const { card } = await cardOf(agent, host.actor);
    expect(card).not.toBeNull();
    expect(card!.spaceUsage).not.toBeNull();
    expect(card!.aiEngine).not.toBeNull();
    expect(card!.monitoring).not.toBeNull();
  });

  test('the space-usage part states what it may do, what it reads and which role it needs', async () => {
    const usage = (await cardOf(agent, host.actor)).card!.spaceUsage!;
    const asMap = Object.fromEntries(usage.map(u => [u.modelCardEntry, Object.fromEntries(u.flags.map(f => [f.name, f.enabled]))]));

    expect(asMap).toEqual({
      'space-capabilities': {
        'space-capability-tagging': true,
        'space-capability-create-content': false,
        'space-capability-community-management': false,
      },
      'space-data-access': {
        'space-data-access-about': true,
        'space-data-access-content': false,
        'space-data-access-subspaces': false,
      },
      'space-role-required': {
        'space-role-member': true,
        'space-role-admin': false,
      },
    });
  });

  test('the engine part is the platform\'s own description of the engine the virtual contributor runs on', async () => {
    const { engine, card } = await cardOf(agent, host.actor);
    const expert = (await platformEngines()).find(e => e.name === 'expert')!;

    expect(engine).toBe('expert');
    expect(card!.aiEngine).toEqual(expert);
    // The description is complete: every statement is made, none left open.
    expect(typeof card!.aiEngine!.isExternal).toBe('boolean');
    expect(typeof card!.aiEngine!.canAccessWebWhenAnswering).toBe('boolean');
    expect(card!.aiEngine!.hostingLocation).toBeTruthy();
    expect(card!.aiEngine!.areAnswersRestrictedToBodyOfKnowledge).toBeTruthy();
  });

  test('the monitoring part states that use is monitored by Alkemio', async () => {
    expect((await cardOf(agent, host.actor)).card!.monitoring).toEqual({ isUsageMonitoredByAlkemio: true });
  });
});
