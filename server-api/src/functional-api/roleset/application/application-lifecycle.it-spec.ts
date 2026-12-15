/**
 * The application state machine (roleset knowledge). Phoenix: `respondToRequest(id, event)`; the decider's events on
 * NEW are approve / reject / cancel (cancel since server-go 9d5f345, 10 December 2026), on REJECTED reopen / archive, none once APPROVED.
 */
import { registerTestUser, TestUser, updateSpaceSettings } from '@alkemio/tests-lib';
import { TestScenarioFactory, type OrganizationWithSpaceModel } from '@alkemio/tests-lib/legacy/scenario';
import { createApplication, getRoleSetInvitationsApplications } from './application.request.params';
import { eventOnRoleSetApplication } from '../roleset-events.request.params';

let applicationId = '';
let baseScenario: OrganizationWithSpaceModel;

beforeAll(async () => {
  baseScenario = await TestScenarioFactory.createBaseScenario({ name: 'application-lifecycle', space: { subspace: {} } });
});

describe('Lifecycle', () => {
  describe('Update application entity state - positive path - REJECT', () => {
    beforeAll(async () => {
      await updateSpaceSettings(baseScenario.space.id, { membership_policy: 'applications' }, TestUser.GLOBAL_ADMIN);
      const user = await registerTestUser({ prefix: 'app-lifecycle' });
      const res = await createApplication(baseScenario.space.id, { session: user.session });
      applicationId = res.data?.apply.request?.id ?? '';
    });

    test.each`
      setEvent     | state         | nextEvents
      ${'REJECT'}  | ${'REJECTED'} | ${['archive', 'reopen']}
      ${'REOPEN'}  | ${'NEW'}      | ${['approve', 'cancel', 'reject']}
      ${'APPROVE'} | ${'APPROVED'} | ${[]}
    `(
      'should update application, when set event: "$setEvent" to state: "$state", nextEvents: "$nextEvents"',
      async ({ setEvent, state, nextEvents }) => {
        const res = await eventOnRoleSetApplication(applicationId, setEvent);
        const application = res.data?.respondToRequest.request;
        const listed = (await getRoleSetInvitationsApplications(baseScenario.space.id)).data?.lookup.roleSet.applications.find(
          a => a.id === applicationId
        );

        expect(res.error).toBeUndefined();
        expect(application?.state).toEqual(state);
        expect([...(application?.availableEvents ?? [])].sort()).toEqual(nextEvents);
        expect(listed?.state).toEqual(state);
        expect([...(listed?.nextEvents ?? [])].sort()).toEqual(nextEvents);
      }
    );
  });
});
