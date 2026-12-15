import { TestScenarioFactory, TestUser, type ScenarioModel } from '@alkemio/tests-lib';
import { provesLiveSubspaceCreation, WARM_UP_COLLECTION } from './live-activity.helpers';

/**
 * Rule: subscribers of a space receive every subspace created under the space, live.
 *
 * Legacy: `subspaceCreated(spaceID)`. Phoenix: `activityCreated(scope, types: ['subspace-created'])` over the
 * GraphQL websocket (see live-activity.helpers.ts). The platform admin, a space admin and a space member subscribe;
 * the platform admin and the space admin each create one subspace.
 */
let scenario: ScenarioModel;

beforeAll(async () => {
  scenario = await TestScenarioFactory.createBaseScenario({
    name: 'subs-create-subspace',
    space: {
      posts: WARM_UP_COLLECTION,
      community: { admins: [TestUser.SPACE_ADMIN], members: [TestUser.SPACE_MEMBER, TestUser.SPACE_ADMIN] },
    },
  });
});

describe('Create subspace subscription', () => {
  it('receive newly created subspaces', async () => {
    await provesLiveSubspaceCreation(
      scenario.space!,
      [TestUser.GLOBAL_ADMIN, TestUser.SPACE_ADMIN, TestUser.SPACE_MEMBER],
      [TestUser.GLOBAL_ADMIN, TestUser.SPACE_ADMIN],
      'ch'
    );
  });
});
