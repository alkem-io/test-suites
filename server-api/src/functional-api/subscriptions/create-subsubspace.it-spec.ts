import { TestScenarioFactory, TestUser, type ScenarioModel } from '@alkemio/tests-lib';
import { provesLiveSubspaceCreation, WARM_UP_COLLECTION } from './live-activity.helpers';

/**
 * Rule: subscribers of a subspace receive every subsubspace created under it, live.
 *
 * Legacy: `subspaceCreated(spaceID)` on the subspace. Phoenix: `activityCreated(scope, types: ['subspace-created'])`
 * with the subspace as scope (see live-activity.helpers.ts). The platform admin, an admin of the parent space and a
 * member of the parent space subscribe, as in legacy; the platform admin and the space admin each create one
 * subsubspace.
 */
let scenario: ScenarioModel;

beforeAll(async () => {
  scenario = await TestScenarioFactory.createBaseScenario({
    name: 'subs-create-subsubspace',
    space: {
      community: { admins: [TestUser.SPACE_ADMIN], members: [TestUser.SPACE_MEMBER, TestUser.SPACE_ADMIN] },
      subspace: {
        posts: WARM_UP_COLLECTION,
        community: { admins: [TestUser.SUBSPACE_ADMIN], members: [TestUser.SUBSPACE_MEMBER, TestUser.SUBSPACE_ADMIN] },
      },
    },
  });
});

describe('Create subsubspace subscription', () => {
  it('receive newly created opportunities', async () => {
    await provesLiveSubspaceCreation(
      scenario.space!.subspace!,
      [TestUser.GLOBAL_ADMIN, TestUser.SPACE_ADMIN, TestUser.SPACE_MEMBER],
      [TestUser.GLOBAL_ADMIN, TestUser.SPACE_ADMIN],
      'opp'
    );
  });
});
